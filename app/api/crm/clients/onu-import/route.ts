import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  listOnusForClients,
  listOrganizationClients,
  readQueryError,
  type DirectoryClient,
} from "@/app/api/crm/_lib/onu-directory";
import { parseOnuWorkbook } from "@/app/api/crm/_lib/onu-workbook";
import {
  resolveOnuImportClient,
  type OnuImportRow,
} from "@/app/crm/_lib/onu-import";
import { getOnuBySN, getSmartOltConfig, parseSignalValue } from "@/lib/smartolt";
import {
  OrganizationScopeError,
  resolveOrganizationScope,
} from "../../_lib/organization-scope";
import {
  CrmAuthError,
  getCrmAuthContext,
} from "../../_lib/crm-auth-context";
import type { CrmAuthContext } from "../../_lib/crm-auth-context";
import { getSupabaseAdmin } from "../../_lib/supabase-admin";

export const maxDuration = 60;

const BATCH_LIMIT = 40;
const FILE_LIMIT_BYTES = 8_000_000;

const rowSchema = z.object({
  row: z.number().int().positive(),
  id: z.number().int().positive().nullable(),
  name: z.string().max(200),
  cedula: z.string().max(40).nullable(),
  serial: z.string().trim().min(1).max(80),
});

const batchSchema = z.object({
  rows: z.array(rowSchema).min(1).max(BATCH_LIMIT),
});

type OnuRow = {
  id: number;
  client_id: number | null;
  sn: string | null;
  onu_external_id: string | null;
};

type SmartOltCredentials = {
  baseUrl: string;
  apiKey: string;
};

const runPool = async <T>(
  items: T[],
  size: number,
  worker: (item: T) => Promise<void>,
) => {
  let index = 0;
  const runners = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index];
      index += 1;
      if (current) await worker(current);
    }
  });
  await Promise.all(runners);
};

const prepareFile = async (request: NextRequest) => {
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { ok: false, error: "Adjunta la plantilla de Excel" },
      { status: 400 },
    );
  }
  if (file.size > FILE_LIMIT_BYTES) {
    return NextResponse.json(
      { ok: false, error: "El archivo supera 8 MB" },
      { status: 400 },
    );
  }

  const parsed = await parseOnuWorkbook(await file.arrayBuffer());
  if (parsed.error) {
    return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  }
  if (!parsed.rows.length) {
    return NextResponse.json(
      {
        ok: false,
        error: "Ninguna fila tiene serial. Completa la columna Serial del equipo.",
      },
      { status: 400 },
    );
  }

  return NextResponse.json({
    ok: true,
    total: parsed.rows.length,
    rows: parsed.rows,
  });
};

const loadBatchClients = async (
  supabase: ReturnType<typeof getSupabaseAdmin>,
  organizationIds: string[],
  rows: OnuImportRow[],
) => {
  if (rows.some((row) => !row.id)) {
    return listOrganizationClients(supabase, organizationIds);
  }

  const ids = [...new Set(rows.map((row) => row.id).filter((id): id is number => Boolean(id)))];
  const clients: DirectoryClient[] = [];
  for (let index = 0; index < ids.length; index += 200) {
    const chunk = ids.slice(index, index + 200);
    const { data, error } = await supabase
      .from("clients")
      .select("id, organization_id, name, cedula")
      .in("organization_id", organizationIds)
      .in("id", chunk);
    if (error) throw new Error(readQueryError(error, "No se pudieron leer los clientes"));
    for (const row of data || []) {
      const id = Number(row.id);
      const name = String(row.name || "").trim();
      if (!Number.isInteger(id) || id <= 0 || !name) continue;
      clients.push({
        id,
        organizationId: row.organization_id ? String(row.organization_id) : "",
        name,
        cedula: row.cedula ? String(row.cedula) : null,
      });
    }
  }
  return clients;
};

