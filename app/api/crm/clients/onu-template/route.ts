import { NextRequest, NextResponse } from "next/server";
import {
  listOrganizationClients,
  readQueryError,
} from "@/app/api/crm/_lib/onu-directory";
import { buildOnuTemplateBuffer } from "@/app/api/crm/_lib/onu-workbook";
import {
  OrganizationScopeError,
  resolveOrganizationScope,
} from "../../_lib/organization-scope";
import {
  CrmAuthError,
  getCrmAuthContext,
} from "../../_lib/crm-auth-context";
import { getSupabaseAdmin } from "../../_lib/supabase-admin";

export const maxDuration = 60;

export const GET = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    const supabase = getSupabaseAdmin();
    const scope = await resolveOrganizationScope(supabase, context.organizationId);
    const clients = await listOrganizationClients(supabase, scope.readOrganizationIds);
    const buffer = await buildOnuTemplateBuffer(clients);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="plantilla-equipos.xlsx"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof CrmAuthError || error instanceof OrganizationScopeError) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: error.status },
      );
    }
    const message = readQueryError(error, "No se pudo generar la plantilla");
    console.error("[ONU_TEMPLATE]", error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
};
