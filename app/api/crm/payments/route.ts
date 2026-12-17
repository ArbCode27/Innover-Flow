import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  CRM_PAYMENT_STATUSES,
  approveCrmPayment,
  approveCrmPaymentManual,
  getCrmPaymentById,
  isCrmPaymentReadyForApproval,
  listCrmPayments,
  markCrmPaymentApprovalError,
  recordCrmPayment,
  rejectCrmPayment,
  updateCrmPaymentFields,
} from "@/app/api/crm/_lib/crm-payments";
import {
  latestInvoiceCacheKeyForPayment,
  resolveLatestPendingInvoiceDatesForClients,
  withOrganizationWispro,
} from "@/app/api/crm/_lib/wispro-api";
import { CrmAuthError, getCrmAuthContext } from "@/app/api/crm/_lib/crm-auth-context";
import { OrganizationScopeError, resolveOrganizationScope } from "@/app/api/crm/_lib/organization-scope";
import {
  conciliateSaePayment,
  SaePaymentSyncError,
} from "@/app/api/crm/_lib/sae-payment-sync";
import { getCrmSettings } from "@/app/api/crm/_lib/crm-settings";
import {
  applyPaymentReviewOwnership,
  patchPaymentReceiptMetadata,
} from "@/app/api/crm/_lib/payment-review-ownership";
import { persistOutboundMessage } from "@/app/api/crm/_lib/channel-messages";
import { buildPaymentSuccessMessage } from "@/app/crm/_lib/payment-success-message";
import { readBillingConnections } from "@/app/api/crm/_lib/billing-connections";
import { registerWisproPayment } from "@/app/api/crm/_lib/wispro-payment-register";
import { isIntegrationConnected } from "@/app/api/crm/_lib/organization-integrations";
import { resolvePaymentBillingSystem } from "@/app/crm/_lib/billing-system";
import { readSaePaymentSnapshot } from "@/lib/sae-cuentas";
import type { PaymentPromiseResult } from "@/lib/payment-promise";

type PaymentWithLatestInvoice = Awaited<
  ReturnType<typeof listCrmPayments>
>["payments"][number] & {
  latest_invoice_date: string | null;
};

const readLatestInvoiceDateFromMetadata = (
  metadata: Record<string, unknown> | null | undefined,
): string | null => {
  if (!metadata || typeof metadata !== "object") return null;

  const direct = metadata.latest_invoice_date;
  if (typeof direct === "string" && /^\d{4}-\d{2}-\d{2}/.test(direct.trim())) {
    return direct.trim().slice(0, 10);
  }

  const match = metadata.wispro_invoice_match;
  if (!match || typeof match !== "object") return null;
  const matchRecord = match as Record<string, unknown>;

  if (
    typeof matchRecord.latest_invoice_date === "string" &&
    /^\d{4}-\d{2}-\d{2}/.test(matchRecord.latest_invoice_date.trim())
  ) {
    return matchRecord.latest_invoice_date.trim().slice(0, 10);
  }

  const invoices = Array.isArray(matchRecord.invoices)
    ? matchRecord.invoices
    : [];
  let best: string | null = null;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const item of invoices) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const raw = String(row.issued_at || row.issuedAt || "").trim();
    if (!raw) continue;
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms) || ms < bestMs) continue;
    bestMs = ms;
    best = raw.slice(0, 10);
  }
  return best;
};

const enrichPaymentsWithLatestInvoiceDate = async (
  payments: Awaited<ReturnType<typeof listCrmPayments>>["payments"],
): Promise<PaymentWithLatestInvoice[]> => {
  const needsLiveLookup = payments.filter((payment) => {
    if (readLatestInvoiceDateFromMetadata(payment.receipt_metadata)) {
      return false;
    }
    const openForReview =
      payment.status === "RECIBIDO" ||
      payment.status === "EN_PROCESO" ||
      payment.status === "ERROR";
    if (!openForReview) return false;
    return Boolean(latestInvoiceCacheKeyForPayment(payment));
  });

  const dateByKey =
    needsLiveLookup.length > 0
      ? await resolveLatestPendingInvoiceDatesForClients(
          needsLiveLookup.map((payment) => ({
            wisproClientId: payment.wispro_client_id,
            cedula: payment.cedula,
          })),
        )
      : new Map<string, string | null>();

  return payments.map((payment) => {
    const fromMeta = readLatestInvoiceDateFromMetadata(payment.receipt_metadata);
    if (fromMeta) {
      return { ...payment, latest_invoice_date: fromMeta };
    }

    const key = latestInvoiceCacheKeyForPayment(payment);
    return {
      ...payment,
      latest_invoice_date: key ? (dateByKey.get(key) ?? null) : null,
    };
  });
};

