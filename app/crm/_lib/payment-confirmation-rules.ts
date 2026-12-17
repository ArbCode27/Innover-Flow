import { readSaePaymentSnapshot } from "../../../lib/sae-cuentas.ts";

export const wasPaymentNotificationSent = (metadata: unknown) => {
  if (!metadata || typeof metadata !== "object") return false;
  const value = (metadata as Record<string, unknown>).payment_loaded_notified_at;
  return typeof value === "string" && value.trim().length > 0;
};

/** Aprobado en el CRM o conciliado en SAE. Un fallo de SAE no confirma. */
export const isPaymentConfirmedForClientNotice = (payment: {
  status?: string | null;
  receipt_metadata?: Record<string, unknown> | null;
}) => {
  if (payment.status === "APROBADO") return true;
  return Boolean(
    readSaePaymentSnapshot(payment.receipt_metadata).conciliadoAt,
  );
};
