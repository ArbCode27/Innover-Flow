const emptyToNull = (value: string | null | undefined) => {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed || null;
};

export const APP_ORGANIZATION_PROFILE_COLUMNS =
  "id, name, slug, legal_name, tax_id, email, phone, address, logo_url, timezone, currency, status";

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
};

export const toAppOrganizationProfile = (
  row: AppOrganizationProfileSource,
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
});
