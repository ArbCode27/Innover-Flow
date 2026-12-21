import type { SupabaseClient } from "@supabase/supabase-js";
import type { CrmPayment } from "@/app/api/crm/_lib/crm-payments";
import {
  getOrganizationSaeConfig,
  getSaeAbonadoFacturas,
  getSaeAbonadoSaldo,
} from "@/app/api/crm/_lib/sae-api";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { readBillingConnections } from "@/app/api/crm/_lib/billing-connections";
import { readSaePaymentSnapshot } from "@/lib/sae-cuentas";
import { getSmartOltConfig } from "@/lib/smartolt";
import { postSmartOltOnuAction } from "@/lib/smartolt-bulk";
import {
  BUSY_ONU_TASK_STATUSES,
  BULK_STATUS_MIN_INTERVAL_MS,
  OPEN_PROMISE_STATUSES,
  SWEEP_PENDING_ENABLE_LIMIT,
  canDisablePaymentPromise,
  caracasMonthBounds,
  evaluatePromiseCoverage,
  shouldStartPromiseOnRegister,
  isOnuAdministrativelyActive,
  isPromiseReason,
  mapSmartOltFailureReason,
  parseOnuExternalId,
  pickMonthlyAmount,
  promiseStatusAfterEnable,
  promiseWindow,
  settlePromiseAfterSmartOltError,
  summarizeBulkTask,
  type PaymentPromiseResult,
  type PaymentPromiseRow,
  type PromiseReason,
  type PromiseStatus,
} from "@/lib/payment-promise";

type PromiseRow = {
  id: string;
  organization_id: string;
  payment_id: string | null;
  client_id: number;
  status: PromiseStatus;
  monthly_amount: number | null;
  paid_amount: number | null;
  onu_external_ids: string[] | null;
  starts_at: string;
  expires_at: string;
  skip_reason: string | null;
  enable_task_id: string | null;
  disable_task_id: string | null;
};

type TaskItemRow = {
  onu_external_id: string;
  status: string;
};

export class PaymentPromiseError extends Error {
  readonly status: number;
  readonly reason?: string;

  constructor(message: string, status = 400, reason?: string) {
    super(message);
    this.name = "PaymentPromiseError";
    this.status = status;
    this.reason = reason;
  }
}

const skipped = (
  reason: PromiseReason,
  extra?: Partial<PaymentPromiseResult>,
): PaymentPromiseResult => ({
  outcome: "skipped",
  reason,
  expiresAt: extra?.expiresAt ?? null,
  promiseId: extra?.promiseId ?? null,
});

const failed = (
  reason: PromiseReason,
  extra?: Partial<PaymentPromiseResult>,
): PaymentPromiseResult => ({
  outcome: "failed",
  reason,
  expiresAt: extra?.expiresAt ?? null,
  promiseId: extra?.promiseId ?? null,
});

const resultFromRow = (row: PromiseRow): PaymentPromiseResult => {
  const reason = isPromiseReason(row.skip_reason) ? row.skip_reason : null;
  const outcome =
    row.status === "failed"
      ? "failed"
      : OPEN_PROMISE_STATUSES.includes(row.status)
        ? "granted"
        : "skipped";
  return {
    outcome,
    reason,
    expiresAt: row.expires_at,
    promiseId: row.id,
  };
};

const isUniqueViolation = (error: { code?: string; message?: string } | null) =>
  error?.code === "23505";

const loadSaeConfig = async (organizationId: string) => {
  try {
    return await getOrganizationSaeConfig(organizationId);
  } catch (error) {
    const { data } = await getSupabaseAdmin()
      .from("organizations")
      .select("parent_organization_id")
      .eq("id", organizationId)
      .maybeSingle<{ parent_organization_id: string | null }>();
    const parentId = data?.parent_organization_id?.trim() || "";
    if (parentId && parentId !== organizationId) {
      return getOrganizationSaeConfig(parentId);
    }
    throw error;
  }
};

const loadPromiseByPayment = async (
  supabase: SupabaseClient,
  paymentId: string,
) => {
  const { data, error } = await supabase
    .from("payment_promises")
    .select("*")
    .eq("payment_id", paymentId)
    .maybeSingle<PromiseRow>();
  if (error) throw new Error(error.message);
  return data;
};

const loadPromiseById = async (
  supabase: SupabaseClient,
  promiseId: string,
  organizationIds: string[],
) => {
  const { data, error } = await supabase
    .from("payment_promises")
    .select("*")
    .eq("id", promiseId)
    .in("organization_id", organizationIds)
    .maybeSingle<PromiseRow>();
  if (error) throw new Error(error.message);
  return data;
};

const findBusyOnuIds = async (
  supabase: SupabaseClient,
  organizationId: string,
  onuIds: string[],
) => {
  if (!onuIds.length) return new Set<string>();
  const { data, error } = await supabase
    .from("smartolt_onu_task_items")
    .select("onu_external_id")
    .eq("organization_id", organizationId)
    .in("onu_external_id", onuIds)
    .in("status", [...BUSY_ONU_TASK_STATUSES]);
  if (error) throw new Error(error.message);
  return new Set(
    (data || []).map((row) => String(row.onu_external_id || "")).filter(Boolean),
  );
};

const clientOnuIds = async (
  supabase: SupabaseClient,
  organizationId: string,
  clientId: number,
) => {
  const { data, error } = await supabase
    .from("client_onus")
    .select("onu_external_id")
    .eq("organization_id", organizationId)
    .eq("client_id", clientId);
  if (error) throw new Error(error.message);
  const ids: string[] = [];
  for (const row of data || []) {
    const id = parseOnuExternalId(String(row.onu_external_id || ""));
    if (id) ids.push(id);
  }
  return ids;
};

