import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canDisablePaymentPromise,
  canShowSaeOnuChatControls,
  chunkOnuIds,
  evaluatePromiseCoverage,
  formatPromiseRemaining,
  isOnuAdministrativelyActive,
  promiseRemainingIsUrgent,
  decidePromiseExpiry,
  expiredPromisesNotice,
  isPromiseExpired,
  settlePromiseAfterSmartOltError,
  shouldStartPromiseOnRegister,
  summarizeBulkTask,
} from "./payment-promise.ts";

describe("evaluatePromiseCoverage", () => {
  it("25 USD cubre una mensualidad de 25", () => {
    const decision = evaluatePromiseCoverage({
      amountUsd: 25,
      monthlyAmount: 25,
    });
    assert.equal(decision.outcome, "covered");
    assert.equal(decision.reason, null);
  });

  it("3600 Bs con tasa 144 cubren 25 USD", () => {
    const decision = evaluatePromiseCoverage({
      amountBs: 3600,
      rate: 144,
      monthlyAmount: 25,
    });
    assert.equal(decision.outcome, "covered");
    assert.equal(decision.comparableAmount, 25);
  });

  it("3600 Bs sin tasa no cubren 25 USD", () => {
    const decision = evaluatePromiseCoverage({
      amountBs: 3600,
      monthlyAmount: 25,
    });
    assert.equal(decision.outcome, "skipped");
    assert.equal(decision.reason, "sin_tasa");
    assert.equal(decision.createRow, false);
  });

  it("un pago menor no cubre", () => {
    const decision = evaluatePromiseCoverage({
      amountUsd: 10,
      monthlyAmount: 25,
    });
    assert.equal(decision.outcome, "skipped");
    assert.equal(decision.reason, "pago_menor_a_mensualidad");
    assert.equal(decision.createRow, false);
  });

  it("sin mensualidad no se otorga", () => {
    const decision = evaluatePromiseCoverage({
      amountUsd: 25,
      monthlyAmount: null,
    });
    assert.equal(decision.outcome, "skipped");
    assert.equal(decision.reason, "sin_mensualidad");
    assert.equal(decision.createRow, false);
  });
});

describe("shouldStartPromiseOnRegister", () => {
  const complete = {
    status: "EN_PROCESO",
    amount: 25,
    cedula: "12345678",
    bank: "Banesco",
    transaction_code: "998877",
    client_name: "Ana Pérez",
  };

  it("arranca cuando el pago SAE queda completo en el CRM", () => {
    assert.equal(shouldStartPromiseOnRegister(complete), true);
  });

  it("no arranca con un comprobante incompleto o de Wispro", () => {
    assert.equal(
      shouldStartPromiseOnRegister({ ...complete, status: "RECIBIDO" }),
      false,
    );
    assert.equal(
      shouldStartPromiseOnRegister({ ...complete, wispro_client_id: "w-1" }),
      false,
    );
    assert.equal(
      shouldStartPromiseOnRegister({ ...complete, transaction_code: "" }),
      false,
    );
  });
});

describe("chunkOnuIds", () => {
  it("2001 ids distintos producen dos chunks de 2000 y 1", () => {
    const ids = Array.from({ length: 2001 }, (_, index) => `onu-${index}`);
    const chunks = chunkOnuIds(ids);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0]?.length, 2000);
    assert.equal(chunks[1]?.length, 1);
  });
});

describe("summarizeBulkTask", () => {
  it("una ONU queued y otra failed no se marca toda como succeeded", () => {
    const summary = summarizeBulkTask([
      { status: "queued" },
      { status: "failed" },
    ]);
    assert.equal(summary.succeeded, false);
    assert.notEqual(summary.outcome, "succeeded");
  });
});

describe("formatPromiseRemaining", () => {
  const expiresAt = "2026-01-02T12:00:00.000Z";

  it("muestra horas y minutos en activa, parcial y encolada", () => {
    const now = Date.parse("2026-01-02T07:30:00.000Z");
    assert.equal(formatPromiseRemaining(expiresAt, now, "active"), "4h 30m");
    assert.equal(formatPromiseRemaining(expiresAt, now, "partial"), "4h 30m");
    assert.equal(formatPromiseRemaining(expiresAt, now, "pending_enable"), "4h 30m");
  });

  it("oculta el tiempo cuando el servicio ya no está en ventana", () => {
    const now = Date.parse("2026-01-02T07:30:00.000Z");
    assert.equal(formatPromiseRemaining(expiresAt, now, "failed"), null);
    assert.equal(formatPromiseRemaining(expiresAt, now, "kept_enabled"), null);
    assert.equal(formatPromiseRemaining(expiresAt, now, "cancelled"), null);
  });

  it("muestra vencida cuando el estado ya es expired", () => {
    const now = Date.parse("2026-01-02T07:30:00.000Z");
    assert.equal(formatPromiseRemaining(expiresAt, now, "expired"), "Vencida");
  });

  it("marca vencida cuando la ventana ya pasó", () => {
    const now = Date.parse("2026-01-02T12:00:00.000Z");
    assert.equal(formatPromiseRemaining(expiresAt, now, "active"), "Vencida");
  });
});

