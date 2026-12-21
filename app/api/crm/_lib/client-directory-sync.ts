import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeClientPhone } from "@/app/crm/_lib/client-identity";
import { getColorByIndex, getInitials } from "@/app/crm/_lib/formatters";
import {
  accountFromSaeContract,
  cedulaDigits,
  directoryPatch,
  findDirectoryMatch,
  type DirectoryClient,
  type LocalClientRef,
} from "@/app/crm/_lib/client-directory";
import { claimImportedFranchiseClients } from "@/app/api/crm/_lib/claim-franchise-clients";
import { readQueryError } from "@/app/api/crm/_lib/onu-directory";
import {
  getOrganizationSaeConfig,
  searchSaeAbonados,
} from "@/app/api/crm/_lib/sae-api";
import {
  listWisproClientsPage,
  withOrganizationWispro,
} from "@/app/api/crm/_lib/wispro-api";

export type DirectorySyncProvider = "wispro" | "sae";

export type DirectorySyncResult = {
  created: number;
  updated: number;
  skipped: number;
  processed: number;
  page: number;
  totalPages: number | null;
  errors: string[];
  done: boolean;
  nextCursor: string | null;
  runId: number | null;
};

const EMPTY: DirectorySyncResult = {
  created: 0,
  updated: 0,
  skipped: 0,
  processed: 0,
  page: 1,
  totalPages: null,
  errors: [],
  done: true,
  nextCursor: null,
  runId: null,
};

const BASE_CLIENT_FIELDS =
  "id, name, cedula, wispro_id, phone, plan, zone, account";
const clientFields = (options: { sae?: boolean; franquicia?: boolean }) => {
  const fields = [BASE_CLIENT_FIELDS];
  if (options.sae) fields.push("sae_abonado_id");
  if (options.franquicia) fields.push("franquicia");
  return fields.join(", ");
};
let saePageLimit = 100;
const LOOKUP_CHUNK = 150;

const readText = (record: Record<string, unknown>, keys: string[]) => {
  for (const key of keys) {
    const value = String(record[key] || "").trim();
    if (value) return value;
  }
  return "";
};

const throwQuery = (error: unknown) => {
  if (!error) return;
  throw new Error(readQueryError(error, "No se pudo leer el padrón local"));
};

const isMissingSyncTable = (error: unknown) => {
  const message = readQueryError(error, "");
  return message.includes("client_directory_sync_runs");
};

type DirectoryIndex = {
  rows: LocalClientRef[];
  remember: (client: LocalClientRef) => void;
};

const createIndex = (seed: LocalClientRef[]): DirectoryIndex => {
  const rows = [...seed];
  const remember = (client: LocalClientRef) => {
    const existing = rows.find((row) => row.id === client.id);
    if (existing) {
      Object.assign(existing, client);
      return;
    }
    rows.push(client);
  };
  for (const client of seed) remember(client);
  return {
    get rows() {
      return rows;
    },
    remember,
  };
};

const loadMatches = async (
  supabase: SupabaseClient,
  organizationId: string,
  keys: { wisproIds: string[]; cedulas: string[]; saeIds: string[] },
  columns: { sae?: boolean; franquicia?: boolean },
) => {
  const rows: LocalClientRef[] = [];
  const seen = new Set<number>();
  const queries: Array<{ column: "wispro_id" | "cedula" | "sae_abonado_id"; values: string[] }> = [
    { column: "wispro_id", values: keys.wisproIds },
    { column: "cedula", values: keys.cedulas },
    { column: "sae_abonado_id", values: keys.saeIds },
  ];

  for (const query of queries) {
    const unique = [...new Set(query.values.map((value) => value.trim()).filter(Boolean))];
    for (let index = 0; index < unique.length; index += LOOKUP_CHUNK) {
      const chunk = unique.slice(index, index + LOOKUP_CHUNK);
      const { data, error } = await supabase
        .from("clients")
        .select(clientFields(columns))
        .eq("organization_id", organizationId)
        .in(query.column, chunk)
        .limit(1000);
      throwQuery(error);
      for (const row of (data || []) as unknown as LocalClientRef[]) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        rows.push(row);
      }
    }
  }

  return createIndex(rows);
};

