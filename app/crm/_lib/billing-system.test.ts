import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  resolveBillingSystem,
  resolvePaymentBillingSystem,
} from "./billing-system.ts";

const both = { wispro: true, sae: true };

describe("resolveBillingSystem", () => {
  it("usa Wispro cuando el cliente está vinculado y Wispro está conectado", () => {
    assert.equal(
      resolveBillingSystem({
        wisproId: "w-1",
        saeAbonadoId: "s-1",
        connections: both,
      }),
      "wispro",
    );
  });

  it("usa SAE cuando no hay Wispro y el abonado está vinculado", () => {
    assert.equal(
      resolveBillingSystem({
        wisproId: null,
        saeAbonadoId: "s-1",
        connections: both,
      }),
      "sae",
    );
  });

  it("pide elegir cuando no hay vínculo y los dos sistemas están conectados", () => {
    assert.equal(
      resolveBillingSystem({ wisproId: null, saeAbonadoId: null, connections: both }),
      null,
    );
    assert.equal(
      resolveBillingSystem({
        wisproId: null,
        saeAbonadoId: null,
        connections: both,
        preference: "sae",
      }),
      "sae",
    );
  });

  it("deja un solo ambiente cuando la organización tiene un sistema", () => {
    assert.equal(
      resolveBillingSystem({
        connections: { wispro: true, sae: false },
      }),
      "wispro",
    );
    assert.equal(
      resolveBillingSystem({
        connections: { wispro: false, sae: true },
      }),
      "sae",
    );
  });

  it("bloquea cuando no hay facturación conectada", () => {
    assert.equal(
      resolveBillingSystem({
        wisproId: "w-1",
        connections: { wispro: false, sae: false },
      }),
      null,
    );
  });
});

describe("resolvePaymentBillingSystem", () => {
  it("respeta el cliente de Wispro guardado en el pago", () => {
    assert.equal(
      resolvePaymentBillingSystem({ wisproClientId: "w-1", connections: both }),
      "wispro",
    );
    assert.equal(
      resolvePaymentBillingSystem({
        wisproClientId: "w-1",
        connections: { wispro: false, sae: true },
      }),
      null,
    );
  });

  it("usa SAE cuando el pago no tiene cliente de Wispro", () => {
    assert.equal(
      resolvePaymentBillingSystem({ wisproClientId: null, connections: both }),
      "sae",
    );
  });
});
