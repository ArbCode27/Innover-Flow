import { NextRequest, NextResponse } from "next/server";
import { sweepAllDuePaymentPromises } from "@/app/api/crm/_lib/payment-promises";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import {
  readWebhookSecretHeader,
  webhookSecretStatus,
} from "@/app/api/webhooks/_lib/webhook-secret";

export const dynamic = "force-dynamic";

const cronSecret = () =>
  process.env.CRON_SECRET?.trim() || process.env.CRM_INTERNAL_SECRET?.trim() || "";

const authorizeSweep = (request: NextRequest) => {
  const expected = cronSecret();
  const provided =
    readWebhookSecretHeader(request.headers) ||
    request.headers.get("x-crm-internal-secret")?.trim() ||
    "";
  return webhookSecretStatus(expected, provided);
};

const runSweep = async (request: NextRequest) => {
  const secretStatus = authorizeSweep(request);
  if (secretStatus !== "ok") {
    return NextResponse.json(
      {
        ok: false,
        error:
          secretStatus === "missing_config"
            ? "El barrido de promesas no está configurado"
            : "No autorizado",
      },
      { status: secretStatus === "missing_config" ? 503 : 401 },
    );
  }

  try {
    const result = await sweepAllDuePaymentPromises(getSupabaseAdmin());
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "No se pudo barrer las promesas";
    console.error("[PAYMENT_PROMISE_SWEEP]", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
};

export const GET = runSweep;
export const POST = runSweep;
