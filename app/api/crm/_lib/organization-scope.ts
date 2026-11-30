import type { SupabaseClient } from "@supabase/supabase-js";
import {
  OrganizationScopeError,
  readIdsForScope,
} from "@/app/crm/_lib/organization-scope";
import { readQueryError } from "./onu-directory";

export { OrganizationScopeError, readIdsForScope };

export type FranchiseRecord = {
  id: string;
  name: string;
  saeFranchiseName: string | null;
};

export type OrganizationScope = {
  schemaReady: boolean;
  sessionOrganizationId: string;
  isRoot: boolean;
  isFranchise: boolean;
  saeFranchiseName: string | null;
  parentOrganizationId: string | null;
  franchises: FranchiseRecord[];
  readOrganizationIds: string[];
};

const singleOrganizationScope = (organizationId: string): OrganizationScope => ({
  schemaReady: false,
  sessionOrganizationId: organizationId,
  isRoot: false,
  isFranchise: false,
  saeFranchiseName: null,
  parentOrganizationId: null,
  franchises: [],
  readOrganizationIds: [organizationId],
});

const missingFranchiseColumns = (error: unknown) => {
  const message = readQueryError(error, "");
  return message.includes("parent_organization_id") || message.includes("sae_franchise_name");
};

export const resolveOrganizationScope = async (
  supabase: SupabaseClient,
  organizationId: string,
  franchiseId?: string | null,
): Promise<OrganizationScope> => {
  const { data, error } = await supabase
    .from("organizations")
    .select("id, name, parent_organization_id, sae_franchise_name")
    .eq("id", organizationId)
    .maybeSingle();

  if (error) {
    if (missingFranchiseColumns(error)) return singleOrganizationScope(organizationId);
    throw new Error(readQueryError(error, "No se pudo leer la organización"));
  }
  if (!data) throw new OrganizationScopeError("Organización no encontrada", 403);

  const parentOrganizationId = (data.parent_organization_id as string | null) || null;
  const saeFranchiseName = String(data.sae_franchise_name || "").trim() || null;

  if (parentOrganizationId) {
    const read = readIdsForScope({
      sessionOrganizationId: organizationId,
      isFranchise: true,
      childIds: [],
      franchiseId,
    });
    return {
      schemaReady: true,
      sessionOrganizationId: organizationId,
      isRoot: false,
      isFranchise: true,
      saeFranchiseName,
      parentOrganizationId,
      franchises: [],
      readOrganizationIds: read.ids,
    };
  }

  const childrenResult = await supabase
    .from("organizations")
    .select("id, name, sae_franchise_name")
    .eq("parent_organization_id", organizationId)
    .order("name", { ascending: true });

  if (childrenResult.error) {
    if (missingFranchiseColumns(childrenResult.error)) {
      return singleOrganizationScope(organizationId);
    }
    throw new Error(readQueryError(childrenResult.error, "No se pudieron leer las franquicias"));
  }

  const franchises = (childrenResult.data || []).map((row) => ({
    id: String(row.id),
    name: String(row.name || ""),
    saeFranchiseName: String(row.sae_franchise_name || "").trim() || null,
  }));
  const read = readIdsForScope({
    sessionOrganizationId: organizationId,
    isFranchise: false,
    childIds: franchises.map((item) => item.id),
    franchiseId,
  });

  return {
    schemaReady: true,
    sessionOrganizationId: organizationId,
    isRoot: true,
    isFranchise: false,
    saeFranchiseName: null,
    parentOrganizationId: null,
    franchises,
    readOrganizationIds: read.ids,
  };
};

export const resolveSaeImportTarget = async (
  supabase: SupabaseClient,
  sessionOrganizationId: string,
  requestedFranchise?: string | null,
) => {
  const scope = await resolveOrganizationScope(supabase, sessionOrganizationId);
  if (!scope.schemaReady) {
    return {
      writeOrganizationId: sessionOrganizationId,
      credentialsOrganizationId: sessionOrganizationId,
      franchise: requestedFranchise?.trim() || null,
    };
  }
  if (scope.isFranchise) {
    if (!scope.saeFranchiseName) {
      throw new OrganizationScopeError(
        "Esta franquicia no tiene el nombre SAE configurado",
        400,
      );
    }
    return {
      writeOrganizationId: sessionOrganizationId,
      credentialsOrganizationId: sessionOrganizationId,
      franchise: scope.saeFranchiseName,
    };
  }

  const requested = requestedFranchise?.trim() || "";
  if (!requested) {
    return {
      writeOrganizationId: sessionOrganizationId,
      credentialsOrganizationId: sessionOrganizationId,
      franchise: null,
    };
  }

  const match = scope.franchises.find(
    (item) =>
      item.saeFranchiseName?.localeCompare(requested, "es", { sensitivity: "accent" }) === 0
      || item.name.localeCompare(requested, "es", { sensitivity: "accent" }) === 0,
  );
  if (!match) {
    throw new OrganizationScopeError(
      "Crea la franquicia antes de importar sus clientes",
      400,
    );
  }
  return {
    writeOrganizationId: match.id,
    credentialsOrganizationId: sessionOrganizationId,
    franchise: match.saeFranchiseName || match.name,
  };
};
