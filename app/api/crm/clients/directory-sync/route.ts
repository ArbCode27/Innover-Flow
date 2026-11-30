import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { syncClientDirectoryPage } from "@/app/api/crm/_lib/client-directory-sync";
import { readQueryError } from "@/app/api/crm/_lib/onu-directory";
import {
  OrganizationScopeError,
  resolveSaeImportTarget,
} from "../../_lib/organization-scope";
import {
  canManageOrganization,
  CrmAuthError,
  getCrmAuthContext,
} from "../../_lib/crm-auth-context";
import { isIntegrationConnected } from "../../_lib/organization-integrations";
import { getSupabaseAdmin } from "../../_lib/supabase-admin";

const bodySchema = z.object({
  provider: z.enum(["wispro", "sae"]),
  cursor: z.string().trim().nullable().optional(),
  runId: z.number().int().positive().nullable().optional(),
  franchise: z.string().trim().max(120).nullable().optional(),
});

export const maxDuration = 60;

export const POST = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    if (!canManageOrganization(context)) {
      return NextResponse.json(
        { ok: false, error: "Solo un administrador puede importar el padrón" },
        { status: 403 },
      );
    }

    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "Indica si la importación es de Wispro o de SAE" },
        { status: 400 },
      );
    }

    const supabase = getSupabaseAdmin();
    const target = parsed.data.provider === "sae"
      ? await resolveSaeImportTarget(
          supabase,
          context.organizationId,
          parsed.data.franchise,
        )
      : {
          writeOrganizationId: context.organizationId,
          credentialsOrganizationId: context.organizationId,
          franchise: null,
        };
    const connected = await isIntegrationConnected(
      supabase,
      target.credentialsOrganizationId,
      parsed.data.provider,
    );
    if (!connected) {
      const missingFranchise = parsed.data.provider === "sae" && target.franchise;
      return NextResponse.json(
        {
          ok: false,
          error: missingFranchise
            ? `SAE no está conectado en ${target.franchise}. Agrega sus credenciales antes de importar.`
            : "Esa integración no está conectada",
        },
        { status: 409 },
      );
    }

    const result = await syncClientDirectoryPage(
      supabase,
      target.writeOrganizationId,
      parsed.data.provider,
      parsed.data.cursor || null,
      parsed.data.runId ?? null,
      target.franchise,
      target.credentialsOrganizationId,
    );
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof CrmAuthError || error instanceof OrganizationScopeError) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: error.status },
      );
    }
    const message = readQueryError(error, "No se pudieron importar los clientes");
    console.error("[CLIENT_DIRECTORY_SYNC]", error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
};
