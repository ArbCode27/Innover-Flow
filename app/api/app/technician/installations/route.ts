import { NextRequest, NextResponse } from "next/server";
import { listInstallationOrdersForAppEmployee } from "@/app/api/crm/_lib/installation-orders";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { getAppTechnicianAuthContext } from "../../_lib/app-auth";
import { APP_ERROR_CODES, toAppErrorResponse } from "../../_lib/app-errors";
import { toTechnicianInstallationDto } from "../../_lib/technician-installation-dto";

export const GET = async (request: NextRequest) => {
  try {
    const session = await getAppTechnicianAuthContext(request);
    const includeDone =
      request.nextUrl.searchParams.get("include_done") === "1" ||
      request.nextUrl.searchParams.get("include_done") === "true";

    const installations = await listInstallationOrdersForAppEmployee(
      getSupabaseAdmin(),
      session.organizationId,
      {
        employeeId: session.technicianId,
        phone: session.phone,
        includeDone,
      },
    );

    return NextResponse.json({
      installations: installations.map(toTechnicianInstallationDto),
    });
  } catch (error) {
    return toAppErrorResponse(error, {
      code: APP_ERROR_CODES.INSTALLATIONS_LOAD_FAILED,
      error: "No se pudieron cargar tus instalaciones. Intenta de nuevo.",
    });
  }
};
