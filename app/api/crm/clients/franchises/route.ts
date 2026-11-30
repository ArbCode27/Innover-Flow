import { NextRequest, NextResponse } from "next/server";
import { readQueryError } from "@/app/api/crm/_lib/onu-directory";
import { selectAllPages } from "@/app/api/crm/_lib/paged-select";
import { CrmAuthError, getCrmAuthContext } from "../../_lib/crm-auth-context";
import { getSupabaseAdmin } from "../../_lib/supabase-admin";

export const GET = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    const supabase = getSupabaseAdmin();
    const rows = await selectAllPages<{ franquicia: string | null }>(async (from, to) => {
      const result = await supabase
        .from("clients")
        .select("franquicia")
        .eq("organization_id", context.organizationId)
        .order("id", { ascending: true })
        .range(from, to);
      return {
        data: result.data as { franquicia: string | null }[] | null,
        error: result.error,
      };
    });

    const counts = new Map<string, number>();
    for (const row of rows) {
      const name = String(row.franquicia || "").trim();
      if (!name) continue;
      counts.set(name, (counts.get(name) || 0) + 1);
    }

    const franchises = [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((left, right) => left.name.localeCompare(right.name, "es"));

    return NextResponse.json({ ok: true, franchises });
  } catch (error) {
    if (error instanceof CrmAuthError) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: error.status },
      );
    }
    const message = readQueryError(error, "No se pudieron listar las franquicias");
    if (message.includes("franquicia")) {
      return NextResponse.json({ ok: true, franchises: [] });
    }
    console.error("[CLIENT_FRANCHISES]", error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
};
