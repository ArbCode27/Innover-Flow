import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseSaeSaldoActual,
  saeCreditBalance,
  saeHasOutstandingDebt,
  saeOutstandingDebt,
} from "./sae-saldo.ts";

describe("parseSaeSaldoActual", () => {
  it("lee el saldo a favor negativo de SAE", () => {
    assert.equal(parseSaeSaldoActual(-20), -20);
    assert.equal(parseSaeSaldoActual("-20,00"), -20);
    assert.equal(parseSaeSaldoActual("-20.00 USD"), -20);
  });
});

describe("saeOutstandingDebt", () => {
  it("convierte el crédito negativo en deuda cero", () => {
    assert.equal(saeOutstandingDebt(-20), 0);
    assert.equal(saeOutstandingDebt("-20,00 USD"), 0);
    assert.equal(saeOutstandingDebt(0), 0);
    assert.equal(saeOutstandingDebt(0.8), 0.8);
    assert.equal(saeOutstandingDebt(25.5), 25.5);
  });

  it("deja sin confirmar un saldo ilegible", () => {
    assert.equal(saeOutstandingDebt(null), null);
    assert.equal(saeOutstandingDebt("sin saldo"), null);
    assert.equal(saeHasOutstandingDebt(-20), false);
    assert.equal(saeHasOutstandingDebt(12.5), true);
  });
});

describe("saeCreditBalance", () => {
  it("lee el saldo a favor negativo como crédito positivo", () => {
    assert.equal(saeCreditBalance(-20), 20);
    assert.equal(saeCreditBalance("-20,00 USD"), 20);
    assert.equal(saeCreditBalance(0), 0);
    assert.equal(saeCreditBalance(12.5), 0);
    assert.equal(saeCreditBalance(null), null);
  });
});
