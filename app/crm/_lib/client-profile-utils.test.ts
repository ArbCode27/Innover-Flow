import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseClientEnvoicing } from "./client-profile-utils.ts";

describe("parseClientEnvoicing", () => {
  it("convierte un saldo SAE negativo en deuda cero y crédito a favor", () => {
    const parsed = parseClientEnvoicing(
      JSON.stringify({
        source: "sae",
        debt: -20,
        hasDebt: true,
      }),
    );

    assert.equal(parsed?.debt, 0);
    assert.equal(parsed?.hasDebt, false);
    assert.equal(parsed?.credit, 20);
  });

  it("conserva el crédito persistido cuando la deuda ya está en cero", () => {
    const parsed = parseClientEnvoicing(
      JSON.stringify({
        source: "sae",
        debt: 0,
        hasDebt: false,
        credit: 20,
      }),
    );

    assert.equal(parsed?.debt, 0);
    assert.equal(parsed?.hasDebt, false);
    assert.equal(parsed?.credit, 20);
  });

  it("mantiene una deuda positiva de Wispro o SAE", () => {
    const parsed = parseClientEnvoicing(
      JSON.stringify({
        source: "wispro",
        debt: 12.5,
        hasDebt: true,
      }),
    );

    assert.equal(parsed?.debt, 12.5);
    assert.equal(parsed?.hasDebt, true);
    assert.equal(parsed?.credit, 0);
  });
});
