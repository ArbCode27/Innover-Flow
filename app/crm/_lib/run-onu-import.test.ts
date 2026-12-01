import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chunkOnuImportRows, ONU_IMPORT_BATCH_SIZE } from "./run-onu-import.ts";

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
