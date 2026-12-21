import type { SupabaseClient } from "@supabase/supabase-js";
import {
  approveCrmPayment,
  type CrmPayment,
} from "@/app/api/crm/_lib/crm-payments";
import {
  createWisproInvoicingPayment,
  fetchInvoicingForWisproClientId,
  getPlanPriceById,
  listPendingInvoicesForClient,
  resolveLatestPendingInvoiceDate,
  resolvePreferredContract,
  searchWisproByCedula,
  withOrganizationWispro,
} from "@/app/api/crm/_lib/wispro-api";
import { parseCommercialPlanPrice, resolveApprovePayment } from "@/lib/wispro-rules";

const readStoredWisproPayment = (payment: CrmPayment) => {
  const stored = payment.receipt_metadata?.wispro_payment;
  if (!stored || typeof stored !== "object") return null;
  const row = stored as Record<string, unknown>;
  const id = String(row.id || "").trim();
  if (!id) return null;
  return {
    id,
    state: row.state ? String(row.state) : null,
    payment_date: String(row.payment_date || payment.payment_date),
    amount: Number(row.amount || payment.amount || 0),
    transaction_code: row.transaction_code ? String(row.transaction_code) : payment.transaction_code,
    raw: row.response ?? null,
  };
};

export const registerWisproPayment = async (
  supabase: SupabaseClient,
  payment: CrmPayment,
  organizationId: string,
  options?: { approve?: boolean },
) => {
  let current = payment;
  if (!current.wispro_client_id && current.cedula) {
    const matches = await withOrganizationWispro(organizationId, () =>
      searchWisproByCedula(current.cedula || ""),
    );
    const resolvedId = matches[0]?.customer?.id?.trim() || "";
    if (resolvedId) {
      current = { ...current, wispro_client_id: resolvedId };
      await supabase
        .from("crm_payments")
        .update({ wispro_client_id: resolvedId })
        .eq("id", current.id);
    }
  }

  if (!current.wispro_client_id) {
    throw new Error("El pago no tiene un cliente de Wispro");
  }

  const alreadyPosted = readStoredWisproPayment(current);
  if (alreadyPosted) {
    if (options?.approve === false) return current;
    const approved = await approveCrmPayment(supabase, {
      payment: current,
      wisproPayment: alreadyPosted,
    });
    if (!approved) {
      throw new Error("No se pudo aprobar el pago en el CRM");
    }
    return approved;
  }

  const pendingInvoices = await withOrganizationWispro(organizationId, () =>
    listPendingInvoicesForClient({
      wisproClientId: current.wispro_client_id,
      cedula: current.cedula,
    }),
  );

  let planAmount: number | null = null;
  if (!pendingInvoices.some((invoice) => invoice.balance > 0.01)) {
    try {
      const invoicing = await withOrganizationWispro(organizationId, () =>
        fetchInvoicingForWisproClientId(current.wispro_client_id || ""),
      );
      const preferred = resolvePreferredContract(invoicing.contracts);
      const planId = preferred?.plan_id || "";
      planAmount = planId
        ? await withOrganizationWispro(organizationId, () => getPlanPriceById(planId))
        : parseCommercialPlanPrice({ name: invoicing.invoicing.planName });
    } catch (error) {
      console.warn("[WISPRO_PAYMENT] plan_price_soft_failed", {
        paymentId: current.id,
        error: error instanceof Error ? error.message : "No se pudo leer el precio del plan",
      });
    }
  }

  const decision = resolveApprovePayment({
    paidAmount: Number(current.amount),
    invoices: pendingInvoices.map((invoice) => ({
      id: invoice.id,
      balance: invoice.balance,
      amount: invoice.amount,
      issuedAt: invoice.issued_at,
      firstDueDate: invoice.first_due_date,
      periodTo: invoice.period_to,
      invoiceNumber: invoice.invoice_number,
      state: invoice.state,
    })),
    planAmount,
  });

  const wisproPayment = await withOrganizationWispro(organizationId, () =>
    createWisproInvoicingPayment({
      clientId: current.wispro_client_id || "",
      amount: decision.postAmount,
      paymentDate: current.payment_date,
      transactionCode: current.transaction_code,
      invoiceIds: decision.invoiceIds,
      comment: [
        "Pago aprobado desde CRM",
        `Banco: ${current.bank}`,
        `Referencia: ${current.transaction_code}`,
        current.comment ? `Comentario: ${current.comment}` : null,
        decision.comment,
      ]
        .filter(Boolean)
        .join(" | "),
    }),
  );

  const latestInvoiceDate = resolveLatestPendingInvoiceDate(pendingInvoices);
  const prepared = {
    ...current,
    expected_amount: decision.expectedAmount,
    plan_amount: decision.planAmount,
    receipt_metadata: {
      ...(current.receipt_metadata || {}),
      billing_system: "wispro",
      latest_invoice_date: latestInvoiceDate,
      wispro_invoice_match: {
        attempted_at: new Date().toISOString(),
        strategy: decision.strategy,
        kind: decision.kind,
        invoice_ids: decision.invoiceIds,
        paid_amount: decision.paidAmount,
        post_amount: decision.postAmount,
        expected_amount: decision.expectedAmount,
        remaining_amount: decision.remainingAmount,
        plan_amount: decision.planAmount,
      },
    },
  };

  if (options?.approve === false) {
    const { data, error } = await supabase
      .from("crm_payments")
      .update({
        wispro_client_id: current.wispro_client_id,
        expected_amount: prepared.expected_amount,
        plan_amount: prepared.plan_amount,
        receipt_metadata: {
          ...prepared.receipt_metadata,
          wispro_payment: {
            id: wisproPayment.id,
            state: wisproPayment.state,
            amount: wisproPayment.amount,
            payment_date: wisproPayment.payment_date,
            transaction_code: wisproPayment.transaction_code,
            response: wisproPayment.raw,
            registered_at: new Date().toISOString(),
          },
        },
      })
      .eq("id", current.id)
      .select("*")
      .maybeSingle<CrmPayment>();
    if (error) throw new Error(error.message);
    return data || prepared;
  }

  const approved = await approveCrmPayment(supabase, {
    payment: prepared,
    expectedAmount: decision.expectedAmount,
    planAmount: decision.planAmount,
    wisproPayment,
  });
  if (!approved) {
    throw new Error("No se pudo aprobar el pago en el CRM");
  }
  return approved;
};
