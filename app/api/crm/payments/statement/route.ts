import { NextRequest, NextResponse } from "next/server";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { resolveOrganizationScope } from "@/app/api/crm/_lib/organization-scope";
import { assertStatementReviewer, caracasTodayIso } from "@/app/api/crm/_lib/statement-access";
import {
  StatementCatalogError,
  loadStatementCatalog,
} from "@/app/api/crm/_lib/statement-banks";
import { readStatementMatrix } from "@/app/api/crm/_lib/statement-file";
import { normalizeReceptorBank } from "@/app/crm/_lib/payments";
import {
  STATEMENT_PAYMENT_LIMIT,
  StatementReadError,
  analyzeStatement,
  selectStatementBank,
  type StatementPoolPayment,
} from "@/app/crm/_lib/bank-statement";
import { canConciliateSaePayment, readSaePaymentSnapshot } from "@/lib/sae-cuentas";

export const runtime = "nodejs";
export const maxDuration = 60;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const digits = (value: unknown) => String(value || "").replace(/\D/g, "");

const positiveAmount = (value: unknown) => {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
  }
  if (typeof value !== "string") return null;
  const parsed = Number.parseFloat(value.trim().replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : null;
};

const jsonError = (error: unknown, fallback: string) => {
  if (error instanceof CrmAuthError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof StatementReadError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof StatementCatalogError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error("[STATEMENT]", error);
  return NextResponse.json(
    { error: error instanceof Error ? error.message : fallback },
    { status: 500 },
  );
};

export const POST = async (request: NextRequest) => {
  try {
    const form = await request.formData();
    const agentId = Number(form.get("agent_id"));
    const bankRequested = String(form.get("bank") || "");
    const paymentFrom = String(form.get("payment_from") || "");
    const paymentTo = String(form.get("payment_to") || "");
    const file = form.get("file");

    if (!Number.isInteger(agentId) || agentId <= 0) {
      return NextResponse.json({ error: "Falta el asesor de la sesión" }, { status: 400 });
    }
    const { context, supabase } = await assertStatementReviewer(request, agentId);

    if (!ISO_DATE.test(paymentFrom) || !ISO_DATE.test(paymentTo)) {
      return NextResponse.json({ error: "Indica un rango de fechas válido" }, { status: 400 });
    }
    if (paymentFrom > paymentTo) {
      return NextResponse.json(
        { error: "La fecha inicial no puede ser posterior a la final" },
        { status: 400 },
      );
    }
    const today = caracasTodayIso();
    if (paymentFrom > today || paymentTo > today) {
      return NextResponse.json({ error: "No puedes elegir una fecha futura" }, { status: 400 });
    }
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Sube el estado de cuenta" }, { status: 400 });
    }

    const scope = await resolveOrganizationScope(supabase, context.organizationId);
    const catalog = await loadStatementCatalog(
      supabase,
      scope.readOrganizationIds,
      context.organizationId,
    );
    const bank = selectStatementBank(catalog.verifiable, bankRequested);
    if (!bank) {
      return NextResponse.json(
        { error: "Ese banco no está habilitado para conciliar por estado de cuenta" },
        { status: 400 },
      );
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const rows = await readStatementMatrix(file.name || "estado-de-cuenta", bytes);

    const { data, error } = await supabase
      .from("crm_payments")
      .select(
        "id, client_name, transaction_code, amount, amount_raw, bank, receptor_bank, status, payment_date, cedula, wispro_client_id, receipt_metadata",
      )
      .in("organization_id", scope.readOrganizationIds)
      .gte("payment_date", paymentFrom)
      .lte("payment_date", paymentTo)
      .order("payment_date", { ascending: true })
      .limit(STATEMENT_PAYMENT_LIMIT + 1);
    if (error) {
      return NextResponse.json(
        { error: "No se pudieron cargar los pagos del rango" },
        { status: 502 },
      );
    }

    const listed = data || [];
    const truncated = listed.length > STATEMENT_PAYMENT_LIMIT;
    const payments: StatementPoolPayment[] = listed.slice(0, STATEMENT_PAYMENT_LIMIT).map((row) => {
      const snapshot = readSaePaymentSnapshot(
        row.receipt_metadata && typeof row.receipt_metadata === "object"
          ? (row.receipt_metadata as Record<string, unknown>)
          : {},
      );
      const conciliado = Boolean(snapshot.conciliadoAt || snapshot.stage === "conciliada");
      const legacyReported = Boolean(snapshot.registroAt || snapshot.stage === "registrada");
      const metadata =
        row.receipt_metadata && typeof row.receipt_metadata === "object"
          ? (row.receipt_metadata as Record<string, unknown>)
          : {};
      const amount =
        positiveAmount(metadata.amount_bs) ??
        positiveAmount(row.amount_raw) ??
        positiveAmount(row.amount);
      const readyToConciliate =
        !row.wispro_client_id &&
        !conciliado &&
        !legacyReported &&
        canConciliateSaePayment(snapshot) &&
        amount != null &&
        amount > 0 &&
        digits(row.transaction_code).length >= 6 &&
        digits(row.cedula).length >= 5 &&
        ISO_DATE.test(String(row.payment_date || "").slice(0, 10));
      return {
        id: String(row.id),
        clientName: row.client_name ? String(row.client_name) : null,
        reference: String(row.transaction_code || ""),
        amount,
        bank: normalizeReceptorBank(String(row.receptor_bank || row.bank || "")) || "",
        status: String(row.status || ""),
        conciliado,
        legacyReported,
        readyToConciliate,
      };
    });

    const preview = analyzeStatement({
      rows,
      bank,
      paymentFrom,
      paymentTo,
      accounts: catalog.accounts,
      payments,
      paymentsTruncated: truncated,
    });
    return NextResponse.json(preview);
  } catch (error) {
    return jsonError(error, "No se pudo analizar el estado de cuenta");
  }
};
