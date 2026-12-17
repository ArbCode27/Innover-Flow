import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  StatementReadError,
  analyzeStatement,
  matrixFromDelimitedText,
  selectStatementBank,
  type StatementBankProfile,
  type StatementCatalogAccount,
  type StatementPoolPayment,
} from "./bank-statement.ts";

const norte: StatementBankProfile = {
  id: "bank-norte",
  name: "Banco Norte",
  aliases: ["bancanorte"],
  readMode: "encabezado",
  requiresAccountNumber: true,
};

const sur: StatementBankProfile = {
  id: "bank-sur",
  name: "Banco Sur",
  aliases: ["bancosur", "bancaosur"],
  readMode: "solo_tabla",
  requiresAccountNumber: false,
};

const norteAccount: StatementCatalogAccount = {
  id: "cuenta-norte",
  bank: "Banco Norte",
  accountNumber: "0102-9876-5432-1098-7654",
};

const payment = (
  patch: Partial<StatementPoolPayment> & Pick<StatementPoolPayment, "id" | "reference">,
): StatementPoolPayment => ({
  clientName: "Cliente",
  amount: 100,
  bank: "Banco Norte",
  status: "EN_PROCESO",
  conciliado: false,
  legacyReported: false,
  readyToConciliate: true,
  ...patch,
});

const headerDocument = `Institución: Banca Norte
Número de cuenta: 01029876543210987654
Período: 01/12/2026 al 03/12/2026
Saldo inicial: 1.000,00
Total créditos: 2 operaciones 250,50
Total débitos: 1 operaciones 40,00
Saldo final: 1.210,50
Fecha;Referencia;Descripción;Débito;Crédito;Saldo
01/12/2026;'123456789012;Pago del mes;0;100,00;1.100,00
02/12/2026;000987654321;Abono extra;0;150.5;1.250,50
02/12/2026;555555555555;Retiro en caja;40,00;0;1.210,50
Saldo Inicial;;;;;1.000,00
Saldo Final;;;;;1.210,50`;

