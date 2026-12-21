import { saeOutstandingDebt } from "./sae-saldo.ts";

/** Reglas puras de la promesa de pago de 48 horas (SAE + SmartOLT). */

export const PROMISE_HOURS = 48;
export const PROMISE_WINDOW_MS = PROMISE_HOURS * 60 * 60 * 1000;
export const COVERAGE_TOLERANCE = 0.01;
/** Saldo restante máximo para mantener el servicio al vencer la promesa. */
export const PROMISE_KEEP_ENABLED_MAX_BALANCE = 0.8;
export const BULK_ASYNC_CHUNK_SIZE = 2000;
export const BULK_STATUS_CHUNK_SIZE = 500;
export const BULK_STATUS_MIN_INTERVAL_MS = 30_000;
export const SWEEP_EXPIRED_LIMIT = 15;
export const SWEEP_PENDING_ENABLE_LIMIT = 20;

export const PROMISE_REASONS = [
  "pago_menor_a_mensualidad",
  "sin_mensualidad",
  "sin_tasa",
  "sin_onu",
  "sin_cliente",
  "promesa_activa",
  "smartolt_no_conectado",
  "onu_enable_failed",
  "onu_busy",
  "forbidden",
] as const;

export type PromiseReason = (typeof PROMISE_REASONS)[number];

export const PROMISE_STATUSES = [
  "pending_enable",
  "active",
  "partial",
  "expired",
  "kept_enabled",
  "cancelled",
  "failed",
] as const;

export type PromiseStatus = (typeof PROMISE_STATUSES)[number];

export const OPEN_PROMISE_STATUSES: PromiseStatus[] = [
  "pending_enable",
  "active",
  "partial",
];

export const BUSY_ONU_TASK_STATUSES = [
  "pending",
  "queued",
  "in_progress",
  "retrying",
] as const;

export type PaymentPromiseResult = {
  outcome: "granted" | "skipped" | "failed";
  reason: PromiseReason | null;
  expiresAt: string | null;
  promiseId: string | null;
};

export type PaymentPromiseRow = {
  id: string;
  clientId: number | null;
  clientName: string;
  cedula: string | null;
  onuExternalIds: string[];
  monthlyAmount: number | null;
  paidAmount: number | null;
  reference: string | null;
  expiresAt: string;
  status: PromiseStatus;
  reason: string | null;
};

export const PROMISE_STATUS_LABELS: Record<PromiseStatus, string> = {
  pending_enable: "Encolada",
  active: "Activa",
  partial: "Parcial",
  expired: "Promesa vencida",
  kept_enabled: "Habilitada",
  cancelled: "Cancelada",
  failed: "Fallida",
};

export const PROMISE_REASON_LABELS: Record<PromiseReason, string> = {
  pago_menor_a_mensualidad: "El pago no cubre la mensualidad",
  sin_mensualidad: "No hay mensualidad para comparar",
  sin_tasa: "Falta la tasa para convertir bolívares",
  sin_onu: "El cliente no tiene ONU vinculada",
  sin_cliente: "El pago no tiene cliente",
  promesa_activa: "El cliente ya tiene una promesa abierta",
  smartolt_no_conectado: "SmartOLT no está conectado",
  onu_enable_failed: "No se pudo habilitar la ONU",
  onu_busy: "La ONU está ocupada",
  forbidden: "SmartOLT rechazó la clave o la suscripción de la OLT",
};