const getServerEnv = (key: string) => {
  const value = process.env[key];
  if (!value) throw new Error(`Missing environment variable: ${key}`);
  return value;
};

const getServiceClient = () =>
  createClient(
    getServerEnv("NEXT_PUBLIC_SUPABASE_URL"),
    getServerEnv("SUPABASE_SERVICE_ROLE_KEY"),
  );

const wasPaymentNotificationSent = (metadata: unknown) => {
  if (!metadata || typeof metadata !== "object") return false;
  const value = (metadata as Record<string, unknown>).payment_loaded_notified_at;
  return typeof value === "string" && value.trim().length > 0;
};

const notifyClientPaymentApproved = async (
  supabase: ReturnType<typeof getServiceClient>,
  input: {
    payment: NonNullable<Awaited<ReturnType<typeof getCrmPaymentById>>>;
    conversationId: number | null;
  },
) => {
  if (wasPaymentNotificationSent(input.payment.receipt_metadata)) {
    return { sent: false, skipped: "already_sent" as const };
  }

  if (!input.conversationId) {
    return { sent: false, skipped: "missing_conversation" as const };
  }

  const settings = await getCrmSettings(
    supabase,
    input.payment.organization_id,
  );
  const message = buildPaymentSuccessMessage({
    template: settings.payment_success_message,
    paymentDate: input.payment.payment_date,
  });

  const now = new Date().toISOString();
  const saved = await persistOutboundMessage(supabase, {
    organizationId: input.payment.organization_id,
    conversationId: input.conversationId,
    content: message,
    senderType: "bot",
    sentBy: "Bot IA",
    metadata: {
      crm_payment_id: input.payment.id,
      payment_loaded_notice: true,
    },
  });

  const nextMetadata = {
    payment_loaded_notified_at: now,
    payment_loaded_notified_message_id: saved.id,
  };

  // Merge — do not replace whole receipt_metadata (preserves assign/label audit).
  const { data: latest } = await supabase
    .from("crm_payments")
    .select("receipt_metadata")
    .eq("id", input.payment.id)
    .maybeSingle();

  const currentMeta =
    latest?.receipt_metadata && typeof latest.receipt_metadata === "object"
      ? (latest.receipt_metadata as Record<string, unknown>)
      : input.payment.receipt_metadata || {};

  await supabase
    .from("crm_payments")
    .update({
      receipt_metadata: {
        ...currentMeta,
        ...nextMetadata,
      },
    })
    .eq("id", input.payment.id);

  return { sent: true, skipped: null };
};

const emptyToUndefined = (value: unknown) =>
  value === "" || value === undefined ? undefined : value;

const isoDateSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida")
    .optional(),
);

const optionalText = z.preprocess(
  emptyToUndefined,
  z.string().trim().max(80).optional(),
);

const listQuerySchema = z.object({
  from: isoDateSchema,
  to: isoDateSchema,
  date_type: z.preprocess(
    emptyToUndefined,
    z.enum(["payment", "approval"]).optional(),
  ),
  status: z.preprocess(
    emptyToUndefined,
    z.enum(CRM_PAYMENT_STATUSES).optional(),
  ),
  bank: optionalText,
  q: optionalText,
  limit: z.coerce.number().int().min(1).max(2000).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  franchise: z.preprocess(emptyToUndefined, z.string().uuid().optional()),
});

const patchSchema = z.object({
  id: z.string().uuid(),
  action: z.enum(["approve", "approve_manual", "reject", "update"]),
  /** Required: advisor reviewing the payment (owns the client chat after review). */
  agent_id: z.coerce
    .number()
    .int()
    .positive("agent_id es requerido para aprobar o rechazar"),
  client_name: z.string().trim().max(160).nullable().optional(),
  cedula: z.string().trim().max(40).nullable().optional(),
  amount: z.union([z.number(), z.string().trim().max(40)]).nullable().optional(),
  bank: z.string().trim().max(80).nullable().optional(),
  transaction_code: z.string().trim().max(80).nullable().optional(),
  payment_date: isoDateSchema,
  comment: z.string().trim().max(500).nullable().optional(),
  status: z.enum(CRM_PAYMENT_STATUSES).optional(),
});

