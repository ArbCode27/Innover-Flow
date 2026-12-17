import type { SupabaseClient } from "@supabase/supabase-js";
import {
  matchSaeCuentas,
  pickSaeContract,
  readSaePaymentSnapshot,
  type SaeCuentaBancaria,
} from "@/lib/sae-cuentas";
import type { CrmPayment } from "./crm-payments";
import { getSupabaseAdmin } from "./supabase-admin";
import { grantPaymentPromise } from "./payment-promises";
import {
  getOrganizationSaeConfig,
  getSaeCuentasBancarias,
  postSaePagoConciliado,
  SaeApiError,
  searchSaeAbonados,
} from "./sae-api";
import {
  shouldStartPromise,
  type PaymentPromiseResult,
} from "@/lib/payment-promise";

export class SaePaymentSyncError extends Error {
  readonly status: number;
  readonly payment?: CrmPayment;
  readonly code?: string;

  constructor(
    message: string,
    status = 400,
    payment?: CrmPayment,
    code?: string,
  ) {
    super(message);
    this.name = "SaePaymentSyncError";
    this.status = status;
    this.payment = payment;
    this.code = code;
  }
}

const positiveAmount = (value: unknown): number | null => {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0
      ? Math.round((value + Number.EPSILON) * 100) / 100
      : null;
  }
  if (typeof value !== "string") return null;
  const parsed = Number.parseFloat(value.trim().replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0
    ? Math.round((parsed + Number.EPSILON) * 100) / 100
    : null;
};

const readMonto = (payment: CrmPayment) => {
  const meta = payment.receipt_metadata || {};
  return (
    positiveAmount(meta.amount_bs) ??
    positiveAmount(payment.amount_raw) ??
    positiveAmount(payment.amount)
  );
};

const readCambio = (payment: CrmPayment) => {
  const meta = payment.receipt_metadata || {};
  const raw = meta.cambio ?? meta.bcv_rate;
  const text = String(raw ?? "").trim();
  return text || null;
};

const readPaymentFacts = (payment: CrmPayment) => {
  const monto = readMonto(payment);
  const referencia = String(payment.transaction_code || "").trim();
  const fecha = String(payment.payment_date || "").slice(0, 10);
  const cedula = String(payment.cedula || "").replace(/\D/g, "");
  return { monto, referencia, fecha, cedula };
};

const isReadyToConciliate = (payment: CrmPayment) => {
  const facts = readPaymentFacts(payment);
  return Boolean(
    facts.monto &&
      facts.referencia &&
      facts.cedula &&
      /^\d{4}-\d{2}-\d{2}$/.test(facts.fecha),
  );
};

const blockedStatus = (payment: CrmPayment) =>
  payment.status === "RECHAZADO" || payment.status === "DUPLICADO";

const reloadPayment = async (supabase: SupabaseClient, paymentId: string) => {
  const { data, error } = await supabase
    .from("crm_payments")
    .select("*")
    .eq("id", paymentId)
    .maybeSingle<CrmPayment>();
  if (error) throw new Error(error.message);
  if (!data) throw new SaePaymentSyncError("No se encontró el pago", 404);
  return data;
};

const CLAIM_TTL_MS = 2 * 60 * 1000;

const claimConciliation = async (supabase: SupabaseClient, payment: CrmPayment) => {
  const fresh = await reloadPayment(supabase, payment.id);
  const snapshot = readSaePaymentSnapshot(fresh.receipt_metadata);
  if (snapshot.conciliadoAt || snapshot.stage === "conciliada") {
    return { claimed: false as const, payment: fresh };
  }
  const metadata =
    fresh.receipt_metadata && typeof fresh.receipt_metadata === "object"
      ? fresh.receipt_metadata
      : {};
  const existing = String(metadata.sae_conciliation_claim || "");
  const claimedAt = Date.parse(String(metadata.sae_conciliation_claim_at || ""));
  const claimIsFresh =
    Boolean(existing) && Number.isFinite(claimedAt) && Date.now() - claimedAt < CLAIM_TTL_MS;
  if (claimIsFresh) {
    throw new SaePaymentSyncError("Ya hay una conciliación en curso para este pago", 409);
  }

  const token = crypto.randomUUID();
  const next = {
    ...metadata,
    sae_conciliation_claim: token,
    sae_conciliation_claim_at: new Date().toISOString(),
  };
  let update = supabase
    .from("crm_payments")
    .update({ receipt_metadata: next })
    .eq("id", payment.id)
    .filter("receipt_metadata->>sae_conciliado_at", "is", null);
  update = existing
    ? update.eq("receipt_metadata->>sae_conciliation_claim", existing)
    : update.filter("receipt_metadata->>sae_conciliation_claim", "is", null);

  const { data, error } = await update.select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) {
    throw new SaePaymentSyncError("Ya hay una conciliación en curso para este pago", 409);
  }
  return { claimed: true as const, payment: fresh };
};