const importBatch = async (
  request: NextRequest,
  context: CrmAuthContext,
  smartOlt: SmartOltCredentials,
) => {
  const parsedBody = batchSchema.safeParse(await request.json().catch(() => null));
  if (!parsedBody.success) {
    return NextResponse.json(
      { ok: false, error: "El lote de seriales no es válido" },
      { status: 400 },
    );
  }

  const rows: OnuImportRow[] = parsedBody.data.rows.map((row) => ({
    ...row,
    serial: row.serial.trim().toUpperCase().replace(/\s+/g, ""),
  }));
  const supabase = getSupabaseAdmin();
  const scope = await resolveOrganizationScope(supabase, context.organizationId);
  const clients = await loadBatchClients(supabase, scope.readOrganizationIds, rows);
  const onus = (await listOnusForClients(
    supabase,
    clients.map((client) => client.id),
  )) as OnuRow[];

  let linked = 0;
  let updated = 0;
  const errors: Array<{ row: number; name: string; message: string }> = [];
  const reservedSerials = new Set<string>();
  const reservedClients = new Set<number>();
  const reservedExternalIds = new Set<string>();

  await runPool(rows, 5, async (row) => {
    if (reservedSerials.has(row.serial)) {
      errors.push({
        row: row.row,
        name: row.name,
        message: "Ese serial está repetido en la plantilla.",
      });
      return;
    }
    reservedSerials.add(row.serial);

    const target = resolveOnuImportClient(row, clients);
    if (!target.client) {
      errors.push({
        row: row.row,
        name: row.name,
        message: target.error || "No se encontró el cliente",
      });
      return;
    }

    const owned = onus.find((item) => Number(item.client_id) === target.client!.id);
    if (
      reservedClients.has(target.client.id) ||
      (owned?.sn && owned.sn.trim().toUpperCase() !== row.serial)
    ) {
      errors.push({
        row: row.row,
        name: target.client.name,
        message: "Este cliente ya tiene un equipo vinculado.",
      });
      return;
    }
    reservedClients.add(target.client.id);

    const onu = await getOnuBySN(row.serial, {
      baseUrl: smartOlt.baseUrl,
      apiKey: smartOlt.apiKey,
    });
    if (!onu?.unique_external_id) {
      errors.push({
        row: row.row,
        name: target.client.name,
        message: "SmartOLT no encontró ese serial.",
      });
      return;
    }
    if (reservedExternalIds.has(onu.unique_external_id)) {
      errors.push({
        row: row.row,
        name: target.client.name,
        message: "Ese serial ya está vinculado a otro cliente.",
      });
      return;
    }
    reservedExternalIds.add(onu.unique_external_id);

    const organizationId = target.client.organizationId || context.organizationId;
    const { data: matches, error: matchError } = await supabase
      .from("client_onus")
      .select("id, client_id, sn, onu_external_id, organization_id")
      .eq("onu_external_id", onu.unique_external_id)
      .limit(10);
    if (matchError) {
      errors.push({
        row: row.row,
        name: target.client.name,
        message: readQueryError(matchError, "No se pudo revisar el equipo."),
      });
      return;
    }
    const taken = (matches || []).find((item) => {
      const sameOrganization =
        !item.organization_id || String(item.organization_id) === organizationId;
      return sameOrganization && Number(item.client_id) !== target.client!.id;
    });
    if (taken || onus.some(
      (item) =>
        item.onu_external_id === onu.unique_external_id &&
        Number(item.client_id) !== target.client!.id,
    )) {
      errors.push({
        row: row.row,
        name: target.client.name,
        message: "Ese serial ya está vinculado a otro cliente.",
      });
      return;
    }

    const payload = {
      organization_id: organizationId,
      client_id: target.client.id,
      onu_external_id: onu.unique_external_id,
      sn: (onu.sn || row.serial).trim().toUpperCase(),
      board: onu.board ?? null,
      port: onu.port ?? null,
      rx_signal: parseSignalValue(onu.signal),
      status: onu.status || null,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await supabase
      .from("client_onus")
      .upsert(payload, { onConflict: "organization_id,onu_external_id" })
      .select("id, client_id, sn, onu_external_id")
      .single<OnuRow>();
    if (error || !data) {
      errors.push({
        row: row.row,
        name: target.client.name,
        message: readQueryError(error, "No se pudo guardar el equipo."),
      });
      return;
    }

    const previous = onus.findIndex(
      (item) => item.onu_external_id === data.onu_external_id,
    );
    if (previous >= 0) {
      onus[previous] = data;
      updated += 1;
    } else {
      onus.push(data);
      linked += 1;
    }
  });

  errors.sort((left, right) => left.row - right.row);
  const skipped = rows.length - linked - updated - errors.length;

  return NextResponse.json({
    ok: true,
    linked,
    updated,
    skipped: Math.max(skipped, 0),
    errors,
  });
};

export const POST = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    const smartOlt = await getSmartOltConfig({
      organizationId: context.organizationId,
    });
    if (!smartOlt) {
      return NextResponse.json(
        { ok: false, error: "SmartOLT no está conectado en esta sucursal" },
        { status: 409 },
      );
    }

    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      return await importBatch(request, context, smartOlt);
    }
    return await prepareFile(request);
  } catch (error) {
    if (error instanceof CrmAuthError || error instanceof OrganizationScopeError) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: error.status },
      );
    }
    const message = readQueryError(error, "No se pudo importar la plantilla");
    console.error("[ONU_IMPORT]", error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
};