const applyClient = async (
  supabase: SupabaseClient,
  organizationId: string,
  index: DirectoryIndex,
  source: DirectoryClient,
  counts: DirectorySyncResult,
) => {
  const incoming: DirectoryClient = {
    ...source,
    name: source.name.trim(),
    phone: normalizeClientPhone(source.phone) || null,
    cedula: cedulaDigits(source.cedula) || null,
    saeAbonadoId: source.saeAbonadoId?.trim() || null,
  };
  const name = incoming.name;
  if (!name) {
    counts.skipped += 1;
    return;
  }
  if (!incoming.wisproId && !incoming.saeAbonadoId && !cedulaDigits(incoming.cedula)) {
    counts.skipped += 1;
    counts.errors.push(`${name}: sin cédula ni identificador para guardarlo.`);
    return;
  }

  const found = findDirectoryMatch(index.rows, incoming);
  if (found.conflict) {
    counts.skipped += 1;
    counts.errors.push(`${name}: la cédula y el identificador externo apuntan a clientes distintos.`);
    return;
  }

  if (!found.match) {
    const color = getColorByIndex(index.rows.length);
    const cedula = cedulaDigits(incoming.cedula) || null;
    const { data, error } = await supabase
      .from("clients")
      .insert({
        organization_id: organizationId,
        name,
        phone: normalizeClientPhone(incoming.phone) || null,
        cedula,
        plan: incoming.plan || "Sin asignar",
        zone: incoming.zone || "Sin asignar",
        account: incoming.account || "Prospecto",
        wispro_id: incoming.wisproId,
        ...(incoming.saeAbonadoId ? { sae_abonado_id: incoming.saeAbonadoId } : {}),
        ...(incoming.franquicia ? { franquicia: incoming.franquicia } : {}),
        color: color.color,
        bg: color.bg,
        initials: getInitials(name),
        app_enabled: true,
      })
      .select(clientFields({
        sae: Boolean(incoming.saeAbonadoId),
        franquicia: Boolean(incoming.franquicia),
      }))
      .single<LocalClientRef>();
    if (error || !data) {
      counts.skipped += 1;
      counts.errors.push(
        `${name}: ${readQueryError(error, "no se pudo crear.")}`,
      );
      return;
    }
    index.remember(data);
    counts.created += 1;
    return;
  }

  const patch = directoryPatch(found.match, incoming);
  if (!Object.keys(patch).length) {
    counts.skipped += 1;
    return;
  }
  const { error } = await supabase
    .from("clients")
    .update(patch)
    .eq("id", found.match.id)
    .eq("organization_id", organizationId);
  if (error) {
    counts.skipped += 1;
    counts.errors.push(`${name}: ${readQueryError(error, "no se pudo actualizar.")}`);
    return;
  }
  Object.assign(found.match, patch);
  index.remember(found.match);
  counts.updated += 1;
};

const wisproIncoming = (record: Record<string, unknown>): DirectoryClient | null => {
  const wisproId = readText(record, ["id", "client_id"]);
  const name = readText(record, ["name", "client_name"]);
  if (!wisproId || !name) return null;
  const cedula = cedulaDigits(
    readText(record, [
      "national_identification_number",
      "national_id",
      "cedula",
      "document_number",
    ]),
  );
  const phone = readText(record, ["phone_mobile", "phone", "mobile"]);
  const zone =
    readText(record, ["zone_name", "zone"]) ||
    [readText(record, ["city"]), readText(record, ["state"])].filter(Boolean).join(", ");
  return {
    name,
    cedula: cedula || null,
    phone: phone || null,
    zone: zone || null,
    plan: null,
    account: null,
    wisproId,
    saeAbonadoId: null,
  };
};

type SyncRun = {
  id: number;
  created_count: number;
  updated_count: number;
  skipped_count: number;
  processed_count: number;
  errors: string[];
};

