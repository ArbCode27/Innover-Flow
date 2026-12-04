import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ONU_TEMPLATE_MAX_CLIENTS, sliceOnuTemplateClients } from "./onu-import.ts";

describe("sliceOnuTemplateClients", () => {
  it("parte el padrón en archivos de 500 clientes", () => {
    const clients = Array.from({ length: 1201 }, (_, index) => index + 1);
    const first = sliceOnuTemplateClients(clients, 1);
    const last = sliceOnuTemplateClients(clients, 99);
    assert.equal(ONU_TEMPLATE_MAX_CLIENTS, 500);
    assert.equal(first.parts, 3);
    assert.equal(first.clients.length, 500);
    assert.equal(first.clients[0], 1);
    assert.equal(last.part, 3);
    assert.equal(last.clients.length, 201);
    assert.equal(last.clients.at(-1), 1201);
  });
});
