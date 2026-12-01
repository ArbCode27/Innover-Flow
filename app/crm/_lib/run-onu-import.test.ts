import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  chunkOnuImportRows,
  formatOnuImportLog,
  ONU_IMPORT_BATCH_SIZE,
  splitOnuImportBatch,
} from "./run-onu-import.ts";

describe("chunkOnuImportRows", () => {
  it("parte todos los seriales en lotes y no se detiene en 200", () => {
    const rows = Array.from({ length: 3206 }, (_, index) => index + 1);
    const chunks = chunkOnuImportRows(rows);
    assert.equal(chunks.length, Math.ceil(3206 / ONU_IMPORT_BATCH_SIZE));
    assert.equal(chunks.flat().length, 3206);
    assert.ok(chunks.every((chunk) => chunk.length <= ONU_IMPORT_BATCH_SIZE));
    assert.equal(chunks[0]?.[0], 1);
    assert.equal(chunks.at(-1)?.at(-1), 3206);
  });
});

describe("splitOnuImportBatch", () => {
  const row = {
    row: 17,
    id: 41898,
    name: "AIRAM CASTILLO",
    cedula: "12300900",
    serial: "TDTC356D6210",
  };

  it("vuelve a enviar el serial cuando SmartOLT no respondió", () => {
    const split = splitOnuImportBatch(
      [row],
      [],
      [{ row: 17, name: row.name, message: "SmartOLT no respondió a tiempo.", retryable: true }],
      1,
    );
    assert.deepEqual(split.deferred, [row]);
    assert.equal(split.finalErrors.length, 0);
  });

  it("deja el error cuando SmartOLT confirma que el serial no existe", () => {
    const split = splitOnuImportBatch(
      [row],
      [],
      [{ row: 17, name: row.name, message: "SmartOLT no encontró ese serial." }],
      1,
    );
    assert.equal(split.deferred.length, 0);
    assert.equal(split.finalErrors.length, 1);
  });

  it("cierra el serial pendiente en la última vuelta", () => {
    const split = splitOnuImportBatch([row], [row], [], 3);
    assert.equal(split.deferred.length, 0);
    assert.equal(split.finalErrors[0]?.message, "SmartOLT no respondió a tiempo.");
  });
});

describe("formatOnuImportLog", () => {
  it("incluye el avance y todos los errores para copiarlos", () => {
    const log = formatOnuImportLog({
      message: "Listo. 2 seriales revisados.",
      linked: 1,
      updated: 0,
      activity: ["Lote 1 de 1: 1 vinculados y 0 actualizados."],
      errors: [{ row: 17, name: "AIRAM CASTILLO", message: "SmartOLT no encontró ese serial." }],
    });
    assert.match(log, /1 vinculados, 0 actualizados, 1 con error/);
    assert.match(log, /Lote 1 de 1: 1 vinculados y 0 actualizados/);
    assert.match(log, /Fila 17 · AIRAM CASTILLO: SmartOLT no encontró ese serial/);
  });
});
