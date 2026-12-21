import { NextRequest, NextResponse } from "next/server";
import {
  CrmAuthError,
  getCrmAuthContext,
} from "@/app/api/crm/_lib/crm-auth-context";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import {
  deleteInstallationOrder,
  finalizeInstallationOrder,
  getInstallationOrder,
  InstallationOrderError,
  reassignInstallationOrder,
  updateInstallationOrder,
} from "@/app/api/crm/_lib/installation-orders";
import { installationPatchSchema } from "@/lib/installation-orders";
import { installationOrderPublicError } from "@/app/api/crm/_lib/installation-order-errors";

const jsonError = (error: unknown) => {
  if (error instanceof CrmAuthError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof InstallationOrderError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status },
    );
  }
  console.error("[INSTALLATION_ORDERS_ID]", error);
  return NextResponse.json(
    { error: installationOrderPublicError(error) },
    { status: 500 },
  );
};

type RouteContext = { params: Promise<{ id: string }> };

export const GET = async (request: NextRequest, context: RouteContext) => {
  try {
    const auth = await getCrmAuthContext(request);
    const { id } = await context.params;
    const order = await getInstallationOrder(getSupabaseAdmin(), auth.organizationId, id);
    return NextResponse.json({ data: order });
  } catch (error) {
    return jsonError(error);
  }
};

export const PATCH = async (request: NextRequest, context: RouteContext) => {
  try {
    const auth = await getCrmAuthContext(request);
    const { id } = await context.params;
    const parsed = installationPatchSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }
    const supabase = getSupabaseAdmin();
    if (parsed.data.action === "edit") {
      const { action, ...fields } = parsed.data;
      void action;
      const order = await updateInstallationOrder(
        supabase,
        auth.organizationId,
        id,
        fields,
      );
      return NextResponse.json({ data: order });
    }
    if (parsed.data.action === "reassign") {
      const order = await reassignInstallationOrder(
        supabase,
        auth.organizationId,
        id,
        parsed.data.employeeId,
      );
      return NextResponse.json({ data: order });
    }
    const order = await finalizeInstallationOrder(supabase, auth.organizationId, id, {
      resolutionObservation: parsed.data.resolutionObservation,
      resolutionSolution: parsed.data.resolutionSolution,
      source: "crm",
    });
    return NextResponse.json({ data: order });
  } catch (error) {
    return jsonError(error);
  }
};

export const DELETE = async (request: NextRequest, context: RouteContext) => {
  try {
    const auth = await getCrmAuthContext(request);
    const { id } = await context.params;
    await deleteInstallationOrder(getSupabaseAdmin(), auth.organizationId, id);
    return NextResponse.json({ data: { ok: true, action: "delete", id } });
  } catch (error) {
    return jsonError(error);
  }
};