const releaseConciliationClaim = async (supabase: SupabaseClient, paymentId: string) => {
  await writeSaeMetadata(supabase, paymentId, {
    sae_conciliation_claim: null,
    sae_conciliation_claim_at: null,
  });
};

const writeSaeMetadata = async (
  supabase: SupabaseClient,
  paymentId: string,
  patch: Record<string, unknown>,
) => {
  const { data: row, error: readError } = await supabase
    .from("crm_payments")
    .select("receipt_metadata")
    .eq("id", paymentId)
    .maybeSingle();
  if (readError) throw new Error(readError.message);

  const current =
    row?.receipt_metadata && typeof row.receipt_metadata === "object"
      ? (row.receipt_metadata as Record<string, unknown>)
      : {};

  const { error } = await supabase
    .from("crm_payments")
    .update({
      receipt_metadata: {
        ...current,
        ...patch,
      },
    })
    .eq("id", paymentId);
  if (error) throw new Error(error.message);
  return reloadPayment(supabase, paymentId);
};

const loadSaeConfig = async (organizationId: string) => {
  try {
    return await getOrganizationSaeConfig(organizationId);
  } catch (error) {
    const parentId = await readParentOrganizationId(organizationId);
    if (parentId) {
      try {
        return await getOrganizationSaeConfig(parentId);
      } catch {
        // The franchise and its parent are both disconnected.
      }
    }
    throw new SaePaymentSyncError(
      error instanceof Error ? error.message : "La facturación no está conectada",
      409,
    );
  }
};

const readParentOrganizationId = async (organizationId: string) => {
  const { data } = await getSupabaseAdmin()
    .from("organizations")
    .select("parent_organization_id")
    .eq("id", organizationId)
    .maybeSingle<{ parent_organization_id: string | null }>();
  const parentId = data?.parent_organization_id?.trim() || "";
  return parentId && parentId !== organizationId ? parentId : null;
};

const saeErrorMessage = (error: unknown, fallback: string) => {
  if (error instanceof SaeApiError || error instanceof Error) return error.message;
  return fallback;
};

/** Server log of SAE's answer to `/v1/pagos/conciliados` (no credentials included). */
const logSaeConciliado = (
  outcome: "ok" | "error",
  details: Record<string, unknown>,
) => {
  const log = outcome === "ok" ? console.info : console.error;
  log(
    `[SAE_CONCILIADO] ${outcome}`,
    JSON.stringify({ at: new Date().toISOString(), ...details }),
  );
};

/**
 * @deprecated SAE `/v1/pagos/reportes` must not be used — conciliar already registers.
 * Kept as a no-op so legacy callers do not push duplicate payments to SAE.
 */
export const registerSaePayment = async (
  _supabase: SupabaseClient,
  payment: CrmPayment,
  _options?: { force?: boolean; cuenta?: SaeCuentaBancaria | null },
): Promise<CrmPayment> => payment;

/** @deprecated No auto SAE push on intake — conciliation happens from the payments desk. */
export const syncSaeRegistrationIfConnected = async (
  _supabase: SupabaseClient,
  payment: CrmPayment,
) => payment;

const resolveContract = async (
  supabase: SupabaseClient,
  payment: CrmPayment,
  config: Awaited<ReturnType<typeof loadSaeConfig>>,
  attemptAt: string,
) => {
  const snapshot = readSaePaymentSnapshot(payment.receipt_metadata);
  const found = await searchSaeAbonados(config, {
    cedula: payment.cedula,
    limit: 20,
  });
  const cedula = String(payment.cedula || "").replace(/\D/g, "");

  if (snapshot.idContrato) {
    const match = (found.data || []).find((item) => {
      const contract = String(item.nroContrato || item.abonadoId || "").trim();
      const itemCedula = String(item.cedula || "").replace(/\D/g, "");
      return contract === snapshot.idContrato && (!cedula || !itemCedula || itemCedula === cedula);
    });
    if (!match) {
      const updated = await writeSaeMetadata(supabase, payment.id, {
        sae_stage: "pendiente_contrato",
        sae_conciliado_attempt_at: attemptAt,
        sae_conciliado_error: "El contrato no corresponde a la cédula del pago.",
      });
      throw new SaePaymentSyncError(
        "El contrato no corresponde a la cédula del pago",
        409,
        updated,
        "pendiente_contrato",
      );
    }
    return {
      payment,
      idContrato: snapshot.idContrato,
      abonadoId: String(match.abonadoId || snapshot.abonadoId || "").trim() || null,
    };
  }

  const picked = pickSaeContract(found.data || [], payment.cedula || "");
  if (!picked) {
    const updated = await writeSaeMetadata(supabase, payment.id, {
      sae_stage: "pendiente_contrato",
      sae_conciliado_attempt_at: attemptAt,
      sae_conciliado_error:
        (found.data || []).length > 1
          ? "Hay más de un contrato para esta cédula. Elige el abonado antes de conciliar."
          : "No se encontró un contrato para esta cédula.",
    });
    throw new SaePaymentSyncError(
      readSaePaymentSnapshot(updated.receipt_metadata).error ||
        "No se pudo resolver el contrato",
      409,
      updated,
      "pendiente_contrato",
    );
  }

  const updated = await writeSaeMetadata(supabase, payment.id, {
    sae_id_contrato: picked.idContrato,
    sae_abonado_id: picked.abonadoId,
    sae_stage: "listo",
    sae_conciliado_error: null,
  });

  return {
    payment: updated,
    idContrato: picked.idContrato,
    abonadoId: picked.abonadoId,
  };
};

