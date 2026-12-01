import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isRetryableSmartOltStatus, readOnuFromPayload } from "./smartolt-onu.ts";

describe("readOnuFromPayload", () => {
  it("guarda el identificador que devuelve SmartOLT", () => {
    const onu = readOnuFromPayload(
      {
        status: true,
        onus: [{ unique_external_id: "olt-1", sn: "TDTC356D6210", name: "AIRAM CASTILLO" }],
      },
      "TDTC356D6210",
    );
    assert.equal(onu?.unique_external_id, "olt-1");
    assert.equal(onu?.sn, "TDTC356D6210");
    assert.equal(onu?.name, "AIRAM CASTILLO");
  });

  it("usa el serial de la respuesta cuando no viene el identificador externo", () => {
    const onu = readOnuFromPayload(
      { status: true, onus: [{ sn: "tdtc356d6210" }] },
      "TDTC356D6210",
    );
    assert.equal(onu?.unique_external_id, "TDTC356D6210");
  });

  it("acepta una ONU suelta y no inventa una cuando la lista está vacía", () => {
    const single = readOnuFromPayload(
      { status: true, onu: { sn: "XPON3459BC18" } },
      "XPON3459BC18",
    );
    assert.equal(single?.sn, "XPON3459BC18");
    assert.equal(readOnuFromPayload({ status: true, onus: [] }, "TDTC356D6210"), null);
  });
});

describe("isRetryableSmartOltStatus", () => {
  it("reintenta límite, tiempo de espera y errores del servidor", () => {
    assert.equal(isRetryableSmartOltStatus(429), true);
    assert.equal(isRetryableSmartOltStatus(503), true);
    assert.equal(isRetryableSmartOltStatus(404), false);
    assert.equal(isRetryableSmartOltStatus(200), false);
  });
});
