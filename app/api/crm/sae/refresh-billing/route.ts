import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { refreshClientBillingFromSae } from "@/app/api/crm/_lib/sae-billing-refresh";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import {
  CrmAuthError,
  getCrmAuthContext,
} from "../../_lib/crm-auth-context";

const LOG_PREFIX = "[SAE_REFRESH_BILLING]";

const bodySchema = z.object({
  clientId: z.coerce.number().int().positive().optional(),
  /** When true, refresh every SAE-linked client in the org missing a fresh snapshot. */
  backfill: z.boolean().optional(),
  force: z.boolean().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }

    const context = await getCrmAuthContext(req);
    const supabase = getSupabaseAdmin();
    const force = parsed.data.force ?? true;
    const backfill = Boolean(parsed.data.backfill);

    if (!backfill) {
      const clientId = parsed.data.clientId;
      if (!clientId) {
        return NextResponse.json(
          { error: "clientId es requerido (o usa backfill: true)" },
          { status: 400 },
        );
      }

      const { data: client, error: clientError } = await supabase
        .from("clients")
        .select("id, name, sae_abonado_id, envoicing, account, plan, zone")
        .eq("id", clientId)
        .eq("organization_id", context.organizationId)
        .maybeSingle();

      if (clientError) {
        console.error(`${LOG_PREFIX} client_lookup_failed`, clientError);
        return NextResponse.json(
          { error: "No se pudo cargar el cliente" },
          { status: 500 },
        );
      }

      if (!client) {
        return NextResponse.json(
          { error: "Cliente no encontrado" },
          { status: 404 },
        );
      }

      if (!String(client.sae_abonado_id || "").trim()) {
        return NextResponse.json(
          { error: "El cliente no está vinculado a SAE" },
          { status: 400 },
        );
      }

      const result = await refreshClientBillingFromSae({
        supabase,
        clientId: client.id,
        organizationId: context.organizationId,
        saeAbonadoId: client.sae_abonado_id,
        envoicing: client.envoicing,
        force,
      });

      const { data: refreshedClient } = await supabase
        .from("clients")
        .select(
          "id, name, account, sae_abonado_id, envoicing, zone, plan, phone",
        )
        .eq("id", client.id)
        .eq("organization_id", context.organizationId)
        .maybeSingle();

      return NextResponse.json({
        ...result,
        client: refreshedClient,
      });
    }

    const limit = parsed.data.limit ?? 50;
    const { data: rows, error: listError } = await supabase
      .from("clients")
      .select("id, name, sae_abonado_id, envoicing")
      .eq("organization_id", context.organizationId)
      .not("sae_abonado_id", "is", null)
      .order("id", { ascending: true })
      .limit(limit);

    if (listError) {
      console.error(`${LOG_PREFIX} backfill_list_failed`, listError);
      return NextResponse.json(
        { error: "No se pudo listar clientes SAE" },
        { status: 500 },
      );
    }

    const clients = (rows || []).filter((row) =>
      String(row.sae_abonado_id || "").trim(),
    );

    const summary = {
      scanned: clients.length,
      refreshed: 0,
      skipped: 0,
      failed: 0,
      results: [] as Array<{
        clientId: number;
        ok: boolean;
        refreshed: boolean;
        reason: string;
      }>,
    };

    for (const client of clients) {
      const result = await refreshClientBillingFromSae({
        supabase,
        clientId: Number(client.id),
        organizationId: context.organizationId,
        saeAbonadoId: client.sae_abonado_id,
        envoicing: client.envoicing,
        force,
        timeoutMs: 12_000,
      });

      summary.results.push({
        clientId: Number(client.id),
        ok: result.ok,
        refreshed: result.refreshed,
        reason: result.reason,
      });

      if (result.refreshed) summary.refreshed += 1;
      else if (result.skipped) summary.skipped += 1;
      else summary.failed += 1;
    }

    console.log(`${LOG_PREFIX} backfill_completed`, {
      organizationId: context.organizationId,
      ...summary,
      results: undefined,
    });

    return NextResponse.json({
      ok: true,
      backfill: true,
      ...summary,
    });
  } catch (error) {
    if (error instanceof CrmAuthError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    console.error(`${LOG_PREFIX} unexpected`, error);
    return NextResponse.json(
      { error: "No se pudo refrescar el estado de facturación SAE" },
      { status: 500 },
    );
  }
}
