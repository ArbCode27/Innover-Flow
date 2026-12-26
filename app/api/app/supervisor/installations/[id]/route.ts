import { NextRequest, NextResponse } from "next/server";
import {
  getInstallationOrderByRef,
  InstallationOrderError,
} from "@/app/api/crm/_lib/installation-orders";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { getAppTechnicianAuthContext } from "../../../_lib/app-auth";
import {
  APP_ERROR_CODES,
  AppApiError,
  toAppErrorResponse,
} from "../../../_lib/app-errors";
import { toTechnicianInstallationDto } from "../../../_lib/technician-installation-dto";

type RouteContext = { params: Promise<{ id: string }> };

export const GET = async (request: NextRequest, context: RouteContext) => {
  try {
    const session = await getAppTechnicianAuthContext(request);
    if (session.role !== "supervisor") {
      throw new AppApiError(
        APP_ERROR_CODES.VALIDATION_ERROR,
        "Solo un supervisor puede ver las instalaciones del equipo.",
        403,
      );
    }

    const { id } = await context.params;
    try {
      const installation = await getInstallationOrderByRef(
        getSupabaseAdmin(),
        session.organizationId,
        id,
      );
      return NextResponse.json({
        installation: toTechnicianInstallationDto(installation),
      });
    } catch (error) {
      if (
        error instanceof InstallationOrderError &&
        error.code === "not_found"
      ) {
        throw new AppApiError(
          APP_ERROR_CODES.INSTALLATION_NOT_FOUND,
          "No encontramos esa instalación.",
          404,
        );
      }
      throw error;
    }
  } catch (error) {
    return toAppErrorResponse(error, {
      code: APP_ERROR_CODES.INSTALLATION_LOAD_FAILED,
      error: "No se pudo cargar la instalación. Intenta de nuevo.",
    });
  }
};
