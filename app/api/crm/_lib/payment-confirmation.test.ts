import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isPaymentConfirmedForClientNotice,
  wasPaymentNotificationSent,
} from "../../../crm/_lib/payment-confirmation-rules.ts";
import { paymentConfirmationGapMessage } from "../../../crm/_lib/payment-success-message.ts";

describe("confirmación de pago al cliente", () => {
  it("detecta un aviso ya enviado", () => {
    assert.equal(
      wasPaymentNotificationSent({
        payment_loaded_notified_at: "2026-12-17T12:00:00.000Z",
      }),
      true,
    );
    assert.equal(wasPaymentNotificationSent({}), false);
    assert.equal(
      wasPaymentNotificationSent({ payment_loaded_notified_at: "  " }),
      false,
    );
    assert.equal(wasPaymentNotificationSent(null), false);
  });

  it("confirma solo un pago aprobado o conciliado en SAE", () => {
    assert.equal(
      isPaymentConfirmedForClientNotice({ status: "APROBADO" }),
      true,
    );
    assert.equal(
      isPaymentConfirmedForClientNotice({
        status: "EN_PROCESO",
        receipt_metadata: { sae_conciliado_at: "2026-12-17T12:00:00.000Z" },
      }),
      true,
    );
    assert.equal(
      isPaymentConfirmedForClientNotice({
        status: "EN_PROCESO",
        receipt_metadata: { sae_conciliado_error: "SAE rechazó la referencia" },
      }),
      false,
    );
    assert.equal(
      isPaymentConfirmedForClientNotice({ status: "RECHAZADO" }),
      false,
    );
  });

  it("solo avisa al asesor si el mensaje no pudo salir", () => {
    assert.equal(paymentConfirmationGapMessage("already_sent"), null);
    assert.equal(paymentConfirmationGapMessage("not_confirmed"), null);
    assert.equal(paymentConfirmationGapMessage("disabled"), null);
    assert.match(
      paymentConfirmationGapMessage("missing_conversation") || "",
      /chat/,
    );
    assert.match(paymentConfirmationGapMessage("send_failed") || "", /enviar/);
  });
});