const createSchema = z.object({
  agent_id: z.coerce.number().int().positive(),
  client_name: z.string().trim().max(160).nullable().optional(),
  cedula: z.string().trim().max(40).nullable().optional(),
  amount: z.union([z.number(), z.string().trim().max(40)]).nullable().optional(),
  bank: z.string().trim().max(80).nullable().optional(),
  transaction_code: z.string().trim().max(80).nullable().optional(),
  payment_date: isoDateSchema,
  comment: z.string().trim().max(500).nullable().optional(),
});

export async function GET(req: NextRequest) {
  const startedAt = Date.now();
  let listFilters: z.infer<typeof listQuerySchema> | null = null;

  try {
    const parsed = listQuerySchema.safeParse(
      Object.fromEntries(req.nextUrl.searchParams.entries()),
    );

    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Filtros inválidos" },
        { status: 400 },
      );
    }

    listFilters = parsed.data;
    const context = await getCrmAuthContext(req);
    const supabase = getServiceClient();
    const scope = await resolveOrganizationScope(
      supabase,
      context.organizationId,
      parsed.data.franchise,
    );
    const result = await listCrmPayments(
      supabase,
      listFilters,
      scope.readOrganizationIds,
    );
    const payments = await withOrganizationWispro(
      context.organizationId,
      () => enrichPaymentsWithLatestInvoiceDate(result.payments),
    );
    const saeConnected = await isIntegrationConnected(
      supabase,
      context.organizationId,
      "sae",
    );
    const paymentsWithSae = payments.map((payment) => ({
      ...payment,
      sae: readSaePaymentSnapshot(payment.receipt_metadata),
    }));
    const durationMs = Date.now() - startedAt;

    console.log("[CRM_PAYMENTS] list_ok", {
      count: payments.length,
      total: result.total,
      limit: result.limit,
      offset: result.offset,
      from: listFilters.from ?? null,
      to: listFilters.to ?? null,
      status: listFilters.status ?? null,
      bank: listFilters.bank ?? null,
      q: listFilters.q ? "[redacted]" : null,
      hasQuery: Boolean(listFilters.q?.trim()),
      durationMs,
    });

    return NextResponse.json({
      ok: true,
      ...result,
      payments: paymentsWithSae,
      sae_connected: saeConnected,
    });
  } catch (error) {
    if (error instanceof CrmAuthError || error instanceof OrganizationScopeError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
    }
    if (error instanceof Error && error.message.startsWith("Missing environment")) {
      return NextResponse.json(
        { ok: false, error: "Supabase no está configurado en el servidor" },
        { status: 503 },
      );
    }

    console.error("[CRM_PAYMENTS] list_failed", {
      error: error instanceof Error ? error.message : String(error),
      from: listFilters?.from ?? null,
      to: listFilters?.to ?? null,
      status: listFilters?.status ?? null,
      bank: listFilters?.bank ?? null,
      hasQuery: Boolean(listFilters?.q?.trim()),
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "No se pudieron cargar los pagos",
      },
      { status: 500 },
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const parsed = patchSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }

    const context = await getCrmAuthContext(req);
    if (context.agentId !== parsed.data.agent_id) {
      return NextResponse.json(
        { ok: false, error: "No puedes procesar pagos en nombre de otro asesor" },
        { status: 403 },
      );
    }
    const supabase = getServiceClient();

    const { data: agent, error: agentError } = await supabase
      .from("agents")
      .select("id, name, status, role, department")
      .eq("id", parsed.data.agent_id)
      .eq("organization_id", context.organizationId)
      .maybeSingle();

    if (agentError || !agent) {
      return NextResponse.json(
        { ok: false, error: "El agente especificado no existe o no tiene permisos" },
        { status: 403 },
      );
    }

    if (agent.status === "inactive") {
      return NextResponse.json(
        { ok: false, error: "El agente está inactivo y no puede gestionar pagos" },
        { status: 403 },
      );
    }

    // Segregación de funciones: Asesores de soporte no pueden procesar pagos
    if (agent.role !== "admin" && agent.department === "soporte") {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Los asesores de Soporte Técnico no están autorizados para procesar pagos. La aprobación o rechazo financiero corresponde al departamento de Cobranzas y Administradores.",
        },
        { status: 403 },
      );
    }

    const currentPayment = await getCrmPaymentById(
      supabase,
      parsed.data.id,
      context.organizationId,
    );

    if (!currentPayment) {
      return NextResponse.json(
        { ok: false, error: "Pago no encontrado" },
        { status: 404 },
      );
    }

    const canReview =
      currentPayment.status === "RECIBIDO" ||
      currentPayment.status === "EN_PROCESO" ||
      currentPayment.status === "ERROR";
    if (parsed.data.action === "update") {
      const payment = await updateCrmPaymentFields(supabase, {
        id: currentPayment.id,
        organizationId: context.organizationId,
        clientName: parsed.data.client_name,
        cedula: parsed.data.cedula,
        amount: parsed.data.amount,
        bank: parsed.data.bank,
        transactionCode: parsed.data.transaction_code,
        paymentDate: parsed.data.payment_date,
        comment: parsed.data.comment,
        status: parsed.data.status,
      });

      return NextResponse.json({ ok: true, payment });
    }

    if (!canReview) {
      return NextResponse.json(
        { ok: false, error: "Este pago ya fue procesado" },
        { status: 409 },
      );
    }

    if (parsed.data.action === "approve_manual") {
      if (!(Number(currentPayment.amount) > 0)) {
        return NextResponse.json(
          { ok: false, error: "Se requiere un monto válido para aprobar" },
          { status: 400 },
        );
      }

      const payment = await approveCrmPaymentManual(supabase, currentPayment);
      const ownership = await applyPaymentReviewOwnership(supabase, {
        paymentId: currentPayment.id,
        conversationId: payment?.conversation_id ?? currentPayment.conversation_id,
        clientId: payment?.client_id ?? currentPayment.client_id,
        agentId: parsed.data.agent_id,
        action: "approve",
      });

      return NextResponse.json({
        ok: true,
        payment,
        approve_kind: "manual",
        conversation_id: ownership.conversationId,
        assigned: ownership.assigned,
        assigned_agent_id: ownership.agentId,
        assigned_agent_name: ownership.agentName,
        assign_skip_reason: ownership.skipReason,
      });
    }

    if (parsed.data.action === "reject") {
      const payment = await rejectCrmPayment(supabase, currentPayment.id);
      const ownership = await applyPaymentReviewOwnership(supabase, {
        paymentId: currentPayment.id,
        conversationId: payment?.conversation_id ?? currentPayment.conversation_id,
        clientId: payment?.client_id ?? currentPayment.client_id,
        agentId: parsed.data.agent_id,
        action: "reject",
      });

      return NextResponse.json({
        ok: true,
        payment,
        conversation_id: ownership.conversationId,
        assigned: ownership.assigned,
        assigned_agent_id: ownership.agentId,
        assigned_agent_name: ownership.agentName,
        assign_skip_reason: ownership.skipReason,
      });
    }

    if (currentPayment.status === "RECIBIDO") {
      return NextResponse.json(
        { ok: false, error: "El comprobante aún no tiene todos los datos para aprobarlo" },
        { status: 400 },
      );
    }

    if (!isCrmPaymentReadyForApproval(currentPayment)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Faltan cédula, monto, banco o referencia para aprobar",
        },
        { status: 400 },
      );
    }

    try {
      const { data: organization } = await supabase
        .from("organizations")
        .select("parent_organization_id")
        .eq("id", currentPayment.organization_id)
        .maybeSingle<{ parent_organization_id: string | null }>();
      const connections = await readBillingConnections(supabase, [
        context.organizationId,
        currentPayment.organization_id,
        organization?.parent_organization_id,
      ]);
      const system = resolvePaymentBillingSystem({
        wisproClientId: currentPayment.wispro_client_id,
        connections,
      });
      if (!system) {
        throw new Error("El sistema de facturación de este pago no está conectado");
      }

      let payment = currentPayment;
      let newlyConciliado: boolean | undefined;
      let promise: PaymentPromiseResult | null = null;
      if (system === "wispro") {
        const registered = await registerWisproPayment(
          supabase,
          currentPayment,
          connections.wisproOrganizationId || context.organizationId,
        );
        if (!registered) throw new Error("No se pudo aprobar el pago en Wispro");
        payment = registered;
      } else {
        // SAE: only /pagos/conciliados — never /pagos/reportes.
        // La promesa SmartOLT no corre en Wispro.
        const conciliation = await conciliateSaePayment(
          supabase,
          currentPayment,
        );
        const snapshot = readSaePaymentSnapshot(conciliation.payment.receipt_metadata);
        if (!snapshot.conciliadoAt) {
          throw new SaePaymentSyncError(
            snapshot.error || "SAE no concilió el pago",
            409,
            conciliation.payment,
          );
        }
        const approved = await approveCrmPaymentManual(supabase, conciliation.payment);
        if (!approved) throw new Error("No se pudo aprobar el pago");
        payment = approved;
        newlyConciliado = conciliation.newlyConciliado;
        promise = conciliation.promise;
      }

      const ownership = await applyPaymentReviewOwnership(supabase, {
        paymentId: currentPayment.id,
        conversationId:
          payment?.conversation_id ?? currentPayment.conversation_id,
        clientId: payment?.client_id ?? currentPayment.client_id,
        agentId: parsed.data.agent_id,
        action: "approve",
      });

      try {
        await notifyClientPaymentApproved(supabase, {
          payment: payment || currentPayment,
          conversationId:
            ownership.conversationId ?? currentPayment.conversation_id,
        });
      } catch (notificationError) {
        await patchPaymentReceiptMetadata(supabase, currentPayment.id, {
          payment_loaded_notification_error:
            notificationError instanceof Error
              ? notificationError.message
              : "No se pudo notificar al cliente",
          payment_loaded_notification_error_at: new Date().toISOString(),
        });
      }

      return NextResponse.json({
        ok: true,
        payment,
        newly_conciliado: newlyConciliado,
        promise,
        conversation_id: ownership.conversationId,
        assigned: ownership.assigned,
        assigned_agent_id: ownership.agentId,
        assigned_agent_name: ownership.agentName,
        assign_skip_reason: ownership.skipReason,
      });
    } catch (approvalError) {
      if (approvalError instanceof SaePaymentSyncError) {
        const failedPayment = approvalError.payment || currentPayment;
        return NextResponse.json(
          {
            ok: false,
            error: approvalError.message,
            code: approvalError.code,
            payment: {
              ...failedPayment,
              sae: readSaePaymentSnapshot(failedPayment.receipt_metadata),
            },
          },
          { status: approvalError.status },
        );
      }

      const message =
        approvalError instanceof Error
          ? approvalError.message
          : "No se pudo aprobar el pago";

      const payment = await markCrmPaymentApprovalError(supabase, {
        paymentId: currentPayment.id,
        message,
      });

      return NextResponse.json(
        {
          ok: false,
          error: message,
          payment: payment
            ? {
                ...payment,
                sae: readSaePaymentSnapshot(payment.receipt_metadata),
              }
            : undefined,
        },
        { status: 502 },
      );
    }

  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Missing environment")) {
      return NextResponse.json(
        { ok: false, error: "Supabase no está configurado en el servidor" },
        { status: 503 },
      );
    }

    console.error("[CRM_PAYMENTS_API] update_failed", error);
    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "No se pudo actualizar el pago",
      },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }

    const context = await getCrmAuthContext(req);
    if (context.agentId !== parsed.data.agent_id) {
      return NextResponse.json(
        { ok: false, error: "No puedes procesar pagos en nombre de otro asesor" },
        { status: 403 },
      );
    }

    const supabase = getServiceClient();
    const { data: agent, error: agentError } = await supabase
      .from("agents")
      .select("id, status, role, department")
      .eq("id", parsed.data.agent_id)
      .eq("organization_id", context.organizationId)
      .maybeSingle();

    if (agentError || !agent) {
      return NextResponse.json(
        { ok: false, error: "El agente especificado no existe o no tiene permisos" },
        { status: 403 },
      );
    }

    if (agent.status === "inactive") {
      return NextResponse.json(
        { ok: false, error: "El agente está inactivo y no puede gestionar pagos" },
        { status: 403 },
      );
    }

    if (agent.role !== "admin" && agent.department === "soporte") {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Los asesores de Soporte Técnico no están autorizados para procesar pagos. La aprobación o rechazo financiero corresponde al departamento de Cobranzas y Administradores.",
        },
        { status: 403 },
      );
    }

    const created = await recordCrmPayment(supabase, {
      organizationId: context.organizationId,
      submittedByAgentId: parsed.data.agent_id,
      source: "manual",
      clientName: parsed.data.client_name,
      cedula: parsed.data.cedula,
      amount: parsed.data.amount,
      bank: parsed.data.bank,
      transactionCode: parsed.data.transaction_code,
      paymentDate: parsed.data.payment_date,
      comment: parsed.data.comment,
    });

    if (!created.ok || !created.payment) {
      return NextResponse.json(
        {
          ok: false,
          error: created.duplicate
            ? "Ya existe un comprobante con esa referencia"
            : "No se pudo registrar el pago",
        },
        { status: created.duplicate ? 409 : 500 },
      );
    }

    return NextResponse.json({ ok: true, payment: created.payment });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Missing environment")) {
      return NextResponse.json(
        { ok: false, error: "Supabase no está configurado en el servidor" },
        { status: 503 },
      );
    }

    console.error("[CRM_PAYMENTS_API] create_failed", error);
    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error ? error.message : "No se pudo registrar el pago",
      },
      { status: 500 },
    );
  }
}
