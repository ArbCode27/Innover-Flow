import { NextRequest, NextResponse } from "next/server";
import {
  getActiveFieldTicketForClient,
  toClientAppHomeTicket,
} from "@/app/api/crm/_lib/field-tickets";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import {
  buildAppBillingPayload,
  maybeRefreshAppClientBilling,
} from "../_lib/app-billing";
import { toAppClientDto } from "../_lib/app-client-dtos";
import { getAppCustomerAuthContext } from "../_lib/app-auth";
import { APP_ERROR_CODES, toAppErrorResponse } from "../_lib/app-errors";
import { loadAppClient } from "../_lib/load-app-client";

/**
 * Single home bootstrap for the customer app.
 * Local snapshots only on the request path (billing refresh is background).
 */
export const GET = async (_request: NextRequest) => {
  try {
    const session = await getAppCustomerAuthContext(_request);
    const supabase = getSupabaseAdmin();

    const loaded = await loadAppClient(supabase, {
      clientId: session.clientId,
      organizationId: session.organizationId,
    });

    const [{ client, billingStale }, activeTicket] = await Promise.all([
      maybeRefreshAppClientBilling({
        supabase,
        client: loaded,
        organizationId: session.organizationId,
        force: false,
      }),
      getActiveFieldTicketForClient(supabase, session.organizationId, {
        clientId: session.clientId,
        phone: session.phone,
      }),
    ]);

    const billing = await buildAppBillingPayload({
      supabase,
      client,
      organizationId: session.organizationId,
      billingStale,
      skipPendingInvoices: true,
      force: false,
    });

    const clientDto = toAppClientDto(client);

    return NextResponse.json({
      client: clientDto,
      billing_stale: billingStale,
      billing: {
        account_status: billing.account_status,
        service_suspended: billing.service_suspended,
        has_debt: billing.has_debt,
        debt: billing.debt,
        debt_usd_formatted: billing.debt_usd_formatted,
        debt_bs_formatted: billing.debt_bs_formatted,
        bcv_rate_display: billing.bcv_rate_display,
        contract_state: billing.contract_state,
        contract_state_label: billing.contract_state_label,
        plan_name: billing.plan_name,
        zone: billing.zone,
        wispro_linked: billing.wispro_linked,
        sae_linked: billing.sae_linked,
        service_linked: billing.service_linked,
        billing_system: billing.billing_system,
        fecha_corte: billing.fecha_corte,
        suscripcion: billing.suscripcion,
        office_closed: billing.office_closed,
        next_open_label: billing.next_open_label,
        period_label: billing.period_label,
        due_hint: billing.due_hint,
      },
      active_ticket: activeTicket ? toClientAppHomeTicket(activeTicket) : null,
      connection: {
        status: billing.service_suspended ? "suspended" : "active",
        label: billing.service_suspended
          ? "Servicio suspendido"
          : "Fibra óptica activa",
      },
    });
  } catch (error) {
    return toAppErrorResponse(error, {
      code: APP_ERROR_CODES.PROFILE_LOAD_FAILED,
      error: "No se pudo cargar el inicio. Intenta de nuevo.",
    });
  }
};
