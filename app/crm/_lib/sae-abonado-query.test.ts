import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { saeSearchQuery } from "./sae-abonado-query.ts";

describe("saeSearchQuery", () => {
  it("busca por cédula cuando el texto es numérico", () => {
    assert.deepEqual(saeSearchQuery("V-16.346.456"), { cedula: "16346456" });
  });

  it("busca por nombre cuando hay letras", () => {
    assert.deepEqual(saeSearchQuery("Sonia Ortega"), { nombre: "Sonia Ortega" });
  });

  it("no consulta si el texto es demasiado corto", () => {
    assert.equal(saeSearchQuery("so"), null);
    assert.equal(saeSearchQuery("123"), null);
  });
});