const readPositive = (value: unknown): number | null => {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value !== "string") return null;
  const parsed = Number.parseFloat(value.trim().replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

export type CoverageDecision = {
  outcome: "covered" | "skipped";
  reason: PromiseReason | null;
  createRow: boolean;
  comparableAmount: number | null;
  monthlyAmount: number | null;
};

/**
 * Compara el pago con la mensualidad.
 * Con bolívares exige tasa. Sin mensualidad o sin cobertura no crea fila.
 */
export const evaluatePromiseCoverage = (input: {
  amountUsd?: unknown;
  amountBs?: unknown;
  rate?: unknown;
  paymentAmount?: unknown;
  monthlyAmount?: unknown;
}): CoverageDecision => {
  const monthlyAmount = readPositive(input.monthlyAmount);
  if (monthlyAmount == null) {
    return {
      outcome: "skipped",
      reason: "sin_mensualidad",
      createRow: false,
      comparableAmount: null,
      monthlyAmount: null,
    };
  }

  const amountUsd = readPositive(input.amountUsd);
  const amountBs = readPositive(input.amountBs);
  const rate = readPositive(input.rate);

  if (amountUsd == null && amountBs != null && rate == null) {
    return {
      outcome: "skipped",
      reason: "sin_tasa",
      createRow: false,
      comparableAmount: null,
      monthlyAmount,
    };
  }

  const comparableAmount =
    amountUsd ??
    (amountBs != null && rate != null ? amountBs / rate : null) ??
    readPositive(input.paymentAmount);

  if (comparableAmount == null || comparableAmount + COVERAGE_TOLERANCE < monthlyAmount) {
    return {
      outcome: "skipped",
      reason: "pago_menor_a_mensualidad",
      createRow: false,
      comparableAmount,
      monthlyAmount,
    };
  }

  return {
    outcome: "covered",
    reason: null,
    createRow: false,
    comparableAmount,
    monthlyAmount,
  };
};

/** La promesa SmartOLT arranca cuando el pago queda completo en la tabla del CRM. */
export const shouldStartPromiseOnRegister = (payment: {
  status?: string | null;
  wispro_client_id?: string | null;
  amount?: number | null;
  cedula?: string | null;
  bank?: string | null;
  transaction_code?: string | null;
  client_name?: string | null;
}) => {
  if (String(payment.wispro_client_id || "").trim()) return false;
  if (payment.status !== "EN_PROCESO" && payment.status !== "ERROR") return false;
  return Boolean(
    Number(payment.amount) > 0 &&
      String(payment.cedula || "").replace(/\D/g, "") &&
      String(payment.bank || "").trim() &&
      String(payment.transaction_code || "").trim() &&
      String(payment.client_name || "").trim(),
  );
};

/** La promesa de SmartOLT aplica a pagos SAE. Con Wispro se usa la promesa nativa. */
export const usesSmartOltPaymentPromise = (
  billingSystem: "wispro" | "sae" | null | undefined,
) => billingSystem === "sae";

export const promiseWindow = (startsAt: Date) => {
  const start = new Date(startsAt.getTime());
  return {
    startsAt: start.toISOString(),
    expiresAt: new Date(start.getTime() + PROMISE_WINDOW_MS).toISOString(),
  };
};

export const parseOnuExternalId = (raw: string): string | null => {
  const id = raw.trim();
  if (!id || id.includes(",") || id.length > 120) return null;
  return id;
};

/** Ids distintos, sin comas. Con async=1 el lote máximo práctico por petición es 2000. */
export const chunkOnuIds = (
  ids: string[],
  size = BULK_ASYNC_CHUNK_SIZE,
): string[][] => {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    const id = parseOnuExternalId(raw);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  const chunkSize = Math.max(1, Math.floor(size));
  const chunks: string[][] = [];
  for (let index = 0; index < unique.length; index += chunkSize) {
    chunks.push(unique.slice(index, index + chunkSize));
  }
  return chunks;
};

const IN_FLIGHT_STATUSES = new Set([
  "pending",
  "queued",
  "in_progress",
  "retrying",
]);

export type BulkTaskSummary = {
  outcome: "succeeded" | "partial" | "failed" | "pending";
  succeeded: boolean;
  succeededCount: number;
  failedCount: number;
};

/**
 * `queued` no es éxito. La promesa solo pasa a activa cuando todas las ONU
 * devolvieron `succeeded`.
 */
export const summarizeBulkTask = (
  items: Array<{ status?: string | null }>,
): BulkTaskSummary => {
  const statuses = items.map((item) =>
    String(item.status || "")
      .trim()
      .toLowerCase(),
  );
  const succeededCount = statuses.filter((status) => status === "succeeded").length;
  const inFlight = statuses.some((status) => IN_FLIGHT_STATUSES.has(status));
  const outcome: BulkTaskSummary["outcome"] = !statuses.length
    ? "failed"
    : inFlight
      ? "pending"
      : succeededCount === statuses.length
        ? "succeeded"
        : succeededCount === 0
          ? "failed"
          : "partial";

  return {
    outcome,
    succeeded: outcome === "succeeded",
    succeededCount,
    failedCount: statuses.filter(
      (status) => status !== "succeeded" && !IN_FLIGHT_STATUSES.has(status),
    ).length,
  };
};

export const promiseStatusAfterEnable = (
  summary: BulkTaskSummary,
): PromiseStatus | null => {
  if (summary.outcome === "pending") return null;
  if (summary.outcome === "succeeded") return "active";
  if (summary.outcome === "partial") return "partial";
  return "failed";
};

export type SmartOltFailureInput = {
  httpStatus?: number | null;
  errorCode?: string | null;
  error?: string | null;
};

export const mapSmartOltFailureReason = (
  input: SmartOltFailureInput,
): PromiseReason => {
  const code = String(input.errorCode || "").trim().toLowerCase();
  const message = String(input.error || "").trim().toLowerCase();
  if (
    input.httpStatus === 403 ||
    code === "forbidden" ||
    message.includes("forbidden")
  ) {
    return "forbidden";
  }
  if (
    input.httpStatus === 409 ||
    code === "onu_busy" ||
    message.includes("onu_busy") ||
    message.includes("onu busy")
  ) {
    return "onu_busy";
  }
  return "onu_enable_failed";
};

/** Un fallo de SmartOLT no deshace la conciliación SAE. */
export const settlePromiseAfterSmartOltError = (
  input: SmartOltFailureInput,
): {
  conciliado: true;
  rollbackConciliation: false;
  promise: PaymentPromiseResult;
} => ({
  conciliado: true,
  rollbackConciliation: false,
  promise: {
    outcome: "failed",
    reason: mapSmartOltFailureReason(input),
    expiresAt: null,
    promiseId: null,
  },
});

export type SmartOltItemView = {
  id: string;
  status: string;
  raw: unknown;
};

export const interpretSmartOltPayload = (
  payload: unknown,
  requestedIds: string[],
): {
  accepted: boolean;
  error: string | null;
  errorCode: string | null;
  items: SmartOltItemView[];
} => {
  const record =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};
  const error = typeof record.error === "string" ? record.error : null;
  const errorCode =
    typeof record.error_code === "string"
      ? record.error_code
      : typeof record.errorCode === "string"
        ? record.errorCode
        : null;
  if (record.status === false) {
    return { accepted: false, error, errorCode, items: [] };
  }

  const buckets = [record.onus, record.response, record.data, record.tasks];
  const rawItems = buckets.find((bucket) => Array.isArray(bucket));
  const list = Array.isArray(rawItems) ? rawItems : [];
  const items: SmartOltItemView[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const id = String(
      row.onu_external_id || row.unique_external_id || row.external_id || "",
    ).trim();
    if (!id) continue;
    items.push({
      id,
      status: String(row.status || row.task_status || "queued").trim() || "queued",
      raw: entry,
    });
  }

  if (!items.length) {
    return {
      accepted: true,
      error,
      errorCode,
      items: requestedIds.map((id) => ({ id, status: "queued", raw: payload })),
    };
  }

  return { accepted: true, error, errorCode, items };
};

