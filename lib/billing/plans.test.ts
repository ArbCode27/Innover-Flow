import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyCreditInteraction,
  isPlatformPaymentMethod,
  isPublicBillingPlanCode,
} from "./plans.ts";

test("clasifica texto, audio, imagen y comprobante", () => {
  assert.deepEqual(classifyCreditInteraction({ mediaType: null }), {
    interaction: "text",
    credits: 1,
  });
  assert.deepEqual(classifyCreditInteraction({ mediaType: "audio" }), {
    interaction: "audio",
    credits: 1,
  });
  assert.deepEqual(
    classifyCreditInteraction({ mediaType: "image", intent: "cedula_and_image" }),
    { interaction: "image", credits: 4 },
  );
  assert.deepEqual(
    classifyCreditInteraction({ mediaType: "image", intent: "receipt_image" }),
    { interaction: "receipt", credits: 6 },
  );
});

test("los pagos del plan aceptan Zelle, Binance y bolívares", () => {
  assert.equal(isPlatformPaymentMethod("zelle"), true);
  assert.equal(isPlatformPaymentMethod("binance"), true);
  assert.equal(isPlatformPaymentMethod("bolivares"), true);
  assert.equal(isPlatformPaymentMethod("paypal"), false);
});

test("el registro público solo acepta profesional y empresarial", () => {
  assert.equal(isPublicBillingPlanCode("profesional"), true);
  assert.equal(isPublicBillingPlanCode("empresarial"), true);
  assert.equal(isPublicBillingPlanCode("esencial"), false);
});
