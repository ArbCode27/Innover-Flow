import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveOfficeHoursSnapshot } from "@/app/crm/_lib/office-hours";
import { getCrmSettings } from "@/app/api/crm/_lib/crm-settings";
import {
  enrichDebtWithBcv,
  formatUsd,
} from "@/app/api/crm/_lib/dolarvzla-rate";
import {
  listPendingInvoicesForClient,
  withOptionalOrganizationWispro,
  type WisproInvoice,
} from "@/app/api/crm/_lib/wispro-api";
import { refreshClientBillingFromSae } from "@/app/api/crm/_lib/sae-billing-refresh";
import { refreshClientBillingFromWispro } from "@/app/api/crm/_lib/wispro-billing-refresh";
import { parseClientEnvoicing } from "@/app/crm/_lib/client-profile-utils";
import {
  formatBcvRateDisplay,
  resolveAppBillingSystem,
  toAppClientDto,
  toAppInvoiceDto,
  type AppClientDto,
  type AppInvoiceDto,
} from "./app-client-dtos";
import { loadAppClient, type AppClientRow } from "./load-app-client";

export type AppBillingPayload = {
  client: AppClientDto;
  account_status: AppClientDto["account"];
  service_suspended: boolean;
  has_debt: boolean;
  debt: number | null;
  debt_usd_formatted: string | null;
  debt_bs_formatted: string | null;
  bcv_rate_display: string | null;
  contract_state: string | null;
  contract_state_label: string | null;
  contract_id: string | null;
  plan_name: string | null;
  ppp_profile: string | null;
  zone: string | null;
  wispro_linked: boolean;
  sae_linked: boolean;
  service_linked: boolean;
  billing_system: AppClientDto["billing_system"];
  fecha_corte: string | null;
  suscripcion: number | null;
  billing_stale: boolean;
  office_closed: boolean;
  next_open_label: string | null;
  period_label: string | null;
  due_hint: string | null;
  pending_invoices: AppInvoiceDto[];
};

const resolveDueHint = (input: {
  hasDebt: boolean;
  serviceSuspended: boolean;
  serviceLinked: boolean;
  fechaCorte?: string | null;
}) => {
  if (!input.serviceLinked) {
    return "Tu cuenta aún no está vinculada al servicio. Contacta a soporte.";
  }
  if (input.serviceSuspended) {
    return "Reporta tu pago para que un asesor revise la reconexión.";
  }
  if (input.hasDebt) {
    if (input.fechaCorte) {
      return `Paga antes de la fecha de corte (${input.fechaCorte}) y evita la suspensión del servicio.`;
    }
    return "Paga antes de la fecha de corte y evita la suspensión del servicio.";
  }
  return null;
};

const resolvePeriodLabel = (
  invoices: AppInvoiceDto[],
  fechaCorte?: string | null,
) => {
  if (fechaCorte) return `Corte ${fechaCorte}`;
  const first = invoices[0];
  if (!first) return null;
  if (first.period_to) return first.period_to;
  if (first.first_due_date) return `Vence ${first.first_due_date}`;
  if (first.invoice_number) return `Factura ${first.invoice_number}`;
  return null;
};

/** Snapshot con menos de 30 minutos se considera fresco para app móvil */
export const APP_BILLING_FRESH_TTL_MS = 30 * 60 * 1000;

export const scheduleBackgroundTask = (task: () => Promise<unknown>) => {
  try {
    after(async () => {
      try {
        await task();
      } catch (err) {
        console.warn("[BACKGROUND_TASK] error", err);
      }
    });
  } catch {
    task().catch((err) => {
      console.warn("[BACKGROUND_TASK] fallback error", err);
    });
  }
};

const inFlightBillingRefreshes = new Set<number>();

