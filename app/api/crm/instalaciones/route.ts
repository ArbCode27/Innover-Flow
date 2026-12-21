import { NextRequest, NextResponse } from "next/server";
import {
  CrmAuthError,
  getCrmAuthContext,
} from "@/app/api/crm/_lib/crm-auth-context";
import {
  OrganizationScopeError,
  resolveOrganizationScope,
} from "@/app/api/crm/_lib/organization-scope";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import {
  bulkDeleteInstallationOrders,
  bulkReassignInstallationOrders,
  createInstallationOrder,
  deleteInstallationOrder,
  getInstallationOrder,
  InstallationOrderError,
  listInstallationOrders,
} from "@/app/api/crm/_lib/installation-orders";
import {
  bulkInstallationOrdersSchema,
  createInstallationOrderSchema,
} from "@/lib/installation-orders";
import { installationOrderPublicError } from "@/app/api/crm/_lib/installation-order-errors";

const jsonError = (error: unknown) => {
  if (error instanceof CrmAuthError || error instanceof OrganizationScopeError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof InstallationOrderError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status },
    );
  }
  console.error("[INSTALLATION_ORDERS]", error);
  return NextResponse.json(
    { error: installationOrderPublicError(error) },
    { status: 500 },
  );
};

export const GET = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    const id = request.nextUrl.searchParams.get("id");
    const supabase = getSupabaseAdmin();
    if (id) {
      const order = await getInstallationOrder(supabase, context.organizationId, id);
      return NextResponse.json({ data: order });
    }
    const scope = await resolveOrganizationScope(
      supabase,
      context.organizationId,
      request.nextUrl.searchParams.get("franchise"),
    );
    const orders = await listInstallationOrders(supabase, scope.readOrganizationIds);
    return NextResponse.json({ data: orders });
  } catch (error) {
    return jsonError(error);
  }
};

export const POST = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    const body = await request.json();
    const supabase = getSupabaseAdmin();

    if (body?.action === "reassign" || body?.action === "delete") {
      const parsed = bulkInstallationOrdersSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || "Datos inválidos" },
          { status: 400 },
        );
      }
      if (parsed.data.action === "delete") {
        await bulkDeleteInstallationOrders(
          supabase,
          context.organizationId,
          parsed.data.ids,
        );
        return NextResponse.json({ data: { ok: true, action: "delete", ids: parsed.data.ids } });
      }
      const orders = await bulkReassignInstallationOrders(
        supabase,
        context.organizationId,
        parsed.data.ids,
        parsed.data.employeeId,
      );
      return NextResponse.json({ data: orders });
    }

    const parsed = createInstallationOrderSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }
    const order = await createInstallationOrder(
      supabase,
      context.organizationId,
      context.agentId,
      parsed.data,
    );
    return NextResponse.json({ data: order }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
};

export const DELETE = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    const id = request.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Falta el id" }, { status: 400 });
    }
    await deleteInstallationOrder(getSupabaseAdmin(), context.organizationId, id);
    return NextResponse.json({ data: { ok: true, action: "delete", id } });
  } catch (error) {
    return jsonError(error);
  }
};
