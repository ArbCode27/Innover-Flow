import type { SupabaseClient } from "@supabase/supabase-js";
import {
  readFranchiseClaimCounts,
  type FranchiseClaimCounts,
} from "@/app/crm/_lib/franchise-claim";
import { readQueryError } from "./onu-directory";

const EMPTY_CLAIM: FranchiseClaimCounts = {
  moved: 0,
  merged: 0,
  skipped: 0,
};

const functionIsMissing = (error: unknown) =>
  readQueryError(error, "").includes("claim_franchise_clients");

const CLAIM_UNAVAILABLE =
  "Falta aplicar la migración para pasar los clientes que ya están en la principal";

const parentColumnIsMissing = (error: unknown) =>
  readQueryError(error, "").includes("parent_organization_id");

export const claimFranchiseClients = async (
  supabase: SupabaseClient,
  parentOrganizationId: string,
  franchiseOrganizationId: string,
  franchiseName: string,
): Promise<FranchiseClaimCounts> => {
  const name = franchiseName.trim();
  if (!name) return { ...EMPTY_CLAIM };

  const { data, error } = await supabase.rpc("claim_franchise_clients", {
    parent_id: parentOrganizationId,
    child_id: franchiseOrganizationId,
    franchise_name: name,
  });
  if (error) {
    if (functionIsMissing(error)) throw new Error(CLAIM_UNAVAILABLE);
    throw new Error(readQueryError(error, "No se pudieron pasar los clientes a la franquicia"));
  }
  return readFranchiseClaimCounts(data);
};

export const claimImportedFranchiseClients = async (
  supabase: SupabaseClient,
  input: {
    writeOrganizationId: string;
    credentialsOrganizationId: string;
    franchise: string | null;
    cursor: string | null;
  },
): Promise<string | null> => {
  if (input.cursor && input.cursor !== "start") return null;

  try {
    if (input.franchise) {
      const { data, error } = await supabase
        .from("organizations")
        .select("parent_organization_id, sae_franchise_name")
        .eq("id", input.writeOrganizationId)
        .maybeSingle();
      if (error) {
        if (parentColumnIsMissing(error)) return null;
        throw error;
      }
      const parentId = String(data?.parent_organization_id || "");
      if (!parentId) return null;
      await claimFranchiseClients(
        supabase,
        parentId,
        input.writeOrganizationId,
        String(data?.sae_franchise_name || input.franchise),
      );
      return null;
    }

    const { data, error } = await supabase
      .from("organizations")
      .select("id, sae_franchise_name")
      .eq("parent_organization_id", input.credentialsOrganizationId);
    if (error) {
      if (parentColumnIsMissing(error)) return null;
      throw error;
    }
    for (const row of data || []) {
      const name = String(row.sae_franchise_name || "").trim();
      if (!name) continue;
      await claimFranchiseClients(supabase, input.credentialsOrganizationId, String(row.id), name);
    }
    return null;
  } catch (error) {
    if (parentColumnIsMissing(error)) return null;
    if (functionIsMissing(error) || readQueryError(error, "") === CLAIM_UNAVAILABLE) {
      return CLAIM_UNAVAILABLE;
    }
    throw error;
  }
};