const resolveClientAbonadoId = async (
  supabase: SupabaseClient,
  payment: CrmPayment,
) => {
  const snapshot = readSaePaymentSnapshot(payment.receipt_metadata);
  if (snapshot.abonadoId) return snapshot.abonadoId;
  if (!payment.client_id) return null;
  const { data, error } = await supabase
    .from("clients")
    .select("sae_abonado_id")
    .eq("id", payment.client_id)
    .maybeSingle<{ sae_abonado_id: string | null }>();
  if (error) throw new Error(error.message);
  return String(data?.sae_abonado_id || "").trim() || null;
};

const resolveMonthlyAmount = async (
  supabase: SupabaseClient,
  payment: CrmPayment,
) => {
  const abonadoId = await resolveClientAbonadoId(supabase, payment);
  if (!abonadoId) return null;
  try {
    const config = await loadSaeConfig(payment.organization_id);
    const saldo = await getSaeAbonadoSaldo(config, abonadoId);
    const bounds = caracasMonthBounds();
    let invoices: Array<{
      monto?: number;
      estado?: string | null;
      fecha?: string | null;
      periodo?: string | null;
    }> = [];
    if (!saldo.data?.suscripcion) {
      const facturas = await getSaeAbonadoFacturas(config, abonadoId, {
        desde: bounds.start,
        hasta: bounds.end,
        limit: 50,
      });
      invoices = (facturas.data || []).map((invoice) => ({
        monto: invoice.monto,
        estado: invoice.estadoDocumento,
        fecha: invoice.fechaDocumento,
        periodo: invoice.periodo,
      }));
    }
    return pickMonthlyAmount({
      suscripcion: saldo.data?.suscripcion,
      invoices,
    });
  } catch (error) {
    console.warn("[PAYMENT_PROMISE] monthly_lookup_failed", {
      paymentId: payment.id,
      error: error instanceof Error ? error.message : "sin saldo",
    });
    return null;
  }
};

const readCoverageInput = (payment: CrmPayment) => {
  const meta = payment.receipt_metadata || {};
  return {
    amountUsd: meta.amount_usd,
    amountBs: meta.amount_bs,
    rate: meta.cambio ?? meta.bcv_rate,
    paymentAmount: payment.amount,
  };
};

const insertPromiseRow = async (
  supabase: SupabaseClient,
  row: Record<string, unknown>,
) => {
  const { data, error } = await supabase
    .from("payment_promises")
    .insert(row)
    .select("*")
    .maybeSingle<PromiseRow>();
  if (error) {
    if (isUniqueViolation(error)) return { row: null, conflict: true };
    throw new Error(error.message);
  }
  return { row: data, conflict: false };
};

const markPromise = async (
  supabase: SupabaseClient,
  promiseId: string,
  patch: Record<string, unknown>,
) => {
  const { error } = await supabase
    .from("payment_promises")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", promiseId);
  if (error) throw new Error(error.message);
};

type EnqueueResult = {
  accepted: boolean;
  reason: PromiseReason | null;
  taskId: string | null;
};

const enqueueOnuAction = async (
  supabase: SupabaseClient,
  input: {
    organizationId: string;
    onuIds: string[];
    action: "enable" | "disable";
    origin: "manual" | "billing";
  },
): Promise<EnqueueResult> => {
  const credentials = await getSmartOltConfig({
    organizationId: input.organizationId,
  });
  if (!credentials) {
    return { accepted: false, reason: "smartolt_no_conectado", taskId: null };
  }

  const busy = await findBusyOnuIds(supabase, input.organizationId, input.onuIds);
  const freeIds = input.onuIds.filter((id) => !busy.has(id));
  if (!freeIds.length) {
    return { accepted: false, reason: "onu_busy", taskId: null };
  }

  const { data: task, error: taskError } = await supabase
    .from("smartolt_onu_tasks")
    .insert({
      organization_id: input.organizationId,
      action: input.action,
      mode: "async",
      origin: input.origin,
      status: "pending",
      onu_count: freeIds.length,
      succeeded_count: 0,
      failed_count: 0,
    })
    .select("id")
    .single<{ id: string }>();
  if (taskError || !task) {
    throw new Error(taskError?.message || "No se pudo crear la tarea de SmartOLT");
  }

  const { error: itemsError } = await supabase.from("smartolt_onu_task_items").insert(
    freeIds.map((onuId) => ({
      task_id: task.id,
      organization_id: input.organizationId,
      onu_external_id: onuId,
      status: "pending",
    })),
  );
  if (itemsError) throw new Error(itemsError.message);

  const path =
    input.action === "enable" ? "/api/onu/bulk_enable" : "/api/onu/bulk_disable";
  let call;
  try {
    call = await postSmartOltOnuAction(credentials, path, freeIds);
  } catch (error) {
    call = {
      ok: false,
      httpStatus: 0,
      error: error instanceof Error ? error.message : "SmartOLT no respondió",
      errorCode: null,
      items: [],
    };
  }

  const now = new Date().toISOString();
  if (!call.ok) {
    const reason = mapSmartOltFailureReason({
      httpStatus: call.httpStatus,
      error: call.error,
      errorCode: call.errorCode,
    });
    await supabase
      .from("smartolt_onu_tasks")
      .update({
        status: "failed",
        error: call.error,
        failed_count: freeIds.length,
        updated_at: now,
      })
      .eq("id", task.id);
    await supabase
      .from("smartolt_onu_task_items")
      .update({ status: "failed", reason, updated_at: now })
      .eq("task_id", task.id);
    return { accepted: false, reason, taskId: task.id };
  }

  await supabase
    .from("smartolt_onu_tasks")
    .update({ status: "queued", updated_at: now })
    .eq("id", task.id);

  for (const item of call.items) {
    await supabase
      .from("smartolt_onu_task_items")
      .update({
        status: item.status || "queued",
        response: item.raw ?? null,
        updated_at: now,
      })
      .eq("task_id", task.id)
      .eq("onu_external_id", item.id);
  }

  return { accepted: true, reason: null, taskId: task.id };
};