const openSyncRun = async (
  supabase: SupabaseClient,
  organizationId: string,
  provider: DirectorySyncProvider,
  runId: number | null,
) => {
  if (runId) {
    const { data, error } = await supabase
      .from("client_directory_sync_runs")
      .select("id, created_count, updated_count, skipped_count, processed_count, errors, status")
      .eq("id", runId)
      .eq("organization_id", organizationId)
      .eq("provider", provider)
      .maybeSingle();
    if (error) {
      if (isMissingSyncTable(error)) return null;
      throwQuery(error);
    }
    if (!data || data.status === "done") return null;
    return {
      id: Number(data.id),
      created_count: Number(data.created_count) || 0,
      updated_count: Number(data.updated_count) || 0,
      skipped_count: Number(data.skipped_count) || 0,
      processed_count: Number(data.processed_count) || 0,
      errors: Array.isArray(data.errors) ? data.errors.map(String) : [],
    } satisfies SyncRun;
  }

  const { data, error } = await supabase
    .from("client_directory_sync_runs")
    .insert({
      organization_id: organizationId,
      provider,
      status: "running",
    })
    .select("id")
    .single();
  if (error) {
    if (isMissingSyncTable(error)) return null;
    throwQuery(error);
  }
  if (!data) return null;
  return {
    id: Number(data.id),
    created_count: 0,
    updated_count: 0,
    skipped_count: 0,
    processed_count: 0,
    errors: [],
  } satisfies SyncRun;
};

const saveSyncRun = async (
  supabase: SupabaseClient,
  run: SyncRun | null,
  counts: DirectorySyncResult,
) => {
  if (!run) return;
  const errors = [...run.errors, ...counts.errors].slice(-20);
  const { error } = await supabase
    .from("client_directory_sync_runs")
    .update({
      status: counts.done ? "done" : "running",
      cursor: counts.nextCursor,
      page: counts.page,
      total_pages: counts.totalPages,
      created_count: run.created_count + counts.created,
      updated_count: run.updated_count + counts.updated,
      skipped_count: run.skipped_count + counts.skipped,
      processed_count: run.processed_count + counts.processed,
      errors,
      updated_at: new Date().toISOString(),
    })
    .eq("id", run.id);
  if (error && !isMissingSyncTable(error)) throwQuery(error);
};

const parseWisproCursor = (cursor: string | null) => {
  const [pageRaw, seen = ""] = String(cursor || "1").split(":");
  return { page: Math.max(Number(pageRaw) || 1, 1), seen };
};

const syncWisproPage = async (
  supabase: SupabaseClient,
  organizationId: string,
  cursor: string | null,
): Promise<DirectorySyncResult> => {
  const parsedCursor = parseWisproCursor(cursor);
  const page = parsedCursor.page;
  const listed = await withOrganizationWispro(organizationId, () =>
    listWisproClientsPage(page),
  );
  const firstRecord = listed.records.find((record) => record && typeof record === "object") as
    | Record<string, unknown>
    | undefined;
  const firstId = firstRecord ? readText(firstRecord, ["id", "client_id"]) : "";
  if (parsedCursor.seen && firstId && parsedCursor.seen === firstId) {
    return {
      ...EMPTY,
      page,
      totalPages: listed.totalPages,
      done: true,
      nextCursor: null,
    };
  }
  const counts: DirectorySyncResult = {
    ...EMPTY,
    page,
    totalPages: listed.totalPages,
    processed: listed.records.length,
    done: listed.nextPage == null,
    nextCursor: listed.nextPage ? `${listed.nextPage}:${firstId}` : null,
    errors: [],
  };
  const incoming = listed.records.flatMap((record) => {
    if (!record || typeof record !== "object") return [];
    const client = wisproIncoming(record as Record<string, unknown>);
    return client ? [client] : [];
  });
  counts.skipped += listed.records.length - incoming.length;
  const index = await loadMatches(
    supabase,
    organizationId,
    {
      wisproIds: incoming.map((client) => client.wisproId || ""),
      cedulas: incoming.map((client) => cedulaDigits(client.cedula)),
      saeIds: [],
    },
    {},
  );
  for (const client of incoming) {
    await applyClient(supabase, organizationId, index, client, counts);
  }
  counts.errors = counts.errors.slice(0, 12);
  return counts;
};

const clientColumnAvailable = async (supabase: SupabaseClient, column: string) => {
  const { error } = await supabase.from("clients").select(column).limit(1);
  if (!error) return true;
  const message = readQueryError(error, "");
  if (message.includes(column)) return false;
  throw new Error(message || "No se pudo leer el padrón");
};

const sameFranchise = (value: string | null | undefined, wanted: string) =>
  String(value || "")
    .trim()
    .localeCompare(wanted, "es", { sensitivity: "accent" }) === 0;

const franchiseKey = (value: string | null | undefined) =>
  String(value || "").trim().toLocaleLowerCase("es");

