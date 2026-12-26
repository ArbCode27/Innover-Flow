import { NextRequest, NextResponse } from "next/server";
import { listInstallationOrdersForSupervisorApp } from "@/app/api/crm/_lib/installation-orders";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { getAppTechnicianAuthContext } from "../../_lib/app-auth";
import {
  APP_ERROR_CODES,
  AppApiError,
  toAppErrorResponse,
} from "../../_lib/app-errors";
import { toTechnicianInstallationDto } from "../../_lib/technician-installation-dto";

export const GET = async (request: NextRequest) => {
  try {
    const session = await getAppTechnicianAuthContext(request);
    if (session.role !== "supervisor") {
      throw new AppApiError(
        APP_ERROR_CODES.VALIDATION_ERROR,
        "Solo un supervisor puede ver las instalaciones del equipo.",
        403,
      );
    }

    const status = (
      request.nextUrl.searchParams.get("status") || "pending"
    ).trim();
    const technicianId =
      request.nextUrl.searchParams.get("technician_id")?.trim() || "";

    const installations = await listInstallationOrdersForSupervisorApp(
      getSupabaseAdmin(),
      session.organizationId,
      {
        status,
        technicianId: technicianId || undefined,
      },
    );

    return NextResponse.json({
      installations: installations.map(toTechnicianInstallationDto),
      total: installations.length,
    });
  } catch (error) {
    return toAppErrorResponse(error, {
      code: APP_ERROR_CODES.INSTALLATIONS_LOAD_FAILED,
      error: "No se pudieron cargar las instalaciones del equipo.",
    });
  }
};