const refreshEnableTask = async (supabase: SupabaseClient, row: PromiseRow) => {
  if (!row.enable_task_id || row.status !== "pending_enable") return;
  const { data: task, error: taskError } = await supabase
    .from("smartolt_onu_tasks")
    .select("id, last_checked_at")
    .eq("id", row.enable_task_id)
    .maybeSingle<{ id: string; last_checked_at: string | null }>();
  if (taskError || !task) return;

  if (task.last_checked_at) {
    const elapsed = Date.now() - new Date(task.last_checked_at).getTime();
    if (elapsed < BULK_STATUS_MIN_INTERVAL_MS) return;
  }

  const { data: items, error: itemsError } = await supabase
    .from("smartolt_onu_task_items")
    .select("onu_external_id, status")
    .eq("task_id", task.id);
  if (itemsError) return;
  const currentItems = (items || []) as TaskItemRow[];
  const ids = currentItems
    .map((item) => parseOnuExternalId(item.onu_external_id))
    .filter((id): id is string => Boolean(id));
  if (!ids.length) return;

  const credentials = await getSmartOltConfig({
    organizationId: row.organization_id,
  });
  const now = new Date().toISOString();
  if (!credentials) {
    await supabase
      .from("smartolt_onu_tasks")
      .update({ last_checked_at: now, updated_at: now })
      .eq("id", task.id);
    return;
  }

  let call;
  try {
    call = await postSmartOltOnuAction(
      credentials,
      "/api/onu/check_bulk_task_status",
      ids,
    );
  } catch (error) {
    console.warn("[PAYMENT_PROMISE] status_check_failed", {
      promiseId: row.id,
      error: error instanceof Error ? error.message : "sin estado",
    });
    return;
  }

  await supabase
    .from("smartolt_onu_tasks")
    .update({ last_checked_at: now, updated_at: now })
    .eq("id", task.id);

  if (!call.ok) return;

  const byId = new Map(call.items.map((item) => [item.id, item]));
  for (const item of currentItems) {
    const next = byId.get(item.onu_external_id);
    if (!next) continue;
    await supabase
      .from("smartolt_onu_task_items")
      .update({
        status: next.status,
        response: next.raw ?? null,
        updated_at: now,
      })
      .eq("task_id", task.id)
      .eq("onu_external_id", item.onu_external_id);
  }

  const summary = summarizeBulkTask(
    currentItems.map((item) => ({
      status: byId.get(item.onu_external_id)?.status || item.status,
    })),
  );
  const nextStatus = promiseStatusAfterEnable(summary);
  await supabase
    .from("smartolt_onu_tasks")
    .update({
      status: summary.outcome === "pending" ? "queued" : summary.outcome,
      succeeded_count: summary.succeededCount,
      failed_count: summary.failedCount,
      updated_at: now,
    })
    .eq("id", task.id);

  if (!nextStatus) return;
  await markPromise(supabase, row.id, {
    status: nextStatus,
    skip_reason: nextStatus === "failed" ? "onu_enable_failed" : null,
  });
};

const WATCHED_PROMISE_STATUSES: PromiseStatus[] = [
  ...OPEN_PROMISE_STATUSES,
  "expired",
];

/** Marca como vencidas las promesas cuya ventana de 48 horas ya pasó. No corta la ONU. */
export const markExpiredPaymentPromises = async (
  supabase: SupabaseClient,
  organizationIds: string[],
) => {
  const ids = [...new Set(organizationIds.map((id) => id.trim()).filter(Boolean))];
  if (!ids.length) return 0;

  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("payment_promises")
    .update({
      status: "expired",
      updated_at: now,
    })
    .in("organization_id", ids)
    .in("status", OPEN_PROMISE_STATUSES)
    .lte("expires_at", now)
    .select("id");
  if (error) throw new Error(error.message);
  return data?.length ?? 0;
};

export const countExpiredPaymentPromises = async (
  supabase: SupabaseClient,
  organizationIds: string[],
) => {
  const ids = [...new Set(organizationIds.map((id) => id.trim()).filter(Boolean))];
  if (!ids.length) return 0;
  await markExpiredPaymentPromises(supabase, ids);
  const { count, error } = await supabase
    .from("payment_promises")
    .select("id", { count: "exact", head: true })
    .in("organization_id", ids)
    .eq("status", "expired");
  if (error) throw new Error(error.message);
  return count ?? 0;
};

export const sweepPaymentPromises = async (
  supabase: SupabaseClient,
  organizationIds: string[],
) => {
  const ids = [...new Set(organizationIds.map((id) => id.trim()).filter(Boolean))];
  if (!ids.length) return { pending: 0, expired: 0 };

  const { data: pending, error: pendingError } = await supabase
    .from("payment_promises")
    .select("*")
    .in("organization_id", ids)
    .eq("status", "pending_enable")
    .order("starts_at", { ascending: true })
    .limit(SWEEP_PENDING_ENABLE_LIMIT);
  if (pendingError) throw new Error(pendingError.message);

  for (const row of (pending || []) as PromiseRow[]) {
    await refreshEnableTask(supabase, row);
  }

  const expired = await markExpiredPaymentPromises(supabase, ids);
  return {
    pending: pending?.length ?? 0,
    expired,
  };
};

