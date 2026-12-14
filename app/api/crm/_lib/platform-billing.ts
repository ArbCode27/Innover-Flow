import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { billingPlanByCode } from "@/lib/billing/plans";

export const platformReceiptSchema = z.object({
  method: z.enum(["zelle", "binance", "bolivares"]),
  reference: z
    .string()
    .trim()
    .min(4, "La referencia debe tener al menos 4 caracteres")
    .max(80),
  note: z.string().trim().max(300).optional(),
});

export class PlatformBillingError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 409 = 400,
  ) {
    super(message);
    this.name = "PlatformBillingError";
  }
}

export const createPlatformPayment = async (
  supabase: SupabaseClient,
  input: {
    organizationId: string;
    kind: "subscription" | "sede";
    planCode: string;
    method: string;
    reference: string;
    note?: string | null;
    submittedBy?: number | null;
    sedeRequestId?: string | null;
    receiptPath?: string | null;
    status?: "in_review" | "approved";
    reviewedBy?: number | null;
  },
) => {
  const plan = billingPlanByCode(input.planCode);
  if (!plan) {
    throw new PlatformBillingError("El plan seleccionado no está disponible");
  }

  const { data, error } = await supabase
    .from("platform_payments")
    .insert({
      organization_id: input.organizationId,
      sede_request_id: input.sedeRequestId ?? null,
      kind: input.kind,
      plan_code: plan.code,
      amount_usd: plan.priceUsd,
      method: input.method,
      reference: input.reference.trim(),
      note: input.note?.trim() || null,
      receipt_path: input.receiptPath ?? null,
      status: input.status ?? "in_review",
      submitted_by: input.submittedBy ?? null,
      reviewed_by: input.status === "approved" ? input.reviewedBy ?? null : null,
      reviewed_at: input.status === "approved" ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .select("id, status, amount_usd, plan_code, method, reference")
    .single();

  if (error) {
    if (error.code === "23505") {
      throw new PlatformBillingError("Ya hay un pago de este plan en revisión", 409);
    }
    throw error;
  }

  return data;
};
