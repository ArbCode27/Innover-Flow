import type { SupabaseClient } from "@supabase/supabase-js";

const PAGE_SIZE = 1000;
const ID_CHUNK = 200;
const LOOKUP_CONCURRENCY = 5;

export type DirectoryClient = {
  id: number;
  organizationId: string;
  name: string;
  cedula: string | null;
};

export type DirectoryOnu = {
  id: number;
  client_id: number | null;
  sn: string | null;
  onu_external_id: string | null;
};

export const readQueryError = (error: unknown, fallback: string) => {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message.trim();
  }
  return fallback;
};

const throwQueryError = (error: unknown) => {
  if (!error) return;
  throw new Error(readQueryError(error, "Error de base de datos"));
};

export const listOrganizationClients = async (
  supabase: SupabaseClient,
  organizationId: string | readonly string[],
) => {
  const organizationIds = [...new Set(
    (Array.isArray(organizationId) ? organizationId : [organizationId])
      .map((id) => String(id || "").trim())
      .filter(Boolean),
  )];
  if (!organizationIds.length) return [] as DirectoryClient[];

  const clients: DirectoryClient[] = [];

  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("clients")
      .select("id, organization_id, name, cedula")
      .in("organization_id", organizationIds)
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    throwQueryError(error);

    const rows = data || [];
    for (const row of rows) {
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
    if (rows.length < PAGE_SIZE) break;
  }

  return clients;
};

export const listOnusForClients = async (
  supabase: SupabaseClient,
  clientIds: number[],
) => {
  if (!clientIds.length) return [] as DirectoryOnu[];

  const { count, error: countError } = await supabase
    .from("client_onus")
    .select("id", { count: "exact", head: true });
  throwQueryError(countError);
  if (!count) return [] as DirectoryOnu[];

  const chunks: number[][] = [];
  for (let index = 0; index < clientIds.length; index += ID_CHUNK) {
    chunks.push(clientIds.slice(index, index + ID_CHUNK));
  }

  const onus: DirectoryOnu[] = [];
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(LOOKUP_CONCURRENCY, chunks.length) },
    async () => {
      while (cursor < chunks.length) {
        const chunk = chunks[cursor];
        cursor += 1;
        if (!chunk?.length) continue;

        for (let from = 0; ; from += PAGE_SIZE) {
          const { data, error } = await supabase
            .from("client_onus")
            .select("id, client_id, sn, onu_external_id")
            .in("client_id", chunk)
            .order("id", { ascending: true })
            .range(from, from + PAGE_SIZE - 1);
          throwQueryError(error);

          const rows = data || [];
          for (const row of rows) {
            const id = Number(row.id);
            const clientId = Number(row.client_id);
            onus.push({
              id,
              client_id: Number.isInteger(clientId) && clientId > 0 ? clientId : null,
              sn: row.sn ? String(row.sn) : null,
              onu_external_id: row.onu_external_id ? String(row.onu_external_id) : null,
            });
          }
          if (rows.length < PAGE_SIZE) break;
        }
      }
    },
  );

  await Promise.all(workers);
  return onus;
};
