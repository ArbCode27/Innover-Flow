import assert from "node:assert/strict";
import test from "node:test";
import { classifyCreditInteraction, isPublicBillingPlanCode } from "./plans.ts";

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

test("el registro público solo acepta profesional y empresarial", () => {
  assert.equal(isPublicBillingPlanCode("profesional"), true);
  assert.equal(isPublicBillingPlanCode("empresarial"), true);
  assert.equal(isPublicBillingPlanCode("esencial"), false);
});
