import type { SupabaseClient } from "@supabase/supabase-js";
import { readQueryError } from "./onu-directory";

const PAGE_SIZE = 1000;

type PageResult<T> = {
  data: T[] | null;
  error: unknown;
};

export const selectAllPages = async <T>(
  fetchPage: (from: number, to: number) => Promise<PageResult<T>>,
) => {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await fetchPage(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(readQueryError(error, "No se pudo leer una página de datos"));
    const page = data || [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
};

const CHUNK_SIZE = 200;

export const selectClientOnus = async (
  supabase: SupabaseClient,
  clientIds: number[],
) => {
  if (!clientIds.length) return [];

  const { count, error: countError } = await supabase
    .from("client_onus")
    .select("id", { count: "exact", head: true });
  if (countError) {
    console.warn("[CRM_DATA] No se pudo contar client_onus:", countError);
    return [];
  }
  if (!count) return [];

  const rows: Array<Record<string, unknown>> = [];
  for (let index = 0; index < clientIds.length; index += CHUNK_SIZE) {
    const chunk = clientIds.slice(index, index + CHUNK_SIZE);
    const page = await selectAllPages<Record<string, unknown>>(async (from, to) => {
      const result = await supabase
        .from("client_onus")
        .select(
          "id, client_id, onu_external_id, sn, board, port, rx_signal, status, olt_id, onu_number, zone, status_changed_at, signal_changed_at, updated_at",
        )
        .in("client_id", chunk)
        .order("id", { ascending: true })
        .range(from, to);
      return { data: result.data as Record<string, unknown>[] | null, error: result.error };
    });
    rows.push(...page);
  }
  return rows;
};
