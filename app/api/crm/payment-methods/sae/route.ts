import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getOrganizationSaeConfig } from "../../_lib/sae-api";
import {
  importSelectedSaeAccounts,
  listOrganizationSaeAccountsInScope,
  updateOrganizationSaeAccountUse,
} from "../../_lib/sae-accounts";
import {
  canManageOrganization,
  CrmAuthError,
  getCrmAuthContext,
} from "../../_lib/crm-auth-context";
import { resolveOrganizationScope } from "../../_lib/organization-scope";
import { getSupabaseAdmin } from "../../_lib/supabase-admin";
import { getSaeCuentasBancarias } from "@/lib/sae";

const importSchema = z.object({
  selections: z
    .array(
      z.object({
        id_cuba: z.string().trim().min(1),
        organization_id: z.string().uuid(),
      }),
    )
    .min(1, "Elige la franquicia de al menos un banco")
    .max(200),
});

const patchSchema = z.object({
  id_cuba: z.string().trim().min(1, "Falta la cuenta de SAE"),
  app_method: z.enum(["pago_movil", "transferencia"]).nullable(),
  phone: z.string().trim().max(40).nullable().optional(),
  document: z.string().trim().max(40).nullable().optional(),
  holder_name: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

const handleError = (error: unknown) => {
  if (error instanceof CrmAuthError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof z.ZodError) {
    return NextResponse.json(
      { error: error.issues[0]?.message || "Datos inválidos" },
      { status: 400 },
    );
  }
  const status =
    typeof error === "object" &&
    error &&
    "status" in error &&
    typeof (error as { status?: unknown }).status === "number"
      ? (error as { status: number }).status
      : 500;
  const message =
    error instanceof Error
      ? error.message
      : "No se pudo actualizar el banco de SAE";
  if (status >= 400 && status < 500) {
    return NextResponse.json({ error: message }, { status });
  }
  if (status === 503) {
    return NextResponse.json({ error: message }, { status });
  }
  console.error("[CRM_SAE_PAYMENT_ACCOUNTS]", error);
  return NextResponse.json({ error: message }, { status: 500 });
};

const requireAdmin = async (request: NextRequest) => {
  const context = await getCrmAuthContext(request);
  if (!canManageOrganization(context)) {
    throw new CrmAuthError(
      "Solo un administrador puede editar los datos de pago",
      403,
    );
  }
  return context;
};

export const GET = async (request: NextRequest) => {
  try {
    const context = await requireAdmin(request);
    const supabase = getSupabaseAdmin();
    const scope = await resolveOrganizationScope(supabase, context.organizationId);
    const config = await getOrganizationSaeConfig(context.organizationId);
    const [catalog, organization, assigned] = await Promise.all([
      getSaeCuentasBancarias(config),
      supabase
        .from("organizations")
        .select("name")
        .eq("id", context.organizationId)
        .maybeSingle<{ name: string | null }>(),
      supabase
        .from("organization_sae_accounts")
        .select("id_cuba, organization_id")
        .in("organization_id", scope.readOrganizationIds)
        .eq("is_active", true),
    ]);
    if (assigned.error) throw assigned.error;
    return NextResponse.json({
      catalog,
      currentOrganization: {
        id: context.organizationId,
        name: organization.data?.name?.trim() || "Esta organización",
      },
      franchises: scope.franchises,
      assignments: assigned.data || [],
    });
  } catch (error) {
    return handleError(error);
  }
};

export const POST = async (request: NextRequest) => {
  try {
    const context = await requireAdmin(request);
    const parsed = importSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Elige la franquicia de al menos un banco" },
        { status: 400 },
      );
    }
    const supabase = getSupabaseAdmin();
    const scope = await resolveOrganizationScope(supabase, context.organizationId);
    const config = await getOrganizationSaeConfig(context.organizationId);
    const catalog = await getSaeCuentasBancarias(config);
    await importSelectedSaeAccounts(
      supabase,
      catalog,
      parsed.data.selections.map((item) => ({
        idCuba: item.id_cuba,
        organizationId: item.organization_id,
      })),
      scope.readOrganizationIds,
    );
    return NextResponse.json({
      accounts: await listOrganizationSaeAccountsInScope(
        supabase,
        scope.readOrganizationIds,
        { activeOnly: true },
      ),
    });
  } catch (error) {
    return handleError(error);
  }
};

export const PATCH = async (request: NextRequest) => {
  try {
    const context = await requireAdmin(request);
    const body = patchSchema.parse(await request.json());
    const supabase = getSupabaseAdmin();
    const scope = await resolveOrganizationScope(supabase, context.organizationId);
    const account = await updateOrganizationSaeAccountUse(
      supabase,
      scope.readOrganizationIds,
      {
        idCuba: body.id_cuba,
        appMethod: body.app_method,
        phone: body.phone,
        document: body.document,
        holderName: body.holder_name,
        notes: body.notes,
      },
    );
    return NextResponse.json({ account });
  } catch (error) {
    return handleError(error);
  }
};