const resolveCuenta = async (
  supabase: SupabaseClient,
  payment: CrmPayment,
  config: Awaited<ReturnType<typeof loadSaeConfig>>,
  attemptAt: string,
  preferredIdCuba?: string | null,
): Promise<{ payment: CrmPayment; cuenta: SaeCuentaBancaria }> => {
  const catalog = await getSaeCuentasBancarias(config);
  const snapshot = readSaePaymentSnapshot(payment.receipt_metadata);
  const wanted = String(preferredIdCuba || snapshot.idCuba || "").trim();

  let cuenta =
    (wanted
      ? catalog.find((item) => item.id_cuba === wanted) ?? null
      : null) || null;

  if (!cuenta) {
    const matches = matchSaeCuentas(payment.bank, catalog);
    if (matches.length === 1) cuenta = matches[0];
  }

  if (!cuenta) {
    const matches = matchSaeCuentas(payment.bank, catalog);
    const updated = await writeSaeMetadata(supabase, payment.id, {
      sae_stage: "pendiente_cuenta",
      sae_id_contrato: snapshot.idContrato,
      sae_abonado_id: snapshot.abonadoId,
      sae_conciliado_attempt_at: attemptAt,
      sae_conciliado_error:
        matches.length > 1
          ? "Hay varias cuentas de ese banco. Elige la cuenta al conciliar."
          : "Ninguna cuenta coincide con el banco del comprobante. Elige la cuenta al conciliar.",
    });
    throw new SaePaymentSyncError(
      readSaePaymentSnapshot(updated.receipt_metadata).error ||
        "Selecciona la cuenta receptora",
      409,
      updated,
      "pendiente_cuenta",
    );
  }

  return { payment, cuenta };
};

export type SaeConciliationResult = {
  payment: CrmPayment;
  newlyConciliado: boolean;
  promise: PaymentPromiseResult | null;
};

/**
 * Envía el pago a SAE solo con `/v1/pagos/conciliados` (registra y concilia en un paso).
 * No usa `/v1/pagos/reportes`. La promesa de 48 horas solo arranca en un éxito nuevo.
 */