const relationRecord = (value: unknown) => {
  const row = Array.isArray(value) ? value[0] : value;
  return row && typeof row === "object" ? (row as Record<string, unknown>) : null;
};

export const listPaymentPromiseRows = async (
  supabase: SupabaseClient,
  organizationIds: string[],
): Promise<PaymentPromiseRow[]> => {
  try {
    await sweepPaymentPromises(supabase, organizationIds);
  } catch (error) {
    console.error("[PAYMENT_PROMISE] sweep_failed", error);
  }

  const ids = [...new Set(organizationIds.map((id) => id.trim()).filter(Boolean))];
  if (!ids.length) return [];

  const { data, error } = await supabase
    .from("payment_promises")
    .select(
      "id, client_id, payment_id, status, monthly_amount, paid_amount, onu_external_ids, expires_at, skip_reason, clients!payment_promises_client_id_fkey(name, cedula), crm_payments!payment_promises_payment_id_fkey(transaction_code, client_name, cedula)",
    )
    .in("organization_id", ids)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);

  return (data || []).map((row) => {
    const record = row as Record<string, unknown>;
    const client = relationRecord(record.clients);
    const payment = relationRecord(record.crm_payments);
    const onuExternalIds = Array.isArray(record.onu_external_ids)
      ? record.onu_external_ids.map((id) => String(id))
      : [];
    return {
      id: String(record.id),
      clientId: record.client_id == null ? null : Number(record.client_id),
      clientName: String(
        client?.name || payment?.client_name || "Cliente",
      ),
      cedula: String(client?.cedula || payment?.cedula || "") || null,
      onuExternalIds,
      monthlyAmount:
        record.monthly_amount == null ? null : Number(record.monthly_amount),
      paidAmount: record.paid_amount == null ? null : Number(record.paid_amount),
      reference: payment?.transaction_code
        ? String(payment.transaction_code)
        : record.payment_id
          ? null
          : "Manual",
      expiresAt: String(record.expires_at),
      status: String(record.status) as PromiseStatus,
      reason: record.skip_reason ? String(record.skip_reason) : null,
    };
  });
};

const attachPaymentClient = async (
  supabase: SupabaseClient,
  payment: CrmPayment,
): Promise<CrmPayment> => {
  if (payment.client_id) return payment;
  const cedula = String(payment.cedula || "").replace(/\D/g, "");
  if (!cedula) return payment;

  const { data, error } = await supabase
    .from("clients")
    .select("id")
    .eq("organization_id", payment.organization_id)
    .eq("cedula", cedula)
    .maybeSingle<{ id: number }>();
  if (error) throw new Error(error.message);
  if (!data?.id) return payment;

  const { data: updated, error: updateError } = await supabase
    .from("crm_payments")
    .update({ client_id: data.id })
    .eq("id", payment.id)
    .select("*")
    .maybeSingle<CrmPayment>();
  if (updateError) throw new Error(updateError.message);
  return updated || { ...payment, client_id: data.id };
};

/**
 * Otorga la promesa cuando el pago queda registrado en el CRM.
 * Si SmartOLT falla, el pago sigue registrado y la promesa queda failed.
 * Este módulo no llama a Wispro.
 */
export const grantPaymentPromise = async (
  supabase: SupabaseClient,
  payment: CrmPayment,
): Promise<PaymentPromiseResult> => {
  let promiseId: string | null = null;
  let expiresAt: string | null = null;

  try {
    const existing = await loadPromiseByPayment(supabase, payment.id);
    if (existing) return resultFromRow(existing);

    if (!payment.client_id) return skipped("sin_cliente");

    const { data: openRows, error: openError } = await supabase
      .from("payment_promises")
      .select("id")
      .eq("organization_id", payment.organization_id)
      .eq("client_id", payment.client_id)
      .in("status", WATCHED_PROMISE_STATUSES)
      .limit(1);
    if (openError) throw new Error(openError.message);
    if (openRows?.length) return skipped("promesa_activa");

    const monthlyAmount = await resolveMonthlyAmount(supabase, payment);
    const coverage = evaluatePromiseCoverage({
      ...readCoverageInput(payment),
      monthlyAmount,
    });
    if (coverage.outcome !== "covered" || coverage.reason) {
      return skipped(coverage.reason || "sin_mensualidad");
    }

    const onuIds = await clientOnuIds(
      supabase,
      payment.organization_id,
      payment.client_id,
    );
    const window = promiseWindow(new Date());
    expiresAt = window.expiresAt;

    const baseRow = {
      organization_id: payment.organization_id,
      payment_id: payment.id,
      client_id: payment.client_id,
      monthly_amount: coverage.monthlyAmount,
      paid_amount: coverage.comparableAmount,
      onu_external_ids: onuIds,
      starts_at: window.startsAt,
      expires_at: window.expiresAt,
    };

    if (!onuIds.length) {
      const inserted = await insertPromiseRow(supabase, {
        ...baseRow,
        status: "failed",
        skip_reason: "sin_onu",
      });
      if (inserted.conflict) {
        const raced = await loadPromiseByPayment(supabase, payment.id);
        if (raced) return resultFromRow(raced);
        return skipped("promesa_activa");
      }
      return failed("sin_onu", {
        expiresAt: window.expiresAt,
        promiseId: inserted.row?.id ?? null,
      });
    }

    const inserted = await insertPromiseRow(supabase, {
      ...baseRow,
      status: "pending_enable",
      skip_reason: null,
    });
    if (inserted.conflict) {
      const raced = await loadPromiseByPayment(supabase, payment.id);
      if (raced) return resultFromRow(raced);
      return skipped("promesa_activa");
    }
    if (!inserted.row) {
      return failed("onu_enable_failed", { expiresAt });
    }
    promiseId = inserted.row.id;

    const queued = await enqueueOnuAction(supabase, {
      organizationId: payment.organization_id,
      onuIds,
      action: "enable",
      origin: "billing",
    });
    if (!queued.accepted) {
      await markPromise(supabase, promiseId, {
        status: "failed",
        skip_reason: queued.reason || "onu_enable_failed",
        enable_task_id: queued.taskId,
      });
      return failed(queued.reason || "onu_enable_failed", {
        expiresAt,
        promiseId,
      });
    }

    await markPromise(supabase, promiseId, { enable_task_id: queued.taskId });
    return {
      outcome: "granted",
      reason: null,
      expiresAt,
      promiseId,
    };
  } catch (error) {
    console.error("[PAYMENT_PROMISE] grant_failed", {
      paymentId: payment.id,
      error: error instanceof Error ? error.message : "error",
    });
    if (promiseId) {
      await markPromise(supabase, promiseId, {
        status: "failed",
        skip_reason: "onu_enable_failed",
      }).catch(() => undefined);
    }
    const settled = settlePromiseAfterSmartOltError({
      error: error instanceof Error ? error.message : "SmartOLT falló",
    });
    return {
      ...settled.promise,
      expiresAt,
      promiseId,
    };
  }
};

