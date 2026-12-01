import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { getAppAuthContext } from "../_lib/app-auth";
import { APP_ERROR_CODES, AppApiError, toAppErrorResponse } from "../_lib/app-errors";
import {
  APP_ORGANIZATION_PROFILE_COLUMNS,
  toAppOrganizationProfile,
  type AppOrganizationProfileSource,
} from "../_lib/organization-profile";

const CACHE_HEADERS = {
  "Cache-Control": "private, max-age=60",
};

export const GET = async (request: NextRequest) => {
  try {
    const session = await getAppAuthContext(request);
    const { data, error } = await getSupabaseAdmin()
      .from("organizations")
      .select(APP_ORGANIZATION_PROFILE_COLUMNS)
      .eq("id", session.organizationId)
      .maybeSingle();

    if (error) throw error;
    if (!data || data.status !== "active") {
      throw new AppApiError(
        APP_ERROR_CODES.ORGANIZATION_INACTIVE,
        "Tu proveedor no está disponible en este momento. Contacte a soporte.",
        403,
      );
    }

    return NextResponse.json(
      {
        organization: toAppOrganizationProfile(
          data as AppOrganizationProfileSource,
        ),
      },
      { headers: CACHE_HEADERS },
    );
  } catch (error) {
    return toAppErrorResponse(error, {
      code: APP_ERROR_CODES.ORGANIZATION_LOAD_FAILED,
      error: "No se pudo cargar la organización. Intenta de nuevo.",
    });
  }
};