const compactState = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");

const SETTLED_TOKENS = ["pagad", "confirm", "aplicad", "cancelad", "saldad"];

export const isSettledInvoiceState = (estado: string) => {
  const key = compactState(estado);
  if (!key || key.includes("anul")) return key.includes("anul");
  if (key.includes("pend")) return false;
  return SETTLED_TOKENS.some((token) => key.includes(token));
};

export const isPendingInvoiceState = (estado: string) => {
  const key = compactState(estado);
  if (!key || key.includes("anul")) return false;
  return !isSettledInvoiceState(estado);
};

export const caracasMonthBounds = (now = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Caracas",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value || "1970";
  const month = parts.find((part) => part.type === "month")?.value || "01";
  const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  const day = String(lastDay).padStart(2, "0");
  return {
    key: `${year}-${month}`,
    start: `${year}-${month}-01`,
    end: `${year}-${month}-${day}`,
  };
};

export const invoiceFallsInMonth = (
  invoice: { fecha?: string | null; periodo?: string | null },
  bounds: { key: string; start: string; end: string },
) => {
  const stamp = String(invoice.periodo || invoice.fecha || "").trim();
  if (!stamp) return true;
  if (stamp.slice(0, 7) === bounds.key) return true;
  const day = stamp.slice(0, 10);
  return day >= bounds.start && day <= bounds.end;
};

