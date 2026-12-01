import type { SupabaseClient } from "@supabase/supabase-js";
import type { BillingConnections } from "@/app/crm/_lib/billing-system";
import { isIntegrationConnected } from "./organization-integrations";

export type ResolvedBillingConnections = BillingConnections & {
  wisproOrganizationId: string | null;
  saeOrganizationId: string | null;
};

export const readBillingConnections = async (
  supabase: SupabaseClient,
  organizationIds: Array<string | null | undefined>,
): Promise<ResolvedBillingConnections> => {
  const ids = [...new Set(organizationIds.map((id) => id?.trim() || "").filter(Boolean))];
  let wisproOrganizationId: string | null = null;
  let saeOrganizationId: string | null = null;

  for (const organizationId of ids) {
    if (!wisproOrganizationId && (await isIntegrationConnected(supabase, organizationId, "wispro"))) {
      wisproOrganizationId = organizationId;
    }
    if (!saeOrganizationId && (await isIntegrationConnected(supabase, organizationId, "sae"))) {
      saeOrganizationId = organizationId;
    }
  }

  return {
    wispro: Boolean(wisproOrganizationId),
    sae: Boolean(saeOrganizationId),
    wisproOrganizationId,
    saeOrganizationId,
  };
};
