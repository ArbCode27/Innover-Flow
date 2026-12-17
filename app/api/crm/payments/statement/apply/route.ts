import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { approveCrmPaymentManual } from "@/app/api/crm/_lib/crm-payments";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { resolveOrganizationScope } from "@/app/api/crm/_lib/organization-scope";
import { notifyClientPaymentConfirmed } from "@/app/api/crm/_lib/payment-confirmation";
import { applyPaymentReviewOwnership } from "@/app/api/crm/_lib/payment-review-ownership";
import { assertStatementReviewer } from "@/app/api/crm/_lib/statement-access";
import {
  StatementCatalogError,
  canonicalStatementBank,
  loadStatementCatalog,
} from "@/app/api/crm/_lib/statement-banks";
import {
  conciliateSaePayment,
  SaePaymentSyncError,
} from "@/app/api/crm/_lib/sae-payment-sync";
import { normalizeReceptorBank } from "@/app/crm/_lib/payments";
import {
  referenceDigits,
  referencesMatch,
  selectStatementBank,
  statementBankKey,
} from "@/app/crm/_lib/bank-statement";
import { canConciliateSaePayment, readSaePaymentSnapshot } from "@/lib/sae-cuentas";
import type { CrmPayment } from "@/app/api/crm/_lib/crm-payments";

const bodySchema = z.object({
  payment_id: z.string().uuid(),
  account_id: z.string().trim().min(1).max(80),
  bank: z.string().trim().min(1).max(80),
  reference: z.string().trim().min(1).max(80),
  amount: z.number().positive().max(1_000_000_000),
  agent_id: z.coerce.number().int().positive(),
});

const positiveAmount = (value: unknown) => {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
  }
  if (typeof value !== "string") return null;
  const parsed = Number.parseFloat(value.trim().replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : null;
};

const failed = (
  status: number,
  error: string,
  extra?: { conciliado?: boolean; approved?: boolean; clientNotified?: boolean },
) =>
  NextResponse.json(
    {
      ok: false,
      conciliado: extra?.conciliado ?? false,
      approved: extra?.approved ?? false,
      clientNotified: extra?.clientNotified ?? false,
      error,
    },
    { status },
  );

