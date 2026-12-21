import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSaeBillingSnapshot,
  planFromSaeServices,
  serializeSaeBillingForDb,
} from "./sae-billing-snapshot.ts";

describe("planFromSaeServices", () => {
  it("prefers active services", () => {
    assert.equal(
      planFromSaeServices([
        { nombreServicio: "BASICO 100", estadoServicio: "INACTIVO" },
        { nombreServicio: "BASICO 200", estadoServicio: "ACTIVO" },
      ]),
      "BASICO 200",
    );
  });
});

describe("buildSaeBillingSnapshot", () => {
  it("maps detalle, saldo and servicios into the app billing shape", () => {
    const snapshot = buildSaeBillingSnapshot({
      abonadoId: "CONTEE2264CEC0856614",
      abonado: {
        abonadoId: "CONTEE2264CEC0856614",
        nroContrato: "CU001090",
        cedula: "16811546",
        estadoContrato: "ACTIVO",
        direccionServicio: "URDANETA - MIRANDA",
        franquiciaNombre: "CUA",
        datosContacto: { telefonoMovil: "584121234567" },
      },
      saldo: {
        saldoActual: 25.5,
        suscripcion: 30,
        montoPendienteConciliar: 0,
        fechaCorte: "2026-04-01T00:00:00Z",
        ultimoPago: { fecha: "2026-03-01", monto: 30, referencia: "REF1" },
      },
      servicios: [
        {
          contratoServicioId: "CONTSER1",
          servicioId: "SVC1",
          nombreServicio: "BASICO 200",
          categoriaServicio: "INT FTTH",
          estadoServicio: "ACTIVO",
          cantidad: 1,
          costo: 25.86,
          iva: 16,
        },
      ],
      calculatedAt: "2026-04-03T12:00:00.000Z",
    });

    assert.equal(snapshot.source, "sae");
    assert.equal(snapshot.debt, 25.5);
    assert.equal(snapshot.hasDebt, true);
    assert.equal(snapshot.accountStatus, "Con deuda");
    assert.equal(snapshot.serviceSuspended, false);
    assert.equal(snapshot.contractId, "CU001090");
    assert.equal(snapshot.contractState, "ACTIVO");
    assert.equal(snapshot.contractStateLabel, "Activo");
    assert.equal(snapshot.planName, "BASICO 200");
    assert.equal(snapshot.zone, "URDANETA - MIRANDA");
    assert.equal(snapshot.phone, "584121234567");
    assert.equal(snapshot.fechaCorte, "2026-04-01T00:00:00Z");
    assert.equal(snapshot.sae.abonadoId, "CONTEE2264CEC0856614");
    assert.equal(snapshot.sae.servicios[0]?.nombreServicio, "BASICO 200");
  });

  it("marks cut contracts as suspended without debt override", () => {
    const snapshot = buildSaeBillingSnapshot({
      abonadoId: "AB-1",
      abonado: { estadoContrato: "CORTADO" },
      saldo: { saldoActual: 0 },
      servicios: [],
    });

    assert.equal(snapshot.accountStatus, "Suspendido");
    assert.equal(snapshot.serviceSuspended, true);
    assert.equal(snapshot.hasDebt, false);
  });

  it("convierte un saldo a favor negativo en deuda cero", () => {
    const snapshot = buildSaeBillingSnapshot({
      abonadoId: "CU001297",
      abonado: { estadoContrato: "ACTIVO" },
      saldo: { saldoActual: "-20,00 USD" },
      servicios: [],
    });

    assert.equal(snapshot.debt, 0);
    assert.equal(snapshot.hasDebt, false);
    assert.equal(snapshot.credit, 20);
    assert.equal(snapshot.accountStatus, "Al día");
  });
});

describe("serializeSaeBillingForDb", () => {
  it("writes common envoicing fields and keeps previous keys", () => {
    const snapshot = buildSaeBillingSnapshot({
      abonadoId: "AB-9",
      abonado: {
        nroContrato: "CU1",
        estadoContrato: "ACTIVO",
        cedula: "123",
      },
      saldo: { saldoActual: 0, suscripcion: 20 },
      servicios: [{ nombreServicio: "PLAN X", estadoServicio: "ACTIVO" }],
      calculatedAt: "2026-04-03T12:00:00.000Z",
    });

    const json = serializeSaeBillingForDb(
      snapshot,
      JSON.stringify({ customFlag: true, pendingInvoices: [{ id: "1" }] }),
    );
    const parsed = JSON.parse(json) as Record<string, unknown>;

    assert.equal(parsed.source, "sae");
    assert.equal(parsed.debt, 0);
    assert.equal(parsed.hasDebt, false);
    assert.equal(parsed.credit, 0);
    assert.equal(parsed.planName, "PLAN X");
    assert.equal(parsed.contractId, "CU1");
    assert.equal(parsed.customFlag, true);
    assert.deepEqual(parsed.pendingInvoices, [{ id: "1" }]);
  });
});
