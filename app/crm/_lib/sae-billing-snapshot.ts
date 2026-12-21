import {
  saeCreditBalance,
  saeOutstandingDebt,
} from "../../../lib/sae-saldo.ts";
import type { ClientAccountStatus } from "./types.ts";
import { accountFromSaeContract } from "./client-directory.ts";
import {
  saeContractStatusLabel,
  type SaeChatProfileAbonado,
  type SaeChatProfileSaldo,
  type SaeChatProfileServicio,
} from "./sae-chat-profile.ts";

export type SaeBillingServicio = SaeChatProfileServicio & {
  contratoServicioId?: string | null;
  servicioId?: string | null;
  categoriaServicio?: string | null;
  cantidad?: number | null;
  costo?: number | null;
  iva?: number | null;
  fechaAlta?: string | null;
};

export type SaeBillingAbonado = SaeChatProfileAbonado & {
  abonadoId?: string | null;
  nroContrato?: string | null;
  nroCuentaPago?: string | null;
  nombreAbonado?: string | null;
  fechaAlta?: string | null;
  franquicia?: { id?: string; nombre?: string } | null;
  franquiciaNombre?: string | null;
};

export type SaeBillingSaldo = SaeChatProfileSaldo & {
  abonadoId?: string | null;
  suscripcion?: number | null;
  montoPendienteConciliar?: number | null;
  fechaCorte?: string | null;
  ultimoPago?: {
    fecha?: string | null;
    monto?: number | null;
    referencia?: string | null;
  } | null;
};

export type SaeBillingExtras = {
  abonadoId: string | null;
  nroCuentaPago: string | null;
  suscripcion: number | null;
  fechaCorte: string | null;
  montoPendienteConciliar: number | null;
  ultimoPago: {
    fecha: string | null;
    monto: number | null;
    referencia: string | null;
  } | null;
  franquiciaNombre: string | null;
  fechaAlta: string | null;
  servicios: Array<{
    contratoServicioId: string | null;
    servicioId: string | null;
    nombreServicio: string | null;
    categoriaServicio: string | null;
    estadoServicio: string | null;
    cantidad: number | null;
    costo: number | null;
    iva: number | null;
    fechaAlta: string | null;
  }>;
};

export type SaeBillingSnapshot = {
  source: "sae";
  debt: number;
  hasDebt: boolean;
  credit: number;
  serviceSuspended: boolean;
  contractState: string | null;
  contractStateLabel: string | null;
  contractId: string | null;
  planName: string | null;
  calculatedAt: string;
  cedula: string | null;
  fechaCorte: string | null;
  suscripcion: number | null;
  accountStatus: ClientAccountStatus;
  zone: string | null;
  phone: string | null;
  sae: SaeBillingExtras;
};

const clean = (value: string | null | undefined) => {
  const text = String(value || "").trim();
  return text || null;
};

const compact = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const isActiveService = (estado: string | null | undefined) => {
  const key = compact(String(estado || ""));
  if (!key) return false;
  return key.includes("activ") && !key.includes("inactiv");
};

export const planFromSaeServices = (
  servicios: SaeBillingServicio[],
): string | null => {
  const named = servicios
    .map((servicio) => ({
      name: clean(servicio.nombreServicio),
      active: isActiveService(servicio.estadoServicio),
    }))
    .filter((servicio) => servicio.name);
  const active = named.filter((servicio) => servicio.active);
  const chosen = (active.length ? active : named).slice(0, 2);
  if (!chosen.length) return null;
  return chosen.map((servicio) => servicio.name).join(" · ");
};

const toFiniteNumber = (value: unknown): number | null => {
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : null;
};

/**
 * Compose detalle + saldo + servicios into the common billing snapshot
 * shape used by the mobile app (same core fields as Wispro envoicing).
 */
