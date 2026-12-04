import type { SupabaseClient } from "@supabase/supabase-js";
import { parseClientEnvoicing } from "@/app/crm/_lib/client-profile-utils";
import {
  buildSaeBillingSnapshot,
  serializeSaeBillingForDb,
} from "@/app/crm/_lib/sae-billing-snapshot";
import type { ClientAccountStatus } from "@/app/crm/_lib/types";
import {
  getOrganizationSaeConfig,
  getSaeAbonado,
  getSaeAbonadoSaldo,
  getSaeAbonadoServicios,
  SaeApiError,
  type SaeConfig,
} from "./sae-api";
import { getSupabaseAdmin } from "./supabase-admin";
import {
  BILLING_REFRESH_TIMEOUT_MS,
  BILLING_REFRESH_TTL_MS,
  type BillingRefreshResult,
} from "./wispro-billing-refresh";

const LOG_PREFIX = "[SAE_BILLING_REFRESH]";

const withTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error("billing_refresh_timeout"));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const readParentOrganizationId = async (organizationId: string) => {
  const { data } = await getSupabaseAdmin()
    .from("organizations")
    .select("parent_organization_id")
    .eq("id", organizationId)
    .maybeSingle<{ parent_organization_id: string | null }>();
  const parentId = data?.parent_organization_id?.trim() || "";
  return parentId && parentId !== organizationId ? parentId : null;
};

export const resolveOrganizationSaeConfig = async (
  organizationId: string,
): Promise<SaeConfig> => {
  try {
    return await getOrganizationSaeConfig(organizationId);
  } catch (error) {
    const parentId = await readParentOrganizationId(organizationId);
    if (parentId) {
      try {
        return await getOrganizationSaeConfig(parentId);
      } catch {
        // Franchise and parent both disconnected.
      }
    }
    throw error;
  }
};

export const shouldRefreshClientBillingFromSae = (input: {
  saeAbonadoId: string | null | undefined;
  envoicing?: string | null;
  force?: boolean;
  ttlMs?: number;
}): { refresh: boolean; reason: string } => {
  const saeAbonadoId = String(input.saeAbonadoId || "").trim();
  if (!saeAbonadoId) {
    return { refresh: false, reason: "no_sae_abonado_id" };
  }

  if (input.force) {
    return { refresh: true, reason: "forced" };
  }

  const ttlMs =
    typeof input.ttlMs === "number" && input.ttlMs > 0
      ? input.ttlMs
      : BILLING_REFRESH_TTL_MS;

  const snapshot = parseClientEnvoicing(input.envoicing);
  const calculatedAt = snapshot?.calculatedAt;
  if (calculatedAt) {
    const ageMs = Date.now() - Date.parse(calculatedAt);
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < ttlMs) {
      return { refresh: false, reason: "fresh_within_ttl" };
    }
  }

  return { refresh: true, reason: "ttl_expired_or_missing" };
};

/**
 * Re-evaluate debt + plan + contract from SAE and persist on the CRM client.
 * Soft-fails so the app path is never blocked by upstream errors.
 */
