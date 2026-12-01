import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isSaeAccountPublished,
  toSaeAppPaymentMethod,
  type SaeBankAccount,
} from "./sae-account-payments.ts";

const account = (patch: Partial<SaeBankAccount> = {}): SaeBankAccount => ({
  id: "acc-1",
  organization_id: "org-1",
  id_cuba: "12",
  banco: "BANCO DE VENEZUELA",
  numero_cuenta: "01020123456789012345",
  receptor_bank: "Venezuela",
  is_active: true,
  sort_order: 0,
  synced_at: "2026-12-01T12:00:00.000Z",
  updated_at: "2026-12-01T12:00:00.000Z",
  app_method: null,
  phone: null,
  document: null,
  holder_name: null,
  notes: null,
  ...patch,
});

describe("sae account payments", () => {
  it("keeps an imported bank unpublished until a use is chosen", () => {
    assert.equal(isSaeAccountPublished(account()), false);
    assert.equal(toSaeAppPaymentMethod(account()), null);
  });

  it("publishes a transfer with the SAE account number", () => {
    const method = toSaeAppPaymentMethod(
      account({ app_method: "transferencia" }),
    );
    assert.equal(method?.method_key, "transferencia");
    assert.equal(method?.title, "Transferencia · Venezuela");
    assert.equal(
      method?.fields.find((field) => field.label === "Número de cuenta")?.value,
      "01020123456789012345",
    );
  });

  it("requires phone, document and holder before publishing pago movil", () => {
    const draft = account({
      app_method: "pago_movil",
      phone: "04121234567",
    });
    assert.equal(isSaeAccountPublished(draft), false);

    const method = toSaeAppPaymentMethod(
      account({
        app_method: "pago_movil",
        phone: "04121234567",
        document: "J-12345678-9",
        holder_name: "Innover C.A.",
        notes: "Reportar el número de referencia",
      }),
    );
    assert.equal(method?.method_key, "pago_movil");
    assert.equal(
      method?.fields.find((field) => field.label === "Teléfono")?.value,
      "04121234567",
    );
    assert.equal(
      method?.fields.find((field) => field.label === "Cédula / RIF")?.value,
      "J-12345678-9",
    );
    assert.equal(
      method?.fields.some((field) => field.label === "Número de cuenta"),
      false,
    );
  });
});