export const triggerBackgroundBillingRefresh = (input: {
  supabase: SupabaseClient;
  clientId: number;
  organizationId: string;
  envoicing?: string | null;
  clientName?: string | null;
  cedula?: string | null;
  wisproId?: string | null;
  saeAbonadoId?: string | null;
}) => {
  if (inFlightBillingRefreshes.has(input.clientId)) {
    return;
  }
  inFlightBillingRefreshes.add(input.clientId);

  scheduleBackgroundTask(async () => {
    try {
      const wisproId = String(input.wisproId || "").trim();
      const saeAbonadoId = String(input.saeAbonadoId || "").trim();

      if (wisproId) {
        await withOptionalOrganizationWispro(input.organizationId, async () => {
          let pendingInvoices: WisproInvoice[] | undefined = undefined;
          if (input.cedula) {
            try {
              pendingInvoices = await listPendingInvoicesForClient({
                wisproClientId: wisproId,
                cedula: input.cedula,
              });
            } catch (e) {
              console.warn(
                "[APP_BILLING] background pending invoices failed",
                e,
              );
            }
          }

          await refreshClientBillingFromWispro({
            supabase: input.supabase,
            clientId: input.clientId,
            wisproId,
            envoicing: input.envoicing,
            clientName: input.clientName,
            force: true,
            pendingInvoices,
            timeoutMs: 10_000,
          });
        });
        return;
      }

      if (saeAbonadoId) {
        await refreshClientBillingFromSae({
          supabase: input.supabase,
          clientId: input.clientId,
          organizationId: input.organizationId,
          saeAbonadoId,
          envoicing: input.envoicing,
          force: true,
          timeoutMs: 10_000,
        });
      }
    } catch (err) {
      console.warn("[APP_BILLING] background refresh failed", err);
    } finally {
      inFlightBillingRefreshes.delete(input.clientId);
    }
  });
};

export const maybeRefreshAppClientBilling = async (input: {
  supabase: SupabaseClient;
  client: AppClientRow;
  organizationId: string;
  force?: boolean;
}): Promise<{ client: AppClientRow; billingStale: boolean }> => {
  const billingSystem = resolveAppBillingSystem(input.client);
  const wisproId = String(input.client.wispro_id || "").trim();
  const saeAbonadoId = String(input.client.sae_abonado_id || "").trim();

  if (!billingSystem) {
    return { client: input.client, billingStale: false };
  }

  const snapshot = parseClientEnvoicing(input.client.envoicing);
  const calculatedAt = snapshot?.calculatedAt;
  const ageMs = calculatedAt ? Date.now() - Date.parse(calculatedAt) : Infinity;
  const hasSnapshot = snapshot !== null && typeof snapshot.debt === "number";
  const isFresh =
    Number.isFinite(ageMs) && ageMs >= 0 && ageMs < APP_BILLING_FRESH_TTL_MS;

  if (!input.force && isFresh && hasSnapshot) {
    return { client: input.client, billingStale: false };
  }

  // Default app path: never block on Wispro/SAE. Serve local snapshot (or empty)
  // and refresh in background. Explicit force=true keeps a short sync refresh.
  if (!input.force) {
    triggerBackgroundBillingRefresh({
      supabase: input.supabase,
      clientId: Number(input.client.id),
      organizationId: input.organizationId,
      envoicing: input.client.envoicing,
      clientName: input.client.name,
      cedula: input.client.cedula,
      wisproId: wisproId || null,
      saeAbonadoId: saeAbonadoId || null,
    });

    return { client: input.client, billingStale: !hasSnapshot || !isFresh };
  }

  const refresh =
    billingSystem === "wispro"
      ? await withOptionalOrganizationWispro(input.organizationId, () =>
          refreshClientBillingFromWispro({
            supabase: input.supabase,
            clientId: Number(input.client.id),
            wisproId,
            envoicing: input.client.envoicing,
            clientName: input.client.name,
            force: true,
            timeoutMs: 5_000,
          }),
        )
      : await refreshClientBillingFromSae({
          supabase: input.supabase,
          clientId: Number(input.client.id),
          organizationId: input.organizationId,
          saeAbonadoId,
          envoicing: input.client.envoicing,
          force: true,
          timeoutMs: 5_000,
        });

  const billingStale =
    !refresh.ok &&
    (refresh.reason === "timeout" ||
      refresh.reason === "upstream" ||
      refresh.reason === "persist_failed");

  if (!refresh.refreshed) {
    return { client: input.client, billingStale: billingStale || !hasSnapshot };
  }

  const reloaded = await loadAppClient(input.supabase, {
    clientId: Number(input.client.id),
    organizationId: input.organizationId,
  });

  return { client: reloaded, billingStale: false };
};