const loadFranchiseTargets = async (supabase: SupabaseClient, parentOrganizationId: string) => {
  const { data, error } = await supabase
    .from("organizations")
    .select("id, sae_franchise_name")
    .eq("parent_organization_id", parentOrganizationId);
  if (error) {
    if (readQueryError(error, "").includes("parent_organization_id")) return new Map<string, string>();
    throw new Error(readQueryError(error, "No se pudieron leer las franquicias"));
  }
  const targets = new Map<string, string>();
  for (const row of data || []) {
    const key = franchiseKey(String(row.sae_franchise_name || ""));
    if (key) targets.set(key, String(row.id));
  }
  return targets;
};

const syncSaePage = async (
  supabase: SupabaseClient,
  organizationId: string,
  cursor: string | null,
  franchise: string | null,
  credentialsOrganizationId: string,
): Promise<DirectorySyncResult> => {
  const claimWarning = await claimImportedFranchiseClients(supabase, {
    writeOrganizationId: organizationId,
    credentialsOrganizationId,
    franchise,
    cursor,
  });
  const config = await getOrganizationSaeConfig(credentialsOrganizationId);
  const keepSaeId = await clientColumnAvailable(supabase, "sae_abonado_id");
  const keepFranquicia = await clientColumnAvailable(supabase, "franquicia");
  const saeCursor = cursor && cursor !== "start" ? cursor : null;
  const listed = await searchSaeAbonados(config, {
    limit: saePageLimit,
    cursor: saeCursor,
    franquiciaNombre: franchise,
  }).catch(async (error: unknown) => {
    if (saePageLimit === 40) throw error;
    saePageLimit = 40;
    return searchSaeAbonados(config, {
      limit: saePageLimit,
      cursor: saeCursor,
      franquiciaNombre: franchise,
    });
  });
  const next = listed.pagination?.nextPageToken?.trim() || null;
  const wanted = franchise?.trim() || "";
  const contracts = (listed.data || []).filter((abonado) => {
    if (!wanted) return true;
    const name = abonado.franquiciaNombre?.trim() || "";
    if (!name) return true;
    return sameFranchise(name, wanted);
  });
  const counts: DirectorySyncResult = {
    ...EMPTY,
    processed: contracts.length,
    done: !next,
    nextCursor: next,
    errors: claimWarning ? [claimWarning] : [],
  };
  const incoming = contracts.map((abonado) => ({
    name: abonado.nombreAbonado,
    cedula: cedulaDigits(abonado.cedula) || null,
    phone: null,
    zone: abonado.direccionServicio || null,
    plan: null,
    account: accountFromSaeContract(abonado.estadoContrato),
    wisproId: null,
    saeAbonadoId: keepSaeId ? abonado.abonadoId?.trim() || null : null,
    franquicia: keepFranquicia ? abonado.franquiciaNombre?.trim() || null : null,
  }));
  const targets = franchise
    ? new Map<string, string>()
    : await loadFranchiseTargets(supabase, credentialsOrganizationId);
  const groups = new Map<string, typeof incoming>();
  for (const client of incoming) {
    const targetId = franchise
      ? organizationId
      : targets.get(franchiseKey(client.franquicia)) || organizationId;
    const group = groups.get(targetId) || [];
    group.push(client);
    groups.set(targetId, group);
  }
  for (const [targetId, group] of groups) {
    const index = await loadMatches(
      supabase,
      targetId,
      {
        wisproIds: [],
        cedulas: group.map((client) => cedulaDigits(client.cedula)),
        saeIds: group.map((client) => client.saeAbonadoId || ""),
      },
      { sae: keepSaeId, franquicia: keepFranquicia },
    );
    for (const client of group) {
      await applyClient(supabase, targetId, index, client, counts);
    }
  }
  counts.errors = counts.errors.slice(0, 12);
  return counts;
};

export const syncClientDirectoryPage = async (
  supabase: SupabaseClient,
  organizationId: string,
  provider: DirectorySyncProvider,
  cursor: string | null,
  runId: number | null = null,
  franchise: string | null = null,
  credentialsOrganizationId: string = organizationId,
) => {
  const run = await openSyncRun(supabase, organizationId, provider, runId);
  const counts =
    provider === "wispro"
      ? await syncWisproPage(supabase, organizationId, cursor)
      : await syncSaePage(
          supabase,
          organizationId,
          cursor,
          franchise,
          credentialsOrganizationId,
        );
  counts.runId = run?.id ?? null;
  await saveSyncRun(supabase, run, counts);
  return counts;
};