export const pickMonthlyAmount = (input: {
  suscripcion?: unknown;
  invoices?: Array<{
    monto?: unknown;
    estado?: string | null;
    fecha?: string | null;
    periodo?: string | null;
  }>;
  now?: Date;
}): number | null => {
  const subscription = readPositive(input.suscripcion);
  if (subscription != null) return subscription;
  const bounds = caracasMonthBounds(input.now ?? new Date());
  const pending = (input.invoices || []).filter(
    (invoice) =>
      isPendingInvoiceState(String(invoice.estado || "")) &&
      invoiceFallsInMonth(invoice, bounds),
  );
  for (let index = pending.length - 1; index >= 0; index -= 1) {
    const amount = readPositive(pending[index]?.monto);
    if (amount != null) return amount;
  }
  return null;
};

export type AccountStanding = "current" | "debt" | "unconfirmed";

/** Al día: saldo en cero, facturas confirmadas y ninguna pendiente. */
export const readAccountStanding = (input: {
  balance: number | null | undefined;
  invoices: Array<{ estado?: string | null; anulado?: boolean }> | null;
}): AccountStanding => {
  if (input.balance == null || !Number.isFinite(input.balance)) return "unconfirmed";
  if (input.invoices == null) return "unconfirmed";
  const active = input.invoices.filter((invoice) => {
    if (invoice.anulado) return false;
    return !compactState(String(invoice.estado || "")).includes("anul");
  });
  const unknown = active.some((invoice) => {
    const estado = String(invoice.estado || "");
    return !isSettledInvoiceState(estado) && !isPendingInvoiceState(estado);
  });
  if (unknown) return "unconfirmed";
  const confirmed = active.every((invoice) =>
    isSettledInvoiceState(String(invoice.estado || "")),
  );
  const pending = active.some((invoice) =>
    isPendingInvoiceState(String(invoice.estado || "")),
  );
  const outstanding = saeOutstandingDebt(input.balance);
  if (outstanding != null && outstanding <= COVERAGE_TOLERANCE && confirmed && !pending) {
    return "current";
  }
  return "debt";
};

const balanceToCents = (amount: number) => Math.round(amount * 100);

export type PromiseExpiryDecision = "keep_enabled" | "disable" | "unconfirmed";

/**
 * Al vencer las 48 horas: saldo cancelado, crédito a favor o restante de
 * hasta $0.80 mantiene el servicio. Un saldo mayor se inhabilita. Sin saldo
 * confirmado no se corta. SAE envía el crédito como saldo negativo.
 */
export const decidePromiseExpiry = (balance: unknown): PromiseExpiryDecision => {
  const debt = saeOutstandingDebt(balance);
  if (debt == null) return "unconfirmed";
  if (balanceToCents(debt) <= balanceToCents(PROMISE_KEEP_ENABLED_MAX_BALANCE)) {
    return "keep_enabled";
  }
  return "disable";
};

