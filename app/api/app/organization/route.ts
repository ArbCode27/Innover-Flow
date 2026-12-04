import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { getAppAuthContext } from "../_lib/app-auth";
import { assertAppChannelSecret } from "../_lib/app-session";
import { APP_ERROR_CODES, AppApiError, toAppErrorResponse } from "../_lib/app-errors";
import {
  APP_ORGANIZATION_PROFILE_COLUMNS,
  loadAppOrganizationProfile,
  type AppOrganizationProfile,
  type AppOrganizationProfileSource,
} from "../_lib/organization-profile";

const CACHE_HEADERS = {
  "Cache-Control": "private, max-age=60",
};

const UNAVAILABLE =
  "Tu proveedor no está disponible en este momento. Contacte a soporte.";

const organizationResponse = (profile: AppOrganizationProfile) =>
  NextResponse.json(
    { organization: profile },
    { headers: CACHE_HEADERS },
  );

const loadOrganizationForLogin = async (slug: string) => {
  const supabase = getSupabaseAdmin();
  if (slug) {
    const { data, error } = await supabase
      .from("organizations")
      .select(APP_ORGANIZATION_PROFILE_COLUMNS)
      .eq("slug", slug)
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      throw new AppApiError(
        APP_ERROR_CODES.ORGANIZATION_NOT_FOUND,
        "No encontramos la organización. Verifica los datos o contacta a soporte.",
        404,
      );
    }
    if (data.status !== "active") {
      throw new AppApiError(
        APP_ERROR_CODES.ORGANIZATION_INACTIVE,
        UNAVAILABLE,
        403,
      );
    }
    return data;
  }

  const { data, error } = await supabase
    .from("organizations")
    .select(APP_ORGANIZATION_PROFILE_COLUMNS)
    .eq("status", "active")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new AppApiError(
      APP_ERROR_CODES.ORGANIZATION_NOT_FOUND,
      "El servicio no está disponible en este momento. Intenta más tarde.",
      404,
    );
  }
  return data;
};

export const GET = async (request: NextRequest) => {
  try {
    const authorization = request.headers.get("authorization")?.trim() || "";
    if (authorization.toLowerCase().startsWith("bearer ")) {
      const session = await getAppAuthContext(request);
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from("organizations")
        .select(APP_ORGANIZATION_PROFILE_COLUMNS)
        .eq("id", session.organizationId)
        .maybeSingle();

      if (error) throw error;
      if (!data || data.status !== "active") {
        throw new AppApiError(
          APP_ERROR_CODES.ORGANIZATION_INACTIVE,
          UNAVAILABLE,
          403,
        );
      }

      return organizationResponse(
        await loadAppOrganizationProfile(
          supabase,
          data as AppOrganizationProfileSource,
        ),
      );
    }

    assertAppChannelSecret(request);
    const slug = request.nextUrl.searchParams.get("slug")?.trim() || "";
    const row = await loadOrganizationForLogin(slug);
    return organizationResponse(
      await loadAppOrganizationProfile(
        getSupabaseAdmin(),
        row as AppOrganizationProfileSource,
      ),
    );
  } catch (error) {
    return toAppErrorResponse(error, {
      code: APP_ERROR_CODES.ORGANIZATION_LOAD_FAILED,
      error: "No se pudo cargar la organización. Intenta de nuevo.",
    });
  }
};
