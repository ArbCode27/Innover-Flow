import type { SupabaseClient } from "@supabase/supabase-js";

const emptyToNull = (value: string | null | undefined) => {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed || null;
};

export const APP_ORGANIZATION_PROFILE_COLUMNS =
  "id, name, slug, legal_name, tax_id, email, phone, address, logo_url, timezone, currency, status, parent_organization_id";

export type AppOrganizationProfileSource = {
  id: string;
  name: string;
  slug: string;
  legal_name?: string | null;
  tax_id?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  logo_url?: string | null;
  timezone?: string | null;
  currency?: string | null;
  /** Nulo cuando esta fila ya es la organización principal. */
  parent_organization_id?: string | null;
};

export type AppOrganizationParentProfile = {
  id: string;
  name: string;
  logo_url: string | null;
};

export type AppOrganizationProfile = {
  id: string;
  name: string;
  slug: string;
  legal_name: string | null;
  tax_id: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  logo_url: string | null;
  timezone: string;
  currency: string;
  /** Organización principal. Nulo si esta sesión ya es la principal. */
  parent: AppOrganizationParentProfile | null;
};

const toParentProfile = (
  parent?: { id: string; name: string; logo_url?: string | null } | null,
): AppOrganizationParentProfile | null => {
  const id = parent?.id?.trim() || "";
  const name = parent?.name?.trim() || "";
  if (!id || !name) return null;
  return {
    id,
    name,
    logo_url: emptyToNull(parent?.logo_url),
  };
};

export const toAppOrganizationProfile = (
  row: AppOrganizationProfileSource,
  parent?: { id: string; name: string; logo_url?: string | null } | null,
): AppOrganizationProfile => ({
  id: row.id,
  name: row.name.trim(),
  slug: row.slug,
  legal_name: emptyToNull(row.legal_name),
  tax_id: emptyToNull(row.tax_id),
  email: emptyToNull(row.email),
  phone: emptyToNull(row.phone),
  address: emptyToNull(row.address),
  logo_url: emptyToNull(row.logo_url),
  timezone: emptyToNull(row.timezone) || "America/Caracas",
  currency: (emptyToNull(row.currency) || "USD").toUpperCase(),
  parent: toParentProfile(parent),
});

/**
 * Si la sesión es de una franquicia, adjunta nombre y logo de la
 * organización principal (`organizations.parent_organization_id`).
 */
export const loadAppOrganizationProfile = async (
  supabase: SupabaseClient,
  row: AppOrganizationProfileSource,
): Promise<AppOrganizationProfile> => {
  const parentId = row.parent_organization_id?.trim() || "";
  if (!parentId) return toAppOrganizationProfile(row, null);

  const { data, error } = await supabase
    .from("organizations")
    .select("id, name, logo_url")
    .eq("id", parentId)
    .maybeSingle();

  if (error) throw error;
  return toAppOrganizationProfile(row, data);
};