export const POST = async (request: NextRequest) => {
  try {
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return failed(400, parsed.error.issues[0]?.message || "Datos inválidos");
    }
    const { context, supabase } = await assertStatementReviewer(
      request,
      parsed.data.agent_id,
    );
    const scope = await resolveOrganizationScope(supabase, context.organizationId);
    const catalog = await loadStatementCatalog(
      supabase,
      scope.readOrganizationIds,
      context.organizationId,
    );
    const bank = selectStatementBank(catalog.verifiable, parsed.data.bank);
    if (!bank) {
      return failed(400, "Ese banco no está habilitado para conciliar por estado de cuenta");
    }
    const account = catalog.accounts.find(
      (item) =>
        item.id === parsed.data.account_id &&
        statementBankKey(item.bank) === statementBankKey(bank.name),
    );
    if (!account) {
      return failed(400, "La cuenta no pertenece al banco elegido");
    }

    const { data: payment, error } = await supabase
      .from("crm_payments")
      .select("*")
      .eq("id", parsed.data.payment_id)
      .in("organization_id", scope.readOrganizationIds)
      .maybeSingle<CrmPayment>();
    if (error) {
      return failed(502, "No se pudo leer el pago");
    }
    if (!payment) {
      return failed(404, "Pago no encontrado");
    }
    if (payment.wispro_client_id) {
      return failed(409, "Este pago es de Wispro y no se concilia por estado de cuenta");
    }
    if (payment.status === "RECHAZADO" || payment.status === "DUPLICADO") {
      return failed(409, "Ese pago no se puede conciliar");
    }
    if (!referencesMatch(String(payment.transaction_code || ""), parsed.data.reference)) {
      return failed(409, "La referencia no coincide con el pago");
    }
    const paymentAmount =
      positiveAmount(payment.receipt_metadata?.amount_bs) ??
      positiveAmount(payment.amount_raw) ??
      positiveAmount(payment.amount);
    const sameReference =
      referenceDigits(String(payment.transaction_code || "")) ===
      referenceDigits(parsed.data.reference);
    if (
      !sameReference &&
      (paymentAmount == null || Math.abs(paymentAmount - parsed.data.amount) > 0.01)
    ) {
      return failed(409, "El monto no coincide con la referencia del estado de cuenta");
    }
    const paymentBank = normalizeReceptorBank(payment.receptor_bank || payment.bank) || "";
    if (statementBankKey(paymentBank) !== statementBankKey(canonicalStatementBank(bank.name))) {
      return failed(409, "El pago no corresponde al banco del estado de cuenta");
    }
    const snapshot = readSaePaymentSnapshot(payment.receipt_metadata);
    if (snapshot.conciliadoAt || snapshot.stage === "conciliada") {
      return failed(409, "Ese pago ya está conciliado", { conciliado: true, approved: payment.status === "APROBADO" });
    }
    if (!canConciliateSaePayment(snapshot) || snapshot.registroAt || snapshot.stage === "registrada") {
      return failed(409, "Ese pago no se puede conciliar por la API");
    }

    let conciliadoPayment = payment;
    try {
      const conciliation = await conciliateSaePayment(supabase, payment, account.id);
      conciliadoPayment = conciliation.payment;
    } catch (conciliateError) {
      const stayed =
        conciliateError instanceof SaePaymentSyncError &&
        Boolean(readSaePaymentSnapshot(conciliateError.payment?.receipt_metadata).conciliadoAt);
      return failed(
        conciliateError instanceof SaePaymentSyncError ? conciliateError.status : 502,
        conciliateError instanceof Error
          ? conciliateError.message
          : "No se pudo conciliar el pago",
        { conciliado: stayed },
      );
    }

    let approved = conciliadoPayment;
    try {
      const saved = await approveCrmPaymentManual(supabase, conciliadoPayment);
      if (!saved) throw new Error("No se pudo aprobar el pago en el CRM");
      approved = saved;
    } catch (approveError) {
      const message =
        approveError instanceof Error ? approveError.message : "No se pudo aprobar el pago";
      return failed(
        409,
        `El pago quedó conciliado en facturación, pero no se pudo aprobar en el CRM. ${message}`,
        { conciliado: true, approved: false },
      );
    }

    try {
      await applyPaymentReviewOwnership(supabase, {
        paymentId: approved.id,
        conversationId: approved.conversation_id,
        clientId: approved.client_id,
        agentId: parsed.data.agent_id,
        action: "approve",
      });
    } catch (ownershipError) {
      console.warn("[STATEMENT] ownership_failed", ownershipError);
    }

    const confirmation = await notifyClientPaymentConfirmed(supabase, {
      payment: approved,
    });
    if (confirmation.skipped === "send_failed" || confirmation.skipped === "missing_conversation") {
      const detail =
        confirmation.skipped === "missing_conversation"
          ? "No hay un chat para enviarla."
          : confirmation.error || "Inténtalo de nuevo desde el chat.";
      return failed(
        409,
        `El pago quedó conciliado y aprobado, pero no se pudo enviar la confirmación al cliente. ${detail}`,
        { conciliado: true, approved: true, clientNotified: false },
      );
    }

    return NextResponse.json({
      ok: true,
      conciliado: true,
      approved: true,
      clientNotified: confirmation.sent || confirmation.skipped === "already_sent",
      error: null,
    });
  } catch (error) {
    if (error instanceof CrmAuthError) {
      return failed(error.status, error.message);
    }
    if (error instanceof StatementCatalogError) {
      return failed(error.status, error.message);
    }
    console.error("[STATEMENT_APPLY]", error);
    return failed(500, error instanceof Error ? error.message : "No se pudo conciliar el pago");
  }
};
