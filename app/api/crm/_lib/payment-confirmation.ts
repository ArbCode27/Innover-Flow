import type { SupabaseClient } from "@supabase/supabase-js";
import { persistOutboundMessage } from "@/app/api/crm/_lib/channel-messages";
import { getCrmSettings } from "@/app/api/crm/_lib/crm-settings";
import { resolveConversationIdForPayment } from "@/app/api/crm/_lib/conversation-assign";
import { patchPaymentReceiptMetadata } from "@/app/api/crm/_lib/payment-review-ownership";
import {
  isPaymentConfirmedForClientNotice,
  wasPaymentNotificationSent,
} from "@/app/crm/_lib/payment-confirmation-rules";
import { buildPaymentSuccessMessage } from "@/app/crm/_lib/payment-success-message";

export type PaymentConfirmationSkip =
  | "disabled"
  | "not_confirmed"
  | "already_sent"
  | "missing_conversation"
  | "send_failed";

export type PaymentConfirmationResult = {
  sent: boolean;
  skipped: PaymentConfirmationSkip | null;
  messageId?: number;
  error?: string;
};

export type PaymentConfirmationTarget = {
  id: string;
  organization_id: string;
  client_id?: number | null;
  conversation_id?: number | null;
  payment_date?: string | null;
  status?: string | null;
  receipt_metadata?: Record<string, unknown> | null;
};

export { isPaymentConfirmedForClientNotice, wasPaymentNotificationSent };

const asMetadata = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

/**
 * Envía una sola vez el mensaje de pago verificado al chat del cliente.
 * No deshace la conciliación si el envío falla.
 */
export const notifyClientPaymentConfirmed = async (
  supabase: SupabaseClient,
  input: {
    payment: PaymentConfirmationTarget;
    conversationId?: number | null;
    /** false respeta el interruptor del comprobante en el chat. */
    enabled?: boolean;
  },
): Promise<PaymentConfirmationResult> => {
  if (input.enabled === false) {
    return { sent: false, skipped: "disabled" };
  }

  const { data: latest, error: readError } = await supabase
    .from("crm_payments")
    .select(
      "id, organization_id, client_id, conversation_id, payment_date, status, receipt_metadata",
    )
    .eq("id", input.payment.id)
    .maybeSingle<PaymentConfirmationTarget>();

  if (readError) {
    console.warn("[CRM_PAYMENTS] confirmation_reload_failed", {
      paymentId: input.payment.id,
      error: readError.message,
    });
  }

  const payment = latest || input.payment;
  const metadata = asMetadata(
    payment.receipt_metadata ?? input.payment.receipt_metadata,
  );

  if (
    !isPaymentConfirmedForClientNotice({
      status: payment.status ?? input.payment.status,
      receipt_metadata: metadata,
    })
  ) {
    return { sent: false, skipped: "not_confirmed" };
  }

  if (wasPaymentNotificationSent(metadata)) {
    return { sent: false, skipped: "already_sent" };
  }

  const conversationId = await resolveConversationIdForPayment(supabase, {
    conversationId:
      input.conversationId ??
      payment.conversation_id ??
      input.payment.conversation_id,
    clientId: payment.client_id ?? input.payment.client_id,
  });

  if (!conversationId) {
    console.warn("[CRM_PAYMENTS] confirmation_missing_conversation", {
      paymentId: payment.id,
    });
    return { sent: false, skipped: "missing_conversation" };
  }

  try {
    const { data: conversation } = await supabase
      .from("conversations")
      .select("organization_id")
      .eq("id", conversationId)
      .maybeSingle<{ organization_id: string | null }>();

    const organizationId =
      conversation?.organization_id || payment.organization_id;
    const settings = await getCrmSettings(supabase, payment.organization_id);
    const message = buildPaymentSuccessMessage({
      template: settings.payment_success_message,
      paymentDate: payment.payment_date ?? input.payment.payment_date,
    });
    const now = new Date().toISOString();
    const saved = await persistOutboundMessage(supabase, {
      organizationId,
      conversationId,
      content: message,
      senderType: "bot",
      sentBy: "Bot IA",
      metadata: {
        crm_payment_id: payment.id,
        payment_loaded_notice: true,
      },
    });

    await patchPaymentReceiptMetadata(supabase, payment.id, {
      payment_loaded_notified_at: now,
      payment_loaded_notified_message_id: saved.id,
      payment_loaded_notification_error: null,
    });

    console.info("[CRM_PAYMENTS] client_confirmation_sent", {
      paymentId: payment.id,
      conversationId,
      messageId: saved.id,
    });

    return { sent: true, skipped: null, messageId: Number(saved.id) };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "No se pudo notificar al cliente";
    console.error("[CRM_PAYMENTS] client_confirmation_failed", {
      paymentId: payment.id,
      conversationId,
      error: message,
    });
    try {
      await patchPaymentReceiptMetadata(supabase, payment.id, {
        payment_loaded_notification_error: message,
        payment_loaded_notification_error_at: new Date().toISOString(),
      });
    } catch (metaError) {
      console.warn("[CRM_PAYMENTS] confirmation_error_metadata_failed", {
        paymentId: payment.id,
        error:
          metaError instanceof Error ? metaError.message : String(metaError),
      });
    }
    return { sent: false, skipped: "send_failed", error: message };
  }
};
