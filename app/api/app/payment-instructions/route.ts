import { NextRequest, NextResponse } from "next/server";
import {
  getPaymentMethodByKey,
  listEnabledPaymentMethodsForApp,
  toAppPaymentMethodDto,
} from "@/app/api/crm/_lib/organization-payment-methods";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { isPaymentMethodKey } from "@/app/crm/_lib/payment-methods";
import { listOrganizationSaeAccounts } from "@/app/api/crm/_lib/sae-accounts";
import {
  toSaeAppPaymentMethod,
  type SaeAppPaymentMethod,
} from "@/app/crm/_lib/sae-account-payments";
import { getAppCustomerAuthContext } from "../_lib/app-auth";
import {
  APP_ERROR_CODES,
  AppApiError,
  isMissingTableError,
  toAppErrorResponse,
} from "../_lib/app-errors";
import { loadAppClient } from "../_lib/load-app-client";

const CACHE_HEADERS = {
  "Cache-Control": "private, s-maxage=300, stale-while-revalidate=600",
};

export const GET = async (request: NextRequest) => {
  try {
    const session = await getAppCustomerAuthContext(request);
    const supabase = getSupabaseAdmin();

    await loadAppClient(supabase, {
      clientId: session.clientId,
      organizationId: session.organizationId,
    });

    const methodParam = request.nextUrl.searchParams.get("method")?.trim() || "";
    if (methodParam && !isPaymentMethodKey(methodParam)) {
      throw new AppApiError(
        APP_ERROR_CODES.VALIDATION_ERROR,
        "El método de pago no es válido.",
        400,
      );
    }

    // Si falta la tabla manual, seguimos con SAE: no cortar el merge entero.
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

    const saeMethods = (
      await listOrganizationSaeAccounts(supabase, session.organizationId, {
        activeOnly: true,
      })
    )
      .map(toSaeAppPaymentMethod)
      .filter((method): method is SaeAppPaymentMethod => method !== null);

    if (methodParam) {
      const match = isPaymentMethodKey(methodParam)
        ? getPaymentMethodByKey(methods, methodParam)
        : null;
      const imported =
        methodParam === "pago_movil" || methodParam === "transferencia"
          ? saeMethods.filter((method) => method.method_key === methodParam)
          : [];
      return NextResponse.json(
        {
          methods: [
            ...(match ? [toAppPaymentMethodDto(match)] : []),
            ...imported,
          ],
        },
        { headers: CACHE_HEADERS },
      );
    }

    return NextResponse.json(
      {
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
