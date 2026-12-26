import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  finalizeInstallationOrder,
  getInstallationOrderByRef,
  installationOwnedByTechnician,
  InstallationOrderError,
} from "@/app/api/crm/_lib/installation-orders";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { getAppTechnicianAuthContext } from "../../../_lib/app-auth";
import {
  APP_ERROR_CODES,
  AppApiError,
  parseAppJsonBody,
  parseAppSchema,
  toAppErrorResponse,
} from "../../../_lib/app-errors";
import { toTechnicianInstallationDto } from "../../../_lib/technician-installation-dto";

type RouteContext = { params: Promise<{ id: string }> };

const closeSchema = z.object({
  action: z.literal("close").default("close"),
  observation: z
    .string()
    .trim()
    .min(3, "La observación es obligatoria")
    .max(2000, "La observación es demasiado larga"),
  solution: z
    .string()
    .trim()
    .max(2000, "La solución es demasiado larga")
    .optional()
    .nullable(),
});

const loadAssignedInstallation = async (input: {
  organizationId: string;
  technicianId: string;
  phone?: string | null;
  installationId: string;
}) => {
  try {
    const order = await getInstallationOrderByRef(
      getSupabaseAdmin(),
      input.organizationId,
      input.installationId,
    );
    if (
      !installationOwnedByTechnician(order, input.technicianId, input.phone)
    ) {
      throw new AppApiError(
        APP_ERROR_CODES.INSTALLATION_NOT_FOUND,
        "No encontramos esa instalación asignada a ti.",
        404,
      );
    }
    return order;
  } catch (error) {
    if (error instanceof InstallationOrderError && error.code === "not_found") {
      throw new AppApiError(
        APP_ERROR_CODES.INSTALLATION_NOT_FOUND,
        "No encontramos esa instalación asignada a ti.",
        404,
      );
    }
    throw error;
  }
};

export const GET = async (request: NextRequest, context: RouteContext) => {
  try {
    const session = await getAppTechnicianAuthContext(request);
    const { id } = await context.params;
    const installation = await loadAssignedInstallation({
      organizationId: session.organizationId,
      technicianId: session.technicianId,
      phone: session.phone,
      installationId: id,
    });
    return NextResponse.json({
      installation: toTechnicianInstallationDto(installation),
    });
  } catch (error) {
    return toAppErrorResponse(error, {
      code: APP_ERROR_CODES.INSTALLATION_LOAD_FAILED,
      error: "No se pudo cargar la instalación. Intenta de nuevo.",
    });
  }
};

export const PATCH = async (request: NextRequest, context: RouteContext) => {
  try {
    const session = await getAppTechnicianAuthContext(request);
    const { id } = await context.params;
    const body = parseAppSchema(
      closeSchema,
      await parseAppJsonBody(request),
      "Revisa la observación e intenta de nuevo.",
    );

    const current = await loadAssignedInstallation({
      organizationId: session.organizationId,
      technicianId: session.technicianId,
      phone: session.phone,
      installationId: id,
    });

    const updated = await finalizeInstallationOrder(
      getSupabaseAdmin(),
      session.organizationId,
      current.id,
      {
        resolutionObservation: body.observation,
        resolutionSolution: body.solution || null,
        source: "technician",
        technicianEmployeeId: session.technicianId,
        technicianPhone: session.phone,
      },
    );

    return NextResponse.json({
      installation: toTechnicianInstallationDto(updated),
    });
  } catch (error) {
    return toAppErrorResponse(error, {
      code: APP_ERROR_CODES.INSTALLATION_LOAD_FAILED,
      error: "No se pudo cerrar la instalación. Intenta de nuevo.",
    });
  }
};
