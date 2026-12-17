import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CrmAuthError, canManageOrganization, getCrmAuthContext } from "@/app/api/crm/_lib/crm-auth-context";
import { resolveOrganizationScope } from "@/app/api/crm/_lib/organization-scope";
import {
  StatementCatalogError,
  loadStatementCatalog,
  saveStatementBankProfile,
} from "@/app/api/crm/_lib/statement-banks";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";

const saveSchema = z.object({
  name: z.string().trim().min(2).max(80),
  aliases: z.array(z.string().trim().min(1).max(80)).max(20),
  readMode: z.enum(["encabezado", "solo_tabla"]),
  requiresAccountNumber: z.boolean(),
  isVerifiable: z.boolean(),
});

const jsonError = (error: unknown) => {
  if (error instanceof CrmAuthError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof StatementCatalogError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  const message = error instanceof Error ? error.message : "No se pudo leer el catálogo";
  return NextResponse.json({ error: message }, { status: 500 });
};

export const GET = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    const supabase = getSupabaseAdmin();
    const scope = await resolveOrganizationScope(supabase, context.organizationId);
    const catalog = await loadStatementCatalog(
      supabase,
      scope.readOrganizationIds,
      context.organizationId,
    );
    const manage = request.nextUrl.searchParams.get("manage") === "1";
    const banks = (manage ? catalog.options : catalog.verifiable).map((bank) => ({
      id: bank.id,
      name: bank.name,
      aliases: manage ? bank.aliases : undefined,
      readMode: bank.readMode,
      requiresAccountNumber: bank.requiresAccountNumber,
      isVerifiable: bank.isVerifiable,
      activeAccountCount: bank.activeAccountCount,
    }));
    return NextResponse.json({ banks });
  } catch (error) {
    return jsonError(error);
  }
};

export const PATCH = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    if (!canManageOrganization(context)) {
      return NextResponse.json({ error: "Solo un administrador puede editar los bancos" }, { status: 403 });
    }
    const parsed = saveSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }
    const supabase = getSupabaseAdmin();
    await saveStatementBankProfile(supabase, {
      organizationId: context.organizationId,
      name: parsed.data.name,
      aliases: parsed.data.aliases,
      readMode: parsed.data.readMode,
      requiresAccountNumber: parsed.data.requiresAccountNumber,
      isVerifiable: parsed.data.isVerifiable,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && !(error instanceof StatementCatalogError) && !(error instanceof CrmAuthError)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return jsonError(error);
  }
};