export const refreshClientBillingFromSae = async (input: {
  supabase: SupabaseClient;
  clientId: number;
  organizationId: string;
  saeAbonadoId?: string | null;
  envoicing?: string | null;
  force?: boolean;
  ttlMs?: number;
  timeoutMs?: number;
}): Promise<BillingRefreshResult> => {
  const saeAbonadoId = String(input.saeAbonadoId || "").trim();
  const decision = shouldRefreshClientBillingFromSae({
    saeAbonadoId,
    envoicing: input.envoicing,
    force: input.force,
    ttlMs: input.ttlMs,
  });

  if (!decision.refresh) {
    console.log(`${LOG_PREFIX} skipped`, {
      clientId: input.clientId,
      reason: decision.reason,
      saeAbonadoId: saeAbonadoId || null,
    });
    return {
      ok: true,
      refreshed: false,
      skipped: true,
      reason: decision.reason,
    };
  }

  if (!saeAbonadoId) {
    return {
      ok: true,
      refreshed: false,
      skipped: true,
      reason: "no_sae_abonado_id",
    };
  }

  const timeoutMs =
    typeof input.timeoutMs === "number" && input.timeoutMs > 0
      ? input.timeoutMs
      : BILLING_REFRESH_TIMEOUT_MS;

  console.log(`${LOG_PREFIX} started`, {
    clientId: input.clientId,
    reason: decision.reason,
    saeAbonadoId,
    timeoutMs,
  });

  try {
    const config = await resolveOrganizationSaeConfig(input.organizationId);

    const [detalleRes, saldoRes, serviciosRes] = await withTimeout(
      Promise.all([
        getSaeAbonado(config, saeAbonadoId).catch((err) => {
          console.warn(`${LOG_PREFIX} detalle_failed`, err);
          return null;
        }),
        getSaeAbonadoSaldo(config, saeAbonadoId).catch((err) => {
          console.warn(`${LOG_PREFIX} saldo_failed`, err);
          return null;
        }),
        getSaeAbonadoServicios(config, saeAbonadoId).catch((err) => {
          console.warn(`${LOG_PREFIX} servicios_failed`, err);
          return null;
        }),
      ]),
      timeoutMs,
    );

    if (!detalleRes?.data && !saldoRes?.data) {
      return {
        ok: false,
        refreshed: false,
        skipped: false,
        reason: "upstream",
      };
    }

    const snapshot = buildSaeBillingSnapshot({
      abonadoId: saeAbonadoId,
      abonado: detalleRes?.data || null,
      saldo: saldoRes?.data || null,
      servicios: serviciosRes?.data || [],
    });

    const envoicingPayload = serializeSaeBillingForDb(
      snapshot,
      input.envoicing,
    );

    const updatePayload: Record<string, string | null> = {
      account: snapshot.accountStatus,
      envoicing: envoicingPayload,
    };
    if (snapshot.planName) {
      updatePayload.plan = snapshot.planName;
    }
    if (snapshot.zone) {
      updatePayload.zone = snapshot.zone;
    }
    if (snapshot.phone) {
      updatePayload.phone = snapshot.phone;
    }

    const { data: updated, error: updateError } = await input.supabase
      .from("clients")
      .update(updatePayload)
      .eq("id", input.clientId)
      .select("id, account, sae_abonado_id, plan")
      .maybeSingle();

    if (updateError) {
      console.error(`${LOG_PREFIX} persist_failed`, {
        clientId: input.clientId,
        saeAbonadoId,
        account: snapshot.accountStatus,
        code: updateError.code ?? null,
        message: updateError.message,
      });
      return {
        ok: false,
        refreshed: false,
        skipped: false,
        reason: "persist_failed",
        accountStatus: snapshot.accountStatus,
        debt: snapshot.debt,
        serviceSuspended: snapshot.serviceSuspended,
        contractState: snapshot.contractState,
      };
    }

    if (!updated) {
      return {
        ok: false,
        refreshed: false,
        skipped: false,
        reason: "invalid_client",
      };
    }

    console.log(`${LOG_PREFIX} completed`, {
      clientId: input.clientId,
      saeAbonadoId,
      accountStatus: snapshot.accountStatus,
      debt: snapshot.debt,
      planName: snapshot.planName,
      contractId: snapshot.contractId,
    });

    return {
      ok: true,
      refreshed: true,
      skipped: false,
      reason: decision.reason,
      accountStatus: snapshot.accountStatus as ClientAccountStatus,
      debt: snapshot.debt,
      serviceSuspended: snapshot.serviceSuspended,
      contractState: snapshot.contractState,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "billing_refresh_failed";
    const isTimeout = message === "billing_refresh_timeout";
    const reason = isTimeout
      ? "timeout"
      : error instanceof SaeApiError
        ? "upstream"
        : "upstream";

    console.warn(`${LOG_PREFIX} soft_failed`, {
      clientId: input.clientId,
      saeAbonadoId,
      reason,
      error: message,
    });

    return {
      ok: false,
      refreshed: false,
      skipped: false,
      reason,
    };
  }
};
