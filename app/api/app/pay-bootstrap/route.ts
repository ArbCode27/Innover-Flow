import { NextRequest, NextResponse } from "next/server";
import {
  listEnabledPaymentMethodsForApp,
  toAppPaymentMethodDto,
} from "@/app/api/crm/_lib/organization-payment-methods";
import { listOrganizationSaeAccounts } from "@/app/api/crm/_lib/sae-accounts";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { toSaeAppPaymentMethod, type SaeAppPaymentMethod } from "@/app/crm/_lib/sae-account-payments";
import {
  buildAppBillingPayload,
  maybeRefreshAppClientBilling,
} from "../_lib/app-billing";
import { getAppCustomerAuthContext } from "../_lib/app-auth";
import {
  APP_ERROR_CODES,
  isMissingTableError,
  toAppErrorResponse,
} from "../_lib/app-errors";
import { loadAppClient } from "../_lib/load-app-client";

const CACHE_HEADERS = {
  "Cache-Control": "private, s-maxage=60, stale-while-revalidate=300",
};

/**
 * One-shot payload for the payment wizard (destino + monto + métodos).
 * Uses local DB snapshots; never blocks on Wispro/SAE live refresh.
 */
export const GET = async (request: NextRequest) => {
  try {
    const session = await getAppCustomerAuthContext(request);
    const supabase = getSupabaseAdmin();

    const loaded = await loadAppClient(supabase, {
      clientId: session.clientId,
      organizationId: session.organizationId,
    });

    const { client, billingStale } = await maybeRefreshAppClientBilling({
      supabase,
      client: loaded,
      organizationId: session.organizationId,
      force: false,
    });

    let methods: Awaited<ReturnType<typeof listEnabledPaymentMethodsForApp>> =
      [];
    try {
      methods = await listEnabledPaymentMethodsForApp(
        supabase,
        session.organizationId,
      );
    } catch (error) {
      if (!isMissingTableError(error)) throw error;
    }

    const [billing, saeAccounts] = await Promise.all([
      buildAppBillingPayload({
        supabase,
        client,
        organizationId: session.organizationId,
        billingStale,
        skipPendingInvoices: true,
        force: false,
      }),
      listOrganizationSaeAccounts(supabase, session.organizationId, {
        activeOnly: true,
      }),
    ]);

    const saeMethods = saeAccounts
      .map(toSaeAppPaymentMethod)
      .filter((method): method is SaeAppPaymentMethod => method !== null);

    return NextResponse.json(
      {
        billing_stale: billingStale,
        debt: billing.debt,
        debt_usd_formatted: billing.debt_usd_formatted,
        debt_bs_formatted: billing.debt_bs_formatted,
        bcv_rate_display: billing.bcv_rate_display,
        has_debt: billing.has_debt,
        account_status: billing.account_status,
        office_closed: billing.office_closed,
        next_open_label: billing.next_open_label,
        due_hint: billing.due_hint,
        methods: [...methods.map(toAppPaymentMethodDto), ...saeMethods],
      },
      { headers: CACHE_HEADERS },
    );
  } catch (error) {
    return toAppErrorResponse(error, {
      code: APP_ERROR_CODES.PAYMENT_INSTRUCTIONS_LOAD_FAILED,
      error: "No se pudieron cargar los datos de pago. Intenta de nuevo.",
    });
  }
};