export const buildAppBillingPayload = async (input: {
  supabase: SupabaseClient;
  client: AppClientRow;
  organizationId: string;
  billingStale?: boolean;
  skipPendingInvoices?: boolean;
  force?: boolean;
}): Promise<AppBillingPayload> => {
  const clientDto = toAppClientDto(input.client);
  const settings = await getCrmSettings(input.supabase, input.organizationId);
  const office = resolveOfficeHoursSnapshot(new Date(), settings.office_hours);

  let pendingInvoices: AppInvoiceDto[] = [];

  if (!input.skipPendingInvoices && clientDto.wispro_linked) {
    const snapshot = parseClientEnvoicing(input.client.envoicing);
    if (
      snapshot?.pendingInvoices &&
      Array.isArray(snapshot.pendingInvoices) &&
      snapshot.pendingInvoices.length > 0
    ) {
      pendingInvoices = snapshot.pendingInvoices.map((inv) => ({
        id: String(inv.id),
        invoice_number: inv.invoice_number ?? null,
        state: inv.state ?? null,
        balance_usd_formatted:
          inv.balance_usd_formatted ??
          (typeof inv.balance === "number" ? formatUsd(inv.balance) : "$0.00"),
        amount_usd_formatted:
          inv.amount_usd_formatted ??
          (typeof inv.amount === "number" ? formatUsd(inv.amount) : "$0.00"),
        first_due_date: inv.first_due_date ?? null,
        period_to: inv.period_to ?? null,
        concept: inv.concept ?? null,
      }));
    } else if (input.force && clientDto.cedula) {
      try {
        const invoices = await withOptionalOrganizationWispro(
          input.organizationId,
          () =>
            listPendingInvoicesForClient({
              wisproClientId: clientDto.wispro_id,
              cedula: clientDto.cedula,
            }),
        );
        pendingInvoices = invoices.map(toAppInvoiceDto);
      } catch (error) {
        console.warn("[APP_BILLING] pending_invoices_failed", {
          clientId: clientDto.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  const debtUsd =
    typeof clientDto.debt === "number" && Number.isFinite(clientDto.debt)
      ? clientDto.debt
      : null;

  let debtUsdFormatted: string | null = null;
  let debtBsFormatted: string | null = null;
  let bcvRateDisplay: string | null = null;

  if (debtUsd != null) {
    const fx = await enrichDebtWithBcv(debtUsd);
    debtUsdFormatted = fx.debt_usd_formatted;
    debtBsFormatted = fx.debt_bs_formatted;
    if (fx.ok && typeof fx.bcv_rate === "number") {
      bcvRateDisplay = formatBcvRateDisplay(fx.bcv_rate);
    }
  } else if (!clientDto.service_linked) {
    debtUsdFormatted = null;
  }

  return {
    client: clientDto,
    account_status: clientDto.account,
    service_suspended: clientDto.service_suspended,
    has_debt: clientDto.has_debt,
    debt: debtUsd,
    debt_usd_formatted: debtUsdFormatted,
    debt_bs_formatted: debtBsFormatted,
    bcv_rate_display: bcvRateDisplay,
    contract_state: clientDto.contract_state,
    contract_state_label: clientDto.contract_state_label,
    contract_id: clientDto.contract_id,
    plan_name: clientDto.plan,
    ppp_profile: clientDto.ppp_profile,
    zone: clientDto.zone,
    wispro_linked: clientDto.wispro_linked,
    sae_linked: clientDto.sae_linked,
    service_linked: clientDto.service_linked,
    billing_system: clientDto.billing_system,
    fecha_corte: clientDto.fecha_corte,
    suscripcion: clientDto.suscripcion,
    billing_stale: Boolean(input.billingStale),
    office_closed: Boolean(office.enabled && office.closed),
    next_open_label: office.nextOpenLabel,
    period_label: resolvePeriodLabel(pendingInvoices, clientDto.fecha_corte),
    due_hint: resolveDueHint({
      hasDebt: clientDto.has_debt,
      serviceSuspended: clientDto.service_suspended,
      serviceLinked: clientDto.service_linked,
      fechaCorte: clientDto.fecha_corte,
    }),
    pending_invoices: pendingInvoices,
  };
};