/** Crea la promesa si el pago SAE ya quedó completo en la tabla del CRM. */
export const maybeGrantPromiseOnRegisteredPayment = async (
  supabase: SupabaseClient,
  payment: CrmPayment | null | undefined,
): Promise<PaymentPromiseResult | null> => {
  if (!payment) return null;
  try {
    if (!shouldStartPromiseOnRegister(payment)) return null;
    const connections = await readBillingConnections(supabase, [
      payment.organization_id,
    ]);
    if (!connections.sae) return null;
    const withClient = await attachPaymentClient(supabase, payment);
    return await grantPaymentPromise(supabase, withClient);
  } catch (error) {
    console.error("[PAYMENT_PROMISE] register_grant_failed", {
      paymentId: payment.id,
      error: error instanceof Error ? error.message : "error",
    });
    return null;
  }
};

const loadPromiseForPaymentSettlement = async (
  supabase: SupabaseClient,
  payment: CrmPayment,
) => {
  const byPayment = await loadPromiseByPayment(supabase, payment.id);
  if (byPayment) return byPayment;
  if (!payment.client_id) return null;
  const { data, error } = await supabase
    .from("payment_promises")
    .select("*")
    .eq("organization_id", payment.organization_id)
    .eq("client_id", payment.client_id)
    .in("status", [...WATCHED_PROMISE_STATUSES, "failed"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<PromiseRow>();
  if (error) throw new Error(error.message);
  return data;
};

const deletePromiseRow = async (
  supabase: SupabaseClient,
  row: PromiseRow,
) => {
  const { error } = await supabase
    .from("payment_promises")
    .delete()
    .eq("id", row.id)
    .eq("organization_id", row.organization_id);
  if (error) throw new Error(error.message);
};

/**
 * Al conciliar o aprobar: deja la ONU habilitada y elimina la promesa.
 * Un fallo de SmartOLT no deshace la conciliación.
 */
export const settlePromiseAfterPaymentConfirmation = async (
  supabase: SupabaseClient,
  payment: CrmPayment | null | undefined,
) => {
  if (!payment) return;
  try {
    const promise = await loadPromiseForPaymentSettlement(supabase, payment);
    if (!promise) return;

    const onuIds = (promise.onu_external_ids || [])
      .map((id) => parseOnuExternalId(String(id)))
      .filter((id): id is string => Boolean(id));
    if (onuIds.length) {
      await enqueueOnuAction(supabase, {
        organizationId: promise.organization_id,
        onuIds,
        action: "enable",
        origin: "billing",
      });
    }

    await deletePromiseRow(supabase, promise);
  } catch (error) {
    console.error("[PAYMENT_PROMISE] settle_failed", {
      paymentId: payment.id,
      error: error instanceof Error ? error.message : "error",
    });
  }
};

/** Al rechazar el pago se elimina la promesa y la ONU conserva su estado. */
export const discardPromiseAfterPaymentReject = async (
  supabase: SupabaseClient,
  payment: CrmPayment | null | undefined,
) => {
  if (!payment) return;
  try {
    const promise = await loadPromiseByPayment(supabase, payment.id);
    if (!promise) return;
    await deletePromiseRow(supabase, promise);
  } catch (error) {
    console.error("[PAYMENT_PROMISE] reject_discard_failed", {
      paymentId: payment.id,
      error: error instanceof Error ? error.message : "error",
    });
  }
};

export const retryPaymentPromise = async (
  supabase: SupabaseClient,
  organizationIds: string[],
  promiseId: string,
): Promise<PaymentPromiseResult> => {
  const row = await loadPromiseById(supabase, promiseId, organizationIds);
  if (!row) throw new PaymentPromiseError("No se encontró la promesa", 404);
  if (row.status !== "failed") {
    throw new PaymentPromiseError(
      "Solo se reintentan las promesas fallidas",
      409,
    );
  }

  const onuIds = await clientOnuIds(supabase, row.organization_id, row.client_id);
  if (!onuIds.length) {
    await markPromise(supabase, row.id, {
      status: "failed",
      skip_reason: "sin_onu",
      onu_external_ids: [],
    });
    return failed("sin_onu", { expiresAt: row.expires_at, promiseId: row.id });
  }

  const { data: openRows, error: openError } = await supabase
    .from("payment_promises")
    .select("id")
    .eq("organization_id", row.organization_id)
    .eq("client_id", row.client_id)
    .in("status", WATCHED_PROMISE_STATUSES)
    .neq("id", row.id)
    .limit(1);
  if (openError) throw new Error(openError.message);
  if (openRows?.length) {
    return skipped("promesa_activa", {
      expiresAt: row.expires_at,
      promiseId: row.id,
    });
  }

  try {
    await markPromise(supabase, row.id, {
      status: "pending_enable",
      skip_reason: null,
      onu_external_ids: onuIds,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("one_open") || message.includes("23505")) {
      return skipped("promesa_activa", {
        expiresAt: row.expires_at,
        promiseId: row.id,
      });
    }
    throw error;
  }

  const queued = await enqueueOnuAction(supabase, {
    organizationId: row.organization_id,
    onuIds,
    action: "enable",
    origin: "billing",
  });
  if (!queued.accepted) {
    await markPromise(supabase, row.id, {
      status: "failed",
      skip_reason: queued.reason || "onu_enable_failed",
      onu_external_ids: onuIds,
      enable_task_id: queued.taskId || row.enable_task_id,
    });
    return failed(queued.reason || "onu_enable_failed", {
      expiresAt: row.expires_at,
      promiseId: row.id,
    });
  }

  await markPromise(supabase, row.id, {
    enable_task_id: queued.taskId,
  });
  return {
    outcome: "granted",
    reason: null,
    expiresAt: row.expires_at,
    promiseId: row.id,
  };
};

const onuIdsFromRow = (row: PromiseRow) => {
  const ids: string[] = [];
  for (const raw of row.onu_external_ids || []) {
    const id = parseOnuExternalId(String(raw || ""));
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
};

const cutFailureMessage = (reason: PromiseReason | null) => {
  if (reason === "smartolt_no_conectado") return "SmartOLT no está conectado";
  if (reason === "onu_busy") return "La ONU está ocupada";
  if (reason === "forbidden") {
    return "SmartOLT rechazó la clave o la suscripción de la OLT";
  }
  return "No se pudo cortar el servicio";
};

/**
 * Encola el corte manual. Si no hay ONU, no llama a SmartOLT.
 * Un fallo deja la promesa como estaba.
 */
const queueManualDisable = async (supabase: SupabaseClient, row: PromiseRow) => {
  const onuIds = onuIdsFromRow(row);
  if (!onuIds.length) return { taskId: null, missingOnu: true };

  const busy = await findBusyOnuIds(supabase, row.organization_id, onuIds);
  if (onuIds.some((id) => busy.has(id))) {
    throw new PaymentPromiseError("La ONU está ocupada", 409, "onu_busy");
  }

  let queued: EnqueueResult;
  try {
    queued = await enqueueOnuAction(supabase, {
      organizationId: row.organization_id,
      onuIds,
      action: "disable",
      origin: "manual",
    });
  } catch (error) {
    console.error("[PAYMENT_PROMISE] disable_enqueue_failed", {
      promiseId: row.id,
      error: error instanceof Error ? error.message : "error",
    });
    throw new PaymentPromiseError("No se pudo cortar el servicio", 502);
  }

  if (!queued.accepted) {
    throw new PaymentPromiseError(
      cutFailureMessage(queued.reason),
      409,
      queued.reason || undefined,
    );
  }

  return { taskId: queued.taskId, missingOnu: false };
};

export const disablePaymentPromise = async (
  supabase: SupabaseClient,
  organizationIds: string[],
  promiseId: string,
) => {
  const row = await loadPromiseById(supabase, promiseId, organizationIds);
  if (!row) throw new PaymentPromiseError("No se encontró la promesa", 404);
  if (!canDisablePaymentPromise(row.status)) {
    throw new PaymentPromiseError("El servicio no está habilitado", 409);
  }

  const queued = await queueManualDisable(supabase, row);
  await markPromise(supabase, row.id, queued.missingOnu
    ? { status: "cancelled", skip_reason: "sin_onu" }
    : {
        status: "cancelled",
        skip_reason: null,
        disable_task_id: queued.taskId,
      });
};

/** Borra el registro y deja la ONU en el estado administrativo que tenía. */
export const deletePaymentPromise = async (
  supabase: SupabaseClient,
  organizationIds: string[],
  promiseId: string,
) => {
  const row = await loadPromiseById(supabase, promiseId, organizationIds);
  if (!row) throw new PaymentPromiseError("No se encontró la promesa", 404);

  const { error } = await supabase
    .from("payment_promises")
    .delete()
    .eq("id", row.id)
    .eq("organization_id", row.organization_id);
  if (error) {
    throw new PaymentPromiseError("No se pudo eliminar la promesa", 500);
  }
};

type ClientScopeRow = {
  id: number;
  organization_id: string;
  sae_abonado_id?: string | null;
  cedula?: string | null;
  wispro_id?: string | null;
};

const assertClientInScope = async (
  supabase: SupabaseClient,
  organizationIds: string[],
  clientId: number,
) => {
  const { data, error } = await supabase
    .from("clients")
    .select("id, organization_id, sae_abonado_id, cedula, wispro_id")
    .eq("id", clientId)
    .maybeSingle<ClientScopeRow>();
  if (error) throw new Error(error.message);
  if (!data || !organizationIds.includes(data.organization_id)) {
    throw new PaymentPromiseError("Cliente no encontrado", 404);
  }
  return data;
};

const isSaeLinkedClient = async (
  supabase: SupabaseClient,
  organizationIds: string[],
  client: ClientScopeRow,
) => {
  const connections = await readBillingConnections(supabase, [
    client.organization_id,
    ...organizationIds,
  ]);
  if (!connections.sae) return false;
  if (String(client.sae_abonado_id || "").trim()) return true;
  return Boolean(String(client.cedula || "").replace(/\D/g, "").length >= 4);
};

const loadOpenClientPromise = async (
  supabase: SupabaseClient,
  organizationId: string,
  clientId: number,
) => {
  const { data, error } = await supabase
    .from("payment_promises")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("client_id", clientId)
    .in("status", WATCHED_PROMISE_STATUSES)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<PromiseRow>();
  if (error) throw new Error(error.message);
  return data;
};

const listClientOnuRows = async (
  supabase: SupabaseClient,
  organizationId: string,
  clientId: number,
) => {
  const { data, error } = await supabase
    .from("client_onus")
    .select("id, onu_external_id, sn, status, board, port")
    .eq("organization_id", organizationId)
    .eq("client_id", clientId)
    .order("id", { ascending: true });
  if (error) throw new Error(error.message);
  return data || [];
};

export const listClientOnus = async (
  supabase: SupabaseClient,
  organizationIds: string[],
  clientId: number,
) => {
  const client = await assertClientInScope(supabase, organizationIds, clientId);
  const { data, error } = await supabase
    .from("client_onus")
    .select(
      "id, client_id, organization_id, onu_external_id, sn, olt_id, board, port, onu_number, rx_signal, status, zone, updated_at",
    )
    .eq("organization_id", client.organization_id)
    .eq("client_id", clientId)
    .order("id", { ascending: true });
  if (error) throw new Error(error.message);
  return data || [];
};

export const linkClientOnu = async (
  supabase: SupabaseClient,
  organizationIds: string[],
  clientId: number,
  rawOnuId: string,
) => {
  const onuExternalId = parseOnuExternalId(rawOnuId);
  if (!onuExternalId) {
    throw new PaymentPromiseError(
      "El id externo no puede estar vacío ni contener comas",
      400,
    );
  }
  const client = await assertClientInScope(supabase, organizationIds, clientId);
  const { data: existing, error: existingError } = await supabase
    .from("client_onus")
    .select("id, client_id")
    .eq("organization_id", client.organization_id)
    .eq("onu_external_id", onuExternalId)
    .maybeSingle<{ id: number; client_id: number }>();
  if (existingError) throw new Error(existingError.message);
  if (existing && existing.client_id !== clientId) {
    throw new PaymentPromiseError(
      "Esa ONU ya está vinculada a otro cliente",
      409,
    );
  }
  if (existing) {
    return existing;
  }

  const { data, error } = await supabase
    .from("client_onus")
    .insert({
      organization_id: client.organization_id,
      client_id: clientId,
      onu_external_id: onuExternalId,
      sn: onuExternalId,
    })
    .select(
      "id, client_id, organization_id, onu_external_id, sn, status, updated_at",
    )
    .single();
  if (error) throw new Error(error.message);
  return data;
};

export const unlinkClientOnu = async (
  supabase: SupabaseClient,
  organizationIds: string[],
  clientId: number,
  rawOnuId: string,
) => {
  const onuExternalId = parseOnuExternalId(rawOnuId);
  if (!onuExternalId) {
    throw new PaymentPromiseError("Id de ONU inválido", 400);
  }
  const client = await assertClientInScope(supabase, organizationIds, clientId);
  const { error } = await supabase
    .from("client_onus")
    .delete()
    .eq("organization_id", client.organization_id)
    .eq("client_id", clientId)
    .eq("onu_external_id", onuExternalId);
  if (error) throw new Error(error.message);
};

export const queueClientOnuAction = async (
  supabase: SupabaseClient,
  organizationIds: string[],
  clientId: number,
  rawOnuId: string,
  action: "enable" | "disable",
) => {
  const onuExternalId = parseOnuExternalId(rawOnuId);
  if (!onuExternalId) {
    throw new PaymentPromiseError("Id de ONU inválido", 400);
  }
  const client = await assertClientInScope(supabase, organizationIds, clientId);
  const { data: onu, error } = await supabase
    .from("client_onus")
    .select("id")
    .eq("organization_id", client.organization_id)
    .eq("client_id", clientId)
    .eq("onu_external_id", onuExternalId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!onu) throw new PaymentPromiseError("La ONU no está vinculada a este cliente", 404);

  const queued = await enqueueOnuAction(supabase, {
    organizationId: client.organization_id,
    onuIds: [onuExternalId],
    action,
    origin: "manual",
  });
  if (!queued.accepted) {
    throw new PaymentPromiseError(
      queued.reason === "onu_busy"
        ? "La ONU ya tiene una orden en curso"
        : queued.reason === "smartolt_no_conectado"
          ? "SmartOLT no está conectado"
          : queued.reason === "forbidden"
            ? "SmartOLT rechazó la clave o la suscripción de la OLT"
            : "No se pudo encolar la orden en la OLT",
      409,
      queued.reason || undefined,
    );
  }
  return { taskId: queued.taskId, queued: true };
};

export type ClientOnuChatControl = {
  saeLinked: boolean;
  onuCount: number;
  hasActiveOnu: boolean;
  promise: {
    id: string;
    status: PromiseStatus;
    expiresAt: string;
  } | null;
};

export const getClientOnuChatControl = async (
  supabase: SupabaseClient,
  organizationIds: string[],
  clientId: number,
): Promise<ClientOnuChatControl> => {
  const client = await assertClientInScope(supabase, organizationIds, clientId);
  try {
    await sweepPaymentPromises(supabase, [client.organization_id]);
  } catch (error) {
    console.error("[PAYMENT_PROMISE] sweep_failed", error);
  }

  const saeLinked = await isSaeLinkedClient(supabase, organizationIds, client);
  const onus = await listClientOnuRows(
    supabase,
    client.organization_id,
    clientId,
  );
  const openPromise = await loadOpenClientPromise(
    supabase,
    client.organization_id,
    clientId,
  );

  return {
    saeLinked,
    onuCount: onus.length,
    hasActiveOnu: onus.some((onu) =>
      isOnuAdministrativelyActive(
        typeof onu.status === "string" ? onu.status : null,
      ),
    ),
    promise: openPromise
      ? {
          id: openPromise.id,
          status: openPromise.status,
          expiresAt: openPromise.expires_at,
        }
      : null,
  };
};

/**
 * Habilita las ONU del cliente SAE durante 48 horas, sin exigir un pago.
 * Al vencer, la promesa queda en advertencia y el corte sigue siendo manual.
 */
export const grantManualOnuPromise = async (
  supabase: SupabaseClient,
  organizationIds: string[],
  clientId: number,
): Promise<PaymentPromiseResult> => {
  const client = await assertClientInScope(supabase, organizationIds, clientId);
  const saeLinked = await isSaeLinkedClient(supabase, organizationIds, client);
  if (!saeLinked) {
    throw new PaymentPromiseError(
      "El cliente no está vinculado a SAE",
      409,
    );
  }

  const openPromise = await loadOpenClientPromise(
    supabase,
    client.organization_id,
    clientId,
  );
  if (openPromise) {
    return skipped("promesa_activa", {
      expiresAt: openPromise.expires_at,
      promiseId: openPromise.id,
    });
  }

  const onuIds = await clientOnuIds(
    supabase,
    client.organization_id,
    clientId,
  );
  if (!onuIds.length) {
    throw new PaymentPromiseError("El cliente no tiene ONU vinculada", 409, "sin_onu");
  }

  const window = promiseWindow(new Date());
  const inserted = await insertPromiseRow(supabase, {
    organization_id: client.organization_id,
    payment_id: null,
    client_id: clientId,
    monthly_amount: null,
    paid_amount: null,
    onu_external_ids: onuIds,
    starts_at: window.startsAt,
    expires_at: window.expiresAt,
    status: "pending_enable",
    skip_reason: null,
  });
  if (inserted.conflict || !inserted.row) {
    const raced = await loadOpenClientPromise(
      supabase,
      client.organization_id,
      clientId,
    );
    if (raced) {
      return skipped("promesa_activa", {
        expiresAt: raced.expires_at,
        promiseId: raced.id,
      });
    }
    throw new PaymentPromiseError("No se pudo registrar la habilitación de 48 horas", 500);
  }

  const promiseId = inserted.row.id;
  const queued = await enqueueOnuAction(supabase, {
    organizationId: client.organization_id,
    onuIds,
    action: "enable",
    origin: "manual",
  });
  if (!queued.accepted) {
    await markPromise(supabase, promiseId, {
      status: "failed",
      skip_reason: queued.reason || "onu_enable_failed",
      enable_task_id: queued.taskId,
    });
    throw new PaymentPromiseError(
      queued.reason === "onu_busy"
        ? "La ONU está ocupada"
        : queued.reason === "smartolt_no_conectado"
          ? "SmartOLT no está conectado"
          : queued.reason === "forbidden"
            ? "SmartOLT rechazó la clave o la suscripción de la OLT"
            : "No se pudo habilitar la ONU",
      409,
      queued.reason || "onu_enable_failed",
    );
  }

  await markPromise(supabase, promiseId, { enable_task_id: queued.taskId });
  return {
    outcome: "granted",
    reason: null,
    expiresAt: window.expiresAt,
    promiseId,
  };
};

/** Inhabilita las ONU del cliente SAE y cierra la promesa abierta si existe. */
export const disableClientOnuService = async (
  supabase: SupabaseClient,
  organizationIds: string[],
  clientId: number,
) => {
  const client = await assertClientInScope(supabase, organizationIds, clientId);
  const saeLinked = await isSaeLinkedClient(supabase, organizationIds, client);
  if (!saeLinked) {
    throw new PaymentPromiseError(
      "El cliente no está vinculado a SAE",
      409,
    );
  }

  const openPromise = await loadOpenClientPromise(
    supabase,
    client.organization_id,
    clientId,
  );
  if (openPromise && canDisablePaymentPromise(openPromise.status)) {
    await disablePaymentPromise(supabase, organizationIds, openPromise.id);
    return { cancelledPromiseId: openPromise.id };
  }

  const onuIds = await clientOnuIds(
    supabase,
    client.organization_id,
    clientId,
  );
  if (!onuIds.length) {
    throw new PaymentPromiseError("El cliente no tiene ONU vinculada", 409, "sin_onu");
  }

  const queued = await enqueueOnuAction(supabase, {
    organizationId: client.organization_id,
    onuIds,
    action: "disable",
    origin: "manual",
  });
  if (!queued.accepted) {
    throw new PaymentPromiseError(
      cutFailureMessage(queued.reason),
      409,
      queued.reason || undefined,
    );
  }

  return { cancelledPromiseId: null, taskId: queued.taskId };
};
