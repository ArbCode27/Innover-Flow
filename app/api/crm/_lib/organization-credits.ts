import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isBillingPlanCode,
  isPublicBillingPlanCode,
  type BillingPlanCode,
  type CreditInteraction,
} from "@/lib/billing/plans";

export type CreditReservation = {
  ok: boolean;
  replay: boolean;
  reason: string;
  periodKey: string | null;
  includedCredits: number;
  usedCredits: number;
  alert80: boolean;
  alert100: boolean;
};

const emptyReservation = (reason: string): CreditReservation => ({
  ok: false,
  replay: false,
  reason,
  periodKey: null,
  includedCredits: 0,
  usedCredits: 0,
  alert80: false,
  alert100: false,
});

const readNumber = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export const reserveOrganizationCredits = async (
  supabase: SupabaseClient,
  input: {
    organizationId: string;
    interaction: CreditInteraction;
    credits: number;
    sourceKey: string;
    messageId?: number | null;
  },
): Promise<CreditReservation> => {
  const { data, error } = await supabase.rpc("reserve_organization_credits", {
    p_organization_id: input.organizationId,
    p_interaction: input.interaction,
    p_credits: input.credits,
    p_source_key: input.sourceKey,
    p_message_id: input.messageId ?? null,
  });

  if (error) {
    console.error("[CREDITS] reserve_failed", error);
    return emptyReservation("reserve_failed");
  }

  const row = (data || {}) as Record<string, unknown>;
  return {
    ok: row.ok === true,
    replay: row.replay === true,
    reason: String(row.reason || "unknown"),
    periodKey: typeof row.period_key === "string" ? row.period_key : null,
    includedCredits: readNumber(row.included_credits),
    usedCredits: readNumber(row.used_credits),
    alert80: row.alert_80 === true,
    alert100: row.alert_100 === true,
  };
};

export const releaseOrganizationCredits = async (
  supabase: SupabaseClient,
  input: { organizationId: string; sourceKey: string },
) => {
  const { error } = await supabase.rpc("release_organization_credits", {
    p_organization_id: input.organizationId,
    p_source_key: input.sourceKey,
  });
  if (error) {
    console.error("[CREDITS] release_failed", error);
  }
};

export const assignOrganizationPlan = async (
  supabase: SupabaseClient,
  input: {
    organizationId: string;
    planCode: string;
    assignedBy?: number | null;
    publicOnly?: boolean;
    status?: "pending_payment" | "active" | "suspended";
  },
) => {
  const allowed = input.publicOnly
    ? isPublicBillingPlanCode(input.planCode)
    : isBillingPlanCode(input.planCode);
  if (!allowed) {
    throw new Error("El plan seleccionado no está disponible");
  }

  const now = new Date().toISOString();
  const { data: existing, error: readError } = await supabase
    .from("organization_subscriptions")
    .select("organization_id")
    .eq("organization_id", input.organizationId)
    .maybeSingle();
  if (readError) throw readError;

  if (existing) {
    const { error } = await supabase
      .from("organization_subscriptions")
      .update({
        plan_code: input.planCode as BillingPlanCode,
        assigned_by: input.assignedBy ?? null,
        updated_at: now,
        ...(input.status ? { status: input.status } : {}),
      })
      .eq("organization_id", input.organizationId);
    if (error) throw error;
    return;
  }

  const { error } = await supabase.from("organization_subscriptions").insert({
    organization_id: input.organizationId,
    plan_code: input.planCode as BillingPlanCode,
    status: input.status ?? "pending_payment",
    assigned_by: input.assignedBy ?? null,
    updated_at: now,
  });
  if (error) throw error;
};

export type OrganizationCreditUsage = {
  periodKey: string | null;
  plan: {
    code: string;
    name: string;
    monthlyPriceUsd: number;
    monthlyCredits: number;
    overagePerThousandUsd: number;
    approxMessages: number;
    supportLevel: string;
  } | null;
  overagePolicy: "pause" | "bill" | null;
  status: string | null;
  paymentExempt: boolean;
  includedCredits: number;
  usedCredits: number;
  lifetimeCredits: number;
  remainingCredits: number;
  overageCredits: number;
  alerted80: boolean;
  alerted100: boolean;
  breakdown: Record<string, number>;
};

export const readOrganizationCreditUsage = async (
  supabase: SupabaseClient,
  organizationId: string,
): Promise<OrganizationCreditUsage> => {
  const { data, error } = await supabase.rpc("get_organization_credit_usage", {
    p_organization_id: organizationId,
  });
  if (error) throw error;
  const row = (data || {}) as Record<string, unknown>;
  const plan = row.plan && typeof row.plan === "object"
    ? (row.plan as Record<string, unknown>)
    : null;
  const breakdownRaw = row.breakdown && typeof row.breakdown === "object"
    ? (row.breakdown as Record<string, unknown>)
    : {};
  const policy = row.overage_policy === "bill" ? "bill" : row.overage_policy === "pause" ? "pause" : null;

  return {
    periodKey: typeof row.period_key === "string" ? row.period_key : null,
    plan: plan
      ? {
          code: String(plan.code || ""),
          name: String(plan.name || ""),
          monthlyPriceUsd: readNumber(plan.monthly_price_usd),
          monthlyCredits: readNumber(plan.monthly_credits),
          overagePerThousandUsd: readNumber(plan.overage_per_1000_usd),
          approxMessages: readNumber(plan.approx_messages),
          supportLevel: String(plan.support_level || ""),
        }
      : null,
    overagePolicy: policy,
    status: typeof row.status === "string" ? row.status : null,
    paymentExempt: row.payment_exempt === true,
    includedCredits: readNumber(row.included_credits),
    usedCredits: readNumber(row.used_credits),
    lifetimeCredits: readNumber(row.lifetime_credits),
    remainingCredits: readNumber(row.remaining_credits),
    overageCredits: readNumber(row.overage_credits),
    alerted80: row.alerted_80 === true,
    alerted100: row.alerted_100 === true,
    breakdown: Object.fromEntries(
      Object.entries(breakdownRaw).map(([key, value]) => [key, readNumber(value)]),
    ),
  };
};

export type FranchiseCreditUsage = {
  organizationId: string;
  planCode: string | null;
  planName: string | null;
  includedCredits: number;
  usedCredits: number;
  remainingCredits: number;
  overageCredits: number;
  alerted80: boolean;
  alerted100: boolean;
};

export const readFranchiseCreditUsage = async (
  supabase: SupabaseClient,
  organizationIds: string[],
): Promise<FranchiseCreditUsage[]> => {
  if (!organizationIds.length) return [];
  const { data, error } = await supabase.rpc("credit_usage_for_organizations", {
    p_ids: organizationIds,
  });
  if (error) throw error;
  const rows = Array.isArray(data) ? data : [];
  return rows.map((item) => {
    const row = item as Record<string, unknown>;
    return {
      organizationId: String(row.organization_id || ""),
      planCode: row.plan_code ? String(row.plan_code) : null,
      planName: row.plan_name ? String(row.plan_name) : null,
      includedCredits: readNumber(row.included_credits),
      usedCredits: readNumber(row.used_credits),
      remainingCredits: readNumber(row.remaining_credits),
      overageCredits: readNumber(row.overage_credits),
      alerted80: row.alerted_80 === true,
      alerted100: row.alerted_100 === true,
    };
  });
};