describe("promiseRemainingIsUrgent", () => {
  const expiresAt = "2026-01-02T12:00:00.000Z";

  it("es urgente solo si faltan menos de 6 horas", () => {
    const fiveHours = Date.parse("2026-01-02T07:00:00.000Z");
    const sixHours = Date.parse("2026-01-02T06:00:00.000Z");
    assert.equal(promiseRemainingIsUrgent(expiresAt, fiveHours, "active"), true);
    assert.equal(promiseRemainingIsUrgent(expiresAt, fiveHours, "pending_enable"), true);
    assert.equal(promiseRemainingIsUrgent(expiresAt, sixHours, "active"), false);
    assert.equal(promiseRemainingIsUrgent(expiresAt, fiveHours, "failed"), false);
  });
});

describe("canDisablePaymentPromise", () => {
  it("permite cortar servicios encolados o habilitados", () => {
    assert.equal(canDisablePaymentPromise("pending_enable"), true);
    assert.equal(canDisablePaymentPromise("active"), true);
    assert.equal(canDisablePaymentPromise("partial"), true);
    assert.equal(canDisablePaymentPromise("kept_enabled"), true);
    assert.equal(canDisablePaymentPromise("expired"), true);
    assert.equal(canDisablePaymentPromise("failed"), false);
    assert.equal(canDisablePaymentPromise("cancelled"), false);
  });
});

describe("isOnuAdministrativelyActive", () => {
  it("trata Online, Offline y sin estado como ONU activa", () => {
    assert.equal(isOnuAdministrativelyActive("Online"), true);
    assert.equal(isOnuAdministrativelyActive("Offline"), true);
    assert.equal(isOnuAdministrativelyActive("LOS"), true);
    assert.equal(isOnuAdministrativelyActive(null), true);
  });

  it("marca Disabled como ONU inhabilitada", () => {
    assert.equal(isOnuAdministrativelyActive("Disabled"), false);
    assert.equal(isOnuAdministrativelyActive("Inhabilitada"), false);
  });
});

describe("canShowSaeOnuChatControls", () => {
  it("pide cliente SAE y al menos una ONU", () => {
    assert.equal(canShowSaeOnuChatControls({ saeLinked: true, onuCount: 1 }), true);
    assert.equal(canShowSaeOnuChatControls({ saeLinked: true, onuCount: 0 }), false);
    assert.equal(canShowSaeOnuChatControls({ saeLinked: false, onuCount: 1 }), false);
  });
});

describe("settlePromiseAfterSmartOltError", () => {
  it("devuelve la promesa failed sin deshacer la conciliación", () => {
    const settled = settlePromiseAfterSmartOltError({
      errorCode: "timeout",
      error: "La OLT no respondió",
    });
    assert.equal(settled.conciliado, true);
    assert.equal(settled.rollbackConciliation, false);
    assert.equal(settled.promise.outcome, "failed");
    assert.equal(settled.promise.reason, "onu_enable_failed");
  });
});

describe("decidePromiseExpiry", () => {
  it("mantiene el servicio con deuda cancelada o saldo de hasta 0.80", () => {
    assert.equal(decidePromiseExpiry(0), "keep_enabled");
    assert.equal(decidePromiseExpiry(0.8), "keep_enabled");
    assert.equal(decidePromiseExpiry("0.80"), "keep_enabled");
    assert.equal(decidePromiseExpiry(-1.5), "keep_enabled");
    assert.equal(decidePromiseExpiry(-20), "keep_enabled");
    assert.equal(decidePromiseExpiry("-20,00"), "keep_enabled");
    assert.equal(decidePromiseExpiry("-20,00 USD"), "keep_enabled");
  });

  it("inhabilita cuando el saldo restante supera 0.80", () => {
    assert.equal(decidePromiseExpiry(0.81), "disable");
    assert.equal(decidePromiseExpiry(25), "disable");
  });

  it("no decide el corte si el saldo no está confirmado", () => {
    assert.equal(decidePromiseExpiry(null), "unconfirmed");
    assert.equal(decidePromiseExpiry(undefined), "unconfirmed");
    assert.equal(decidePromiseExpiry(Number.NaN), "unconfirmed");
    assert.equal(decidePromiseExpiry("sin saldo"), "unconfirmed");
  });
});

describe("expiredPromisesNotice", () => {
  it("arma el aviso según la cantidad de promesas vencidas", () => {
    assert.equal(expiredPromisesNotice(0), null);
    assert.equal(
      expiredPromisesNotice(1),
      "Hay 1 promesa de pago vencida. Revísala para confirmar si el cliente pagó o si hay que cortar el servicio.",
    );
    assert.equal(
      expiredPromisesNotice(3),
      "Hay 3 promesas de pago vencidas. Revísalas para confirmar si los clientes pagaron o si hay que cortar el servicio.",
    );
  });
});

describe("isPromiseExpired", () => {
  const expiresAt = "2026-01-02T12:00:00.000Z";

  it("marca vencida si el estado es expired o la ventana ya pasó", () => {
    const before = Date.parse("2026-01-02T07:30:00.000Z");
    const after = Date.parse("2026-01-02T12:00:00.000Z");
    assert.equal(isPromiseExpired(expiresAt, before, "expired"), true);
    assert.equal(isPromiseExpired(expiresAt, after, "active"), true);
    assert.equal(isPromiseExpired(expiresAt, before, "active"), false);
    assert.equal(isPromiseExpired(expiresAt, after, "failed"), false);
  });
});
