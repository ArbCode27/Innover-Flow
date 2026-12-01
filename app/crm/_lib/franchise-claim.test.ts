import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatFranchiseClaimMessage,
  readFranchiseClaimCounts,
} from "./franchise-claim.ts";

describe("franchise claim", () => {
  it("lee la fila que devuelve la función de base de datos", () => {
    assert.deepEqual(
      readFranchiseClaimCounts([{ moved: 4, merged: "2", skipped: 0 }]),
      { moved: 4, merged: 2, skipped: 0 },
    );
  });

  it("deja los conteos en cero cuando la función no devolvió filas", () => {
    assert.deepEqual(readFranchiseClaimCounts([]), { moved: 0, merged: 0, skipped: 0 });
    assert.deepEqual(readFranchiseClaimCounts(null), { moved: 0, merged: 0, skipped: 0 });
  });

  it("arma el aviso con los clientes que pasaron, se unieron o se omitieron", () => {
    assert.equal(formatFranchiseClaimMessage("Franquicia creada", { moved: 0, merged: 0, skipped: 0 }), "Franquicia creada");
    assert.equal(
      formatFranchiseClaimMessage("Franquicia creada", { moved: 1, merged: 0, skipped: 0 }),
      "Franquicia creada. 1 cliente pasó a la franquicia.",
    );
    assert.equal(
      formatFranchiseClaimMessage("Franquicia actualizada", { moved: 3, merged: 2, skipped: 1 }),
      "Franquicia actualizada. 3 clientes pasaron a la franquicia. 2 fichas se unieron con las que ya estaban en la franquicia. 1 cliente se omitió porque coincidía con fichas distintas.",
    );
  });
});