export const promiseResultMessage = (
  promise: PaymentPromiseResult | null | undefined,
) => {
  if (!promise) return null;
  if (promise.outcome === "granted") return "Promesa de 48 horas registrada";
  if (!promise.reason) return null;
  return PROMISE_REASON_LABELS[promise.reason] || null;
};

export const conciliationSuccessToast = (input: {
  clientName?: string | null;
  promise?: PaymentPromiseResult | null;
}) => {
  const name = String(input.clientName || "").trim() || "el cliente";
  return `Pago de ${name} conciliado y aprobado`;
};

export const expiredPromisesNotice = (count: number) => {
  if (count <= 0) return null;
  if (count === 1) {
    return "Hay 1 promesa de pago vencida. Revísala para confirmar si el cliente pagó o si hay que cortar el servicio.";
  }
  return `Hay ${count} promesas de pago vencidas. Revísalas para confirmar si los clientes pagaron o si hay que cortar el servicio.`;
};

const remainingMs = (expiresAt: string, now: number) =>
  new Date(expiresAt).getTime() - now;

export const isPromiseExpired = (
  expiresAt: string,
  now: number,
  status: PromiseStatus,
) => {
  if (status === "expired") return true;
  if (!OPEN_PROMISE_STATUSES.includes(status)) return false;
  const remaining = remainingMs(expiresAt, now);
  return Number.isFinite(remaining) && remaining <= 0;
};

export const isPromiseReason = (value: string | null | undefined): value is PromiseReason =>
  PROMISE_REASONS.includes(value as PromiseReason);

const PROMISE_REMAINING_STATUSES: readonly PromiseStatus[] = [
  "pending_enable",
  "active",
  "partial",
  "expired",
];

const PROMISE_URGENT_MS = 6 * 60 * 60 * 1000;

/** Tiempo restante en encolada, activa, parcial y vencida. */
export const formatPromiseRemaining = (
  expiresAt: string,
  now: number,
  status: PromiseStatus,
) => {
  if (!PROMISE_REMAINING_STATUSES.includes(status)) return null;
  if (status === "expired") return "Vencida";
  const remaining = remainingMs(expiresAt, now);
  if (!Number.isFinite(remaining)) return "—";
  if (remaining <= 0) return "Vencida";
  const hours = Math.floor(remaining / (60 * 60 * 1000));
  const minutes = Math.floor((remaining % (60 * 60 * 1000)) / (60 * 1000));
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
};

/** Ámbar cuando faltan menos de 6 horas y el servicio sigue en ventana. */
export const promiseRemainingIsUrgent = (
  expiresAt: string,
  now: number,
  status: PromiseStatus,
) => {
  if (!PROMISE_REMAINING_STATUSES.includes(status)) return false;
  const remaining = remainingMs(expiresAt, now);
  return Number.isFinite(remaining) && remaining > 0 && remaining < PROMISE_URGENT_MS;
};

/** El corte manual aplica si la ONU está encolada o el servicio sigue habilitado. */
export const canDisablePaymentPromise = (status: PromiseStatus) =>
  status === "pending_enable" ||
  status === "active" ||
  status === "partial" ||
  status === "expired" ||
  status === "kept_enabled";

const compactOnuStatus = (status: string) =>
  status
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");

/**
 * ONU habilitada en la OLT. Offline, LOS o Power fail siguen activas:
 * el corte administrativo deja el estado en Disabled.
 */
export const isOnuAdministrativelyActive = (status?: string | null) => {
  const key = compactOnuStatus(String(status || ""));
  if (!key) return true;
  return !key.includes("disabl") && !key.includes("inhabilit");
};

/** Controles del chat: cliente SAE con al menos una ONU vinculada. */
export const canShowSaeOnuChatControls = (input: {
  saeLinked: boolean;
  onuCount: number;
}) => input.saeLinked && input.onuCount > 0;