describe("estado de cuenta", () => {
  it("lee un banco de encabezado por alias, cuenta, período y créditos", () => {
    const preview = analyzeStatement({
      text: headerDocument,
      bank: norte,
      paymentFrom: "2026-12-01",
      paymentTo: "2026-12-03",
      accounts: [norteAccount],
      payments: [
        payment({
          id: "pago-1",
          clientName: "Ana Rojas",
          reference: "123456789012",
          amount: 100,
        }),
        payment({
          id: "pago-2",
          clientName: "Luis Peña",
          reference: "987654321",
          amount: 150.5,
        }),
        payment({
          id: "rechazado",
          reference: "123456789012",
          status: "RECHAZADO",
          readyToConciliate: false,
        }),
        payment({
          id: "duplicado",
          reference: "987654321",
          status: "DUPLICADO",
          readyToConciliate: false,
        }),
      ],
    });

    assert.equal(preview.blockReason, null);
    assert.equal(preview.canReconcile, true);
    assert.equal(preview.account?.id, "cuenta-norte");
    assert.equal(preview.account?.accountNumber, "01029876543210987654");
    assert.equal(preview.header.periodFrom, "2026-12-01");
    assert.equal(preview.header.periodTo, "2026-12-03");
    assert.deepEqual(
      preview.ready.map((item) => item.paymentId),
      ["pago-1", "pago-2"],
    );
    assert.equal(preview.held.length, 0);
    assert.equal(
      preview.missing.some((item) => item.reference === "555555555555"),
      false,
    );
    assert.equal(preview.warnings.length, 0);
  });

  it("rechaza el documento de otro banco", () => {
    assert.throws(
      () =>
        analyzeStatement({
          text: headerDocument.replace("Banca Norte", "Banco Austral"),
          bank: norte,
          paymentFrom: "2026-12-01",
          paymentTo: "2026-12-03",
          accounts: [norteAccount],
          payments: [],
        }),
      (error: unknown) =>
        error instanceof StatementReadError &&
        error.message === "El documento no corresponde a Banco Norte",
    );
  });

  it("rechaza un banco que no está en el catálogo verificable", () => {
    assert.equal(selectStatementBank([norte, sur], "bank-sur")?.name, "Banco Sur");
    assert.equal(selectStatementBank([norte], "Banco Sur"), null);
    assert.equal(selectStatementBank([norte], "banco-que-no-existe"), null);
  });

  it("lee solo tabla con el rango del asesor, apóstrofe y saldos", () => {
    const text = `Fecha\tReferencia\tDescripción\tDébito\tCrédito\tSaldo
Saldo Inicial\t\t\t\t\t500,00
01/12/2026\t'00823999111\tPago servicio\t\t80,00\t580,00
02/12/2026\t445566778899\tNota\t10,00\t\t570,00
Saldo Final\t\t\t\t\t570,00`;
    const preview = analyzeStatement({
      text,
      bank: sur,
      paymentFrom: "2026-12-01",
      paymentTo: "2026-12-02",
      accounts: [
        {
          id: "cuenta-sur",
          bank: "Banco Sur",
          accountNumber: "01340000000000001234",
        },
      ],
      payments: [
        payment({
          id: "pago-sur",
          bank: "Banco Sur",
          clientName: "Marta Díaz",
          reference: "823999111",
          amount: 80,
        }),
      ],
    });

    assert.equal(preview.canReconcile, true);
    assert.equal(preview.header.periodFrom, "2026-12-01");
    assert.equal(preview.header.openingBalance, 500);
    assert.equal(preview.header.closingBalance, 570);
    assert.equal(preview.ready[0]?.paymentId, "pago-sur");
    assert.equal(preview.ready[0]?.reference, "00823999111");
    assert.equal(preview.warnings.length, 0);
  });

  it("bloquea si hay varias cuentas activas y el archivo no trae número", () => {
    const preview = analyzeStatement({
      text: `Fecha,Referencia,Concepto,Egreso,Ingreso,Balance
01/12/2026,123456789,Pago,0,25.00,25.00`,
      bank: { ...sur, requiresAccountNumber: false },
      paymentFrom: "2026-12-01",
      paymentTo: "2026-12-01",
      accounts: [
        { id: "a", bank: "Banco Sur", accountNumber: "01340000000000001234" },
        { id: "b", bank: "Banco Sur", accountNumber: "01340000000000009999" },
      ],
      payments: [
        payment({
          id: "pago",
          bank: "Banco Sur",
          reference: "123456789",
          amount: 25,
        }),
      ],
    });

    assert.equal(preview.canReconcile, false);
    assert.match(preview.blockReason || "", /2 cuentas activas/);
    assert.equal(preview.ready.length, 0);
  });

  it("desempata por monto, separa ambiguos y aparta conciliados", () => {
    const preview = analyzeStatement({
      rows: matrixFromDelimitedText(`Fecha;Referencia;Detalle;Cargo;Abono;Saldo
01/12/2026;123456789012;Uno;0;100,00;100
01/12/2026;777777777777;Dos;0;40,00;140
01/12/2026;888888888888;Tres;0;15,00;155
01/12/2026;888888888888;Tres repetido;0;15,00;170
01/12/2026;666666666666;Ya aplicado;0;9,00;179`),
      bank: { ...norte, readMode: "solo_tabla", requiresAccountNumber: false },
      paymentFrom: "2026-12-01",
      paymentTo: "2026-12-01",
      accounts: [norteAccount],
      payments: [
        payment({ id: "corto", reference: "123456789012", amount: 100 }),
        payment({ id: "otro-monto", reference: "000123456789012", amount: 999 }),
        payment({
          id: "ambiguo-a",
          clientName: "Ana",
          reference: "777777777777",
          amount: 40,
        }),
        payment({
          id: "ambiguo-b",
          clientName: "Benito",
          reference: "777777777777",
          amount: 40,
        }),
        payment({
          id: "repetido",
          clientName: "Carla",
          reference: "888888888888",
          amount: 15,
        }),
        payment({
          id: "viejo",
          clientName: "Diego",
          reference: "666666666666",
          amount: 9,
          conciliado: true,
          readyToConciliate: false,
        }),
      ],
    });

    assert.deepEqual(
      preview.ready.map((item) => item.paymentId),
      ["corto"],
    );
    const ambiguous = preview.held.filter((item) => item.reason === "ambiguous");
    assert.equal(ambiguous.length, 3);
    assert.deepEqual(ambiguous[0]?.clients.sort(), ["Ana", "Benito"]);
    assert.equal(
      preview.held.filter((item) => item.reason === "conciliado").length,
      1,
    );
  });

  it("deja en espera el pago ya conciliado y el registro legado", () => {
    const preview = analyzeStatement({
      text: `Fecha,Referencia,Descripcion,Debito,Credito,Saldo
01/12/2026,111111111111,Aplicado,0,10,10
01/12/2026,222222222222,Legado,0,20,30`,
      bank: { ...sur, readMode: "solo_tabla" },
      paymentFrom: "2026-12-01",
      paymentTo: "2026-12-01",
      accounts: [
        { id: "cuenta-sur", bank: "Banco Sur", accountNumber: "01340000000000001234" },
      ],
      payments: [
        payment({
          id: "ya",
          bank: "Banco Sur",
          clientName: "Ya Conciliado",
          reference: "111111111111",
          amount: 10,
          conciliado: true,
          readyToConciliate: false,
        }),
        payment({
          id: "legado",
          bank: "Banco Sur",
          clientName: "Registro Viejo",
          reference: "222222222222",
          amount: 20,
          legacyReported: true,
          readyToConciliate: false,
        }),
      ],
    });

    assert.equal(preview.canReconcile, false);
    assert.equal(preview.ready.length, 0);
    assert.deepEqual(
      preview.held.map((item) => item.reason).sort(),
      ["conciliado", "sin_registrar"],
    );
  });

  it("bloquea si los créditos no cuadran y solo advierte si falla el saldo", () => {
    const brokenCredits = headerDocument.replace(
      "Total créditos: 2 operaciones 250,50",
      "Total créditos: 1 operaciones 100,00",
    );
    const blocked = analyzeStatement({
      text: brokenCredits,
      bank: norte,
      paymentFrom: "2026-12-01",
      paymentTo: "2026-12-03",
      accounts: [norteAccount],
      payments: [
        payment({ id: "pago-1", reference: "123456789012", amount: 100 }),
      ],
    });
    assert.equal(blocked.canReconcile, false);
    assert.match(blocked.blockReason || "", /no cuadran con el encabezado/);

    const brokenBalance = headerDocument.replace("Saldo final: 1.210,50", "Saldo final: 9,00");
    const warned = analyzeStatement({
      text: brokenBalance,
      bank: norte,
      paymentFrom: "2026-12-01",
      paymentTo: "2026-12-03",
      accounts: [norteAccount],
      payments: [
        payment({ id: "pago-1", reference: "123456789012", amount: 100 }),
        payment({ id: "pago-2", reference: "987654321", amount: 150.5 }),
      ],
    });
    assert.equal(warned.canReconcile, true);
    assert.match(warned.warnings[0] || "", /saldo final no cuadra/i);
  });

  it("une la descripción cuando parte la fila y acepta referencia por sufijo", () => {
    const rows = [
      ["Fecha", "Ref", "Detalle", "Egresos", "Ingresos", "Saldo"],
      ["01/12/2026", "00004567890123", "Pago", "de", "servicio", "0", "70,00", "70"],
    ];
    const preview = analyzeStatement({
      rows,
      bank: { ...sur, readMode: "solo_tabla" },
      paymentFrom: "2026-12-01",
      paymentTo: "2026-12-01",
      accounts: [
        { id: "cuenta-sur", bank: "Banco Sur", accountNumber: "01340000000000001234" },
      ],
      payments: [
        payment({
          id: "sufijo",
          bank: "Banco Sur",
          reference: "4567890123",
          amount: 70,
        }),
      ],
    });
    assert.equal(preview.ready[0]?.paymentId, "sufijo");
    assert.equal(preview.ready[0]?.amount, 70);
  });

  it("no marca listo un sufijo cuyo monto no cuadra", () => {
    const rows = [
      ["Fecha", "Ref", "Detalle", "Egresos", "Ingresos", "Saldo"],
      ["01/12/2026", "00004567890123", "Pago de servicio", "0", "70,00", "70"],
    ];
    const preview = analyzeStatement({
      rows,
      bank: { ...sur, readMode: "solo_tabla" },
      paymentFrom: "2026-12-01",
      paymentTo: "2026-12-01",
      accounts: [
        { id: "cuenta-sur", bank: "Banco Sur", accountNumber: "01340000000000001234" },
      ],
      payments: [
        payment({
          id: "sufijo",
          bank: "Banco Sur",
          reference: "4567890123",
          amount: 10,
        }),
      ],
    });
    assert.equal(preview.ready.length, 0);
    assert.equal(preview.held[0]?.reason, "ambiguous");
    assert.equal(preview.canReconcile, false);
  });

  it("explica el período distinto y no deja conciliar", () => {
    assert.throws(
      () =>
        analyzeStatement({
          text: headerDocument,
          bank: norte,
          paymentFrom: "2026-12-02",
          paymentTo: "2026-12-03",
          accounts: [norteAccount],
          payments: [],
        }),
      (error: unknown) =>
        error instanceof StatementReadError &&
        /01\/12\/2026 al 03\/12\/2026/.test(error.message) &&
        /02\/12\/2026 al 03\/12\/2026/.test(error.message),
    );
  });

  it("pide la tabla de movimientos cuando no hay columnas de referencia y crédito", () => {
    assert.throws(
      () =>
        analyzeStatement({
          text: "Fecha;Monto\n01/12/2026;10",
          bank: sur,
          paymentFrom: "2026-12-01",
          paymentTo: "2026-12-01",
          accounts: [],
          payments: [],
        }),
      (error: unknown) =>
        error instanceof StatementReadError &&
        error.message === "El documento no trae la tabla de movimientos",
    );
  });
});