export const conciliateSaePayment = async (
  supabase: SupabaseClient,
  payment: CrmPayment,
  idCuba?: string | null,
): Promise<SaeConciliationResult> => {
  if (payment.wispro_client_id) {
    throw new SaePaymentSyncError("Este pago es de Wispro y no se concilia por SAE", 409);
  }

  if (blockedStatus(payment)) {
    throw new SaePaymentSyncError("Este pago no se puede conciliar", 409);
  }

  const initial = readSaePaymentSnapshot(payment.receipt_metadata);
  if (initial.conciliadoAt || initial.stage === "conciliada") {
    return { payment, newlyConciliado: false, promise: null };
  }

  // Legacy path: already pushed via /reportes — SAE will reject a second write.
  if (initial.registroAt && !initial.conciliadoAt) {
    const updated = await writeSaeMetadata(supabase, payment.id, {
      sae_stage: "registrada",
      sae_legacy_reported: true,
      sae_conciliado_error:
        "Este pago ya se reportó con el API antiguo de SAE. Apruébalo manualmente o gestiona la conciliación dentro de SAE.",
    });
    throw new SaePaymentSyncError(
      readSaePaymentSnapshot(updated.receipt_metadata).error ||
        "Pago reportado con el API legado",
      409,
      updated,
      "legacy_reported",
    );
  }

  if (!isReadyToConciliate(payment)) {
    throw new SaePaymentSyncError(
      "Faltan monto, referencia, fecha o cédula para conciliar el pago",
    );
  }

  const claim = await claimConciliation(supabase, payment);
  if (!claim.claimed) {
    return { payment: claim.payment, newlyConciliado: false, promise: null };
  }
  let holdClaim = true;
  try {
  const config = await loadSaeConfig(payment.organization_id);
  const attemptAt = new Date().toISOString();

  const resolved = await resolveContract(supabase, payment, config, attemptAt);
  let current = resolved.payment;
  const idContrato = resolved.idContrato;

  const withCuenta = await resolveCuenta(
    supabase,
    current,
    config,
    attemptAt,
    idCuba,
  );
  current = withCuenta.payment;
  const cuenta = withCuenta.cuenta;

  const facts = readPaymentFacts(current);
  if (!facts.monto || !facts.referencia || !/^\d{4}-\d{2}-\d{2}$/.test(facts.fecha)) {
    throw new SaePaymentSyncError(
      "Faltan monto, referencia o fecha para conciliar el pago",
    );
  }

  const conciliadoPayload = {
    id_contrato: idContrato,
    id_cuba: cuenta.id_cuba,
    monto: facts.monto,
    referencia: facts.referencia,
    fecha: facts.fecha,
    observacion: `Conciliado CRM #${current.id.slice(0, 8)}`,
    cambio: readCambio(current),
  };

  try {
    const response = await postSaePagoConciliado(config, conciliadoPayload);

    logSaeConciliado("ok", {
      paymentId: current.id,
      organizationId: current.organization_id,
      request: conciliadoPayload,
      response,
    });

    const conciliado = await writeSaeMetadata(supabase, current.id, {
      sae_stage: "conciliada",
      sae_id_contrato: idContrato,
      sae_abonado_id: resolved.abonadoId,
      sae_id_cuba: cuenta.id_cuba,
      sae_banco: cuenta.banco,
      sae_numero_cuenta: cuenta.numero_cuenta,
      sae_conciliado_at: new Date().toISOString(),
      sae_conciliado_attempt_at: attemptAt,
      sae_conciliado_result: response.data?.resultado || "ok",
      sae_conciliado_error: null,
      sae_registro_error: null,
      sae_conciliation_claim: null,
      sae_conciliation_claim_at: null,
    });

    holdClaim = false;
    const start = shouldStartPromise({ ok: true, newly_conciliado: true });
    const promise = start ? await grantPaymentPromise(supabase, conciliado) : null;
    return { payment: conciliado, newlyConciliado: true, promise };
  } catch (error) {
    const message = saeErrorMessage(error, "No se pudo conciliar el pago");
    logSaeConciliado("error", {
      paymentId: current.id,
      organizationId: current.organization_id,
      request: conciliadoPayload,
      httpStatus: error instanceof SaeApiError ? error.status : null,
      response: error instanceof SaeApiError ? error.payload ?? null : null,
      error: message,
    });
    const updated = await writeSaeMetadata(supabase, current.id, {
      sae_stage: "error",
      sae_id_contrato: idContrato,
      sae_abonado_id: resolved.abonadoId,
      sae_id_cuba: cuenta.id_cuba,
      sae_banco: cuenta.banco,
      sae_numero_cuenta: cuenta.numero_cuenta,
      sae_conciliado_attempt_at: attemptAt,
      sae_conciliado_error: message,
    });
    throw new SaePaymentSyncError(
      message,
      error instanceof SaeApiError ? error.status : 502,
      updated,
      "error",
    );
  }
  } finally {
    if (holdClaim) {
      try {
        await releaseConciliationClaim(supabase, payment.id);
      } catch (releaseError) {
        console.warn("[SAE_CONCILIADO] claim_release_failed", releaseError);
      }
    }
  }
};

export type SaeBatchConcileResult = {
  ok: Array<{
    id: string;
    payment: CrmPayment;
    newlyConciliado: boolean;
    promise: PaymentPromiseResult | null;
  }>;
  failed: Array<{ id: string; error: string; payment?: CrmPayment; code?: string }>;
};

/** Conciliación masiva / por selección. Continúa ante fallos parciales. */
export const conciliateSaePaymentsBatch = async (
  supabase: SupabaseClient,
  payments: CrmPayment[],
  options?: {
    idCuba?: string | null;
    idCubaByPayment?: Record<string, string>;
  },
): Promise<SaeBatchConcileResult> => {
  const ok: SaeBatchConcileResult["ok"] = [];
  const failed: SaeBatchConcileResult["failed"] = [];

  for (const payment of payments) {
    const idCuba =
      options?.idCubaByPayment?.[payment.id] || options?.idCuba || null;
    try {
      const updated = await conciliateSaePayment(supabase, payment, idCuba);
      ok.push({
        id: payment.id,
        payment: updated.payment,
        newlyConciliado: updated.newlyConciliado,
        promise: updated.promise,
      });
    } catch (error) {
      failed.push({
        id: payment.id,
        error:
          error instanceof Error ? error.message : "No se pudo conciliar el pago",
        payment:
          error instanceof SaePaymentSyncError ? error.payment : undefined,
        code: error instanceof SaePaymentSyncError ? error.code : undefined,
      });
    }
  }

  return { ok, failed };
};