export const buildSaeBillingSnapshot = (input: {
  abonadoId: string;
  abonado: SaeBillingAbonado | null;
  saldo: SaeBillingSaldo | null;
  servicios: SaeBillingServicio[];
  calculatedAt?: string;
}): SaeBillingSnapshot => {
  const abonado = input.abonado;
  const saldo = input.saldo;
  const debt = saeOutstandingDebt(saldo?.saldoActual) ?? 0;
  const credit = saeCreditBalance(saldo?.saldoActual) ?? 0;
  const hasDebt = debt > 0;
  const contractState = clean(abonado?.estadoContrato);
  const contractStateLabel = saeContractStatusLabel(contractState);
  const suspended =
    contractStateLabel === "Suspendido" || contractStateLabel === "Inactivo";
  let accountStatus = accountFromSaeContract(contractState);
  if (hasDebt && accountStatus === "Al día") {
    accountStatus = "Con deuda";
  }

  const planName = planFromSaeServices(input.servicios);
  const contacto = abonado?.datosContacto;
  const franquiciaNombre =
    clean(abonado?.franquicia?.nombre) || clean(abonado?.franquiciaNombre);

  return {
    source: "sae",
    debt,
    hasDebt,
    credit,
    serviceSuspended: suspended,
    contractState,
    contractStateLabel,
    contractId: clean(abonado?.nroContrato),
    planName,
    calculatedAt: input.calculatedAt || new Date().toISOString(),
    cedula: clean(abonado?.cedula),
    fechaCorte: clean(saldo?.fechaCorte ?? null),
    suscripcion: toFiniteNumber(saldo?.suscripcion),
    accountStatus,
    zone: clean(abonado?.direccionServicio),
    phone: clean(contacto?.telefonoMovil) || clean(contacto?.telefono),
    sae: {
      abonadoId: clean(input.abonadoId) || clean(abonado?.abonadoId),
      nroCuentaPago: clean(abonado?.nroCuentaPago),
      suscripcion: toFiniteNumber(saldo?.suscripcion),
      fechaCorte: clean(saldo?.fechaCorte ?? null),
      montoPendienteConciliar: toFiniteNumber(saldo?.montoPendienteConciliar),
      ultimoPago: saldo?.ultimoPago
        ? {
            fecha: clean(saldo.ultimoPago.fecha),
            monto: toFiniteNumber(saldo.ultimoPago.monto),
            referencia: clean(saldo.ultimoPago.referencia),
          }
        : null,
      franquiciaNombre,
      fechaAlta: clean(abonado?.fechaAlta),
      servicios: input.servicios.map((servicio) => ({
        contratoServicioId: clean(servicio.contratoServicioId),
        servicioId: clean(servicio.servicioId),
        nombreServicio: clean(servicio.nombreServicio),
        categoriaServicio: clean(servicio.categoriaServicio),
        estadoServicio: clean(servicio.estadoServicio),
        cantidad: toFiniteNumber(servicio.cantidad),
        costo: toFiniteNumber(servicio.costo),
        iva: toFiniteNumber(servicio.iva),
        fechaAlta: clean(servicio.fechaAlta),
      })),
    },
  };
};

/** Merge SAE billing into clients.envoicing without dropping unrelated keys. */
export const serializeSaeBillingForDb = (
  snapshot: SaeBillingSnapshot,
  previousEnvoicing?: string | null,
): string => {
  let existing: Record<string, unknown> = {};
  if (previousEnvoicing?.trim()) {
    try {
      const parsed = JSON.parse(previousEnvoicing) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        existing = parsed as Record<string, unknown>;
      }
    } catch {
      existing = {};
    }
  }

  return JSON.stringify({
    ...existing,
    source: "sae",
    debt: snapshot.debt,
    hasDebt: snapshot.hasDebt,
    credit: snapshot.credit,
    serviceSuspended: snapshot.serviceSuspended,
    contractState: snapshot.contractState,
    contractId: snapshot.contractId,
    planName: snapshot.planName,
    pppProfile: null,
    calculatedAt: snapshot.calculatedAt,
    cedula: snapshot.cedula,
    fechaCorte: snapshot.fechaCorte,
    suscripcion: snapshot.suscripcion,
    pendingInvoices: existing.pendingInvoices ?? [],
    sae: snapshot.sae,
  });
};
