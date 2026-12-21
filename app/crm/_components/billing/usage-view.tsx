"use client";

import { useCallback, useEffect, useState } from "react";
import { Gauge } from "lucide-react";
import { toast } from "sonner";
import { CRM_SURFACES } from "../../_lib/crm-theme";
import { CrmButton } from "../shared/crm-button";
import { EmptyState } from "../shared/empty-state";
import { LoadingState } from "../shared/loading-state";
import {
  BILLING_PLANS,
  PLATFORM_PAYMENT_METHODS,
  platformPaymentMethodLabel,
  subscriptionStatusLabel,
  type PlatformPaymentMethod,
} from "@/lib/billing/plans";

type OrganizationCreditUsage = {
  periodKey: string | null;
  status: string | null;
  plan: {
    code: string;
    name: string;
    monthlyPriceUsd: number;
    overagePerThousandUsd: number;
  } | null;
  overagePolicy: "pause" | "bill" | null;
  paymentExempt: boolean;
  includedCredits: number;
  usedCredits: number;
  lifetimeCredits: number;
  remainingCredits: number;
  overageCredits: number;
  alerted80: boolean;
  alerted100: boolean;
  breakdown: Record<string, number>;
};

const INTERACTION_LABELS: Record<string, string> = {
  text: "Mensajes de texto",
  audio: "Notas de voz",
  image: "Imágenes",
  receipt: "Comprobantes",
};

const formatCount = (value: number) => value.toLocaleString("es-VE");

const formatUsd = (value: number) =>
  new Intl.NumberFormat("es-VE", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
  }).format(value);

type PlanPayment = {
  id: string;
  planCode: string;
  amountUsd: number;
  method: string;
  reference: string;
  status: string;
  rejectionReason: string | null;
};

export const UsageView = ({ canManage }: { canManage: boolean }) => {
  const [usage, setUsage] = useState<OrganizationCreditUsage | null>(null);
  const [payments, setPayments] = useState<PlanPayment[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<PlatformPaymentMethod>("zelle");
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentPlan, setPaymentPlan] = useState("profesional");
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);
  const [error, setError] = useState("");

  const loadUsage = useCallback(async () => {
    setIsLoading(true);
    setError("");
    try {
      const response = await fetch("/api/crm/billing/usage", { cache: "no-store" });
      const payload = (await response.json()) as {
        usage?: OrganizationCreditUsage;
        error?: string;
      };
      if (!response.ok) {
        setError(payload.error || "No se pudo cargar el consumo");
        return;
      }
      setUsage(payload.usage || null);
      if (payload.usage?.plan?.code) setPaymentPlan(payload.usage.plan.code);
      const paymentsResponse = await fetch("/api/crm/billing/payments", { cache: "no-store" });
      if (paymentsResponse.ok) {
        const paymentsPayload = (await paymentsResponse.json()) as { payments?: PlanPayment[] };
        setPayments(paymentsPayload.payments || []);
      }
    } catch {
      setError("No se pudo cargar el consumo");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage]);

  const handleSubmitPayment = async () => {
    if (paymentReference.trim().length < 4) {
      toast.error("La referencia debe tener al menos 4 caracteres");
      return;
    }
    setIsSubmittingPayment(true);
    try {
      const response = await fetch("/api/crm/billing/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          method: paymentMethod,
          reference: paymentReference.trim(),
          planCode: paymentPlan,
        }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.error(payload.error || "No se pudo registrar el pago");
        return;
      }
      setPaymentReference("");
      toast.success("Pago enviado. Queda en revisión hasta que Innover lo apruebe.");
      await loadUsage();
    } finally {
      setIsSubmittingPayment(false);
    }
  };

  const handlePolicyChange = async (overagePolicy: "pause" | "bill") => {
    setIsSaving(true);
    try {
      const response = await fetch("/api/crm/billing/usage", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overagePolicy }),
      });
      const payload = (await response.json()) as {
        usage?: OrganizationCreditUsage;
        error?: string;
      };
      if (!response.ok) {
        toast.error(payload.error || "No se pudo actualizar la política");
        return;
      }
      setUsage(payload.usage || null);
      toast.success("Política de créditos actualizada");
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <LoadingState label="Cargando consumo de créditos" />;

  if (error) {
    return (
      <div className="flex h-full flex-col">
        <EmptyState icon={Gauge} title="Consumo no disponible" description={error} />
        <div className="flex justify-center pb-8">
          <CrmButton type="button" variant="secondary" onClick={() => void loadUsage()}>
            Reintentar
          </CrmButton>
        </div>
      </div>
    );
  }

  if (!usage?.plan) {
    return (
      <EmptyState
        icon={Gauge}
        title="Sin plan asignado"
        description="Esta organización todavía no tiene un plan de créditos. El agente automático permanece detenido hasta que se asigne uno."
      />
    );
  }

  const percent = usage.includedCredits
    ? Math.min(100, Math.round((usage.usedCredits / usage.includedCredits) * 100))
    : 0;
  const openPayment = payments.find((item) => item.status === "in_review");
  const latestPayment = payments[0];

  return (
    <div className="crm-scrollbar crm-page-body min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
      <div className="mb-5">
        <h2 className={`flex items-center gap-2 text-xl font-semibold md:text-2xl ${CRM_SURFACES.textPrimary}`}>
          <Gauge className="size-5" aria-hidden="true" />
          Consumo de créditos
        </h2>
        <p className={`mt-1 text-sm ${CRM_SURFACES.textMuted}`}>
          {usage.plan.name} · {usage.periodKey} · este saldo es solo de la organización activa
        </p>
      </div>

      {!usage.paymentExempt && usage.alerted100 ? (
        <p className="mb-4 rounded-2xl bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-200" role="status">
          Se alcanzó el 100 % de los créditos de este mes.
        </p>
      ) : !usage.paymentExempt && usage.alerted80 ? (
        <p className="mb-4 rounded-2xl bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-100" role="status">
          Se alcanzó el 80 % de los créditos de este mes.
        </p>
      ) : null}

      {usage.paymentExempt ? (
        <p className="mb-4 rounded-2xl bg-emerald-500/10 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-100" role="status">
          Innover exoneró el pago de esta organización. El consumo se registra completo y no tiene límite ni vencimiento de créditos.
        </p>
      ) : null}

      {usage.status === "pending_payment" && !usage.paymentExempt ? (
        <p className="mb-4 rounded-2xl bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-100" role="status">
          El plan está pendiente de pago. El agente automático permanece detenido hasta que Innover apruebe el comprobante.
        </p>
      ) : null}

      {usage.paymentExempt ? null : (
      <section className={`mb-4 rounded-2xl p-5 ${CRM_SURFACES.elevated}`} aria-label="Pago del plan">
        <h3 className={`text-base font-semibold ${CRM_SURFACES.textPrimary}`}>Pago del plan</h3>
        <p className={`mt-1 text-sm ${CRM_SURFACES.textMuted}`}>
          Este comprobante es el pago a Innover por el plan del CRM. No reemplaza los pagos de los abonados.
        </p>
        {latestPayment ? (
          <p className={`mt-3 text-sm ${CRM_SURFACES.textSecondary}`}>
            Último pago: {platformPaymentMethodLabel(latestPayment.method)} {latestPayment.reference} · {subscriptionStatusLabel(latestPayment.status)}
            {latestPayment.rejectionReason ? ` · ${latestPayment.rejectionReason}` : ""}
          </p>
        ) : null}
        {canManage && !openPayment ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className={CRM_SURFACES.textMuted}>Plan</span>
              <select
                value={paymentPlan}
                onChange={(event) => setPaymentPlan(event.target.value)}
                className={`h-10 w-full rounded-md border px-3 ${CRM_SURFACES.border} ${CRM_SURFACES.input} ${CRM_SURFACES.textPrimary}`}
              >
                {BILLING_PLANS.map((plan) => (
                  <option key={plan.code} value={plan.code}>
                    {plan.name} · USD {plan.priceUsd}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className={CRM_SURFACES.textMuted}>Método</span>
              <select
                value={paymentMethod}
                onChange={(event) => setPaymentMethod(event.target.value as PlatformPaymentMethod)}
                className={`h-10 w-full rounded-md border px-3 ${CRM_SURFACES.border} ${CRM_SURFACES.input} ${CRM_SURFACES.textPrimary}`}
              >
                {PLATFORM_PAYMENT_METHODS.map((method) => (
                  <option key={method.id} value={method.id}>{method.label}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm sm:col-span-2">
              <span className={CRM_SURFACES.textMuted}>Referencia del comprobante</span>
              <input
                value={paymentReference}
                onChange={(event) => setPaymentReference(event.target.value)}
                maxLength={80}
                className={`h-10 w-full rounded-md border px-3 ${CRM_SURFACES.border} ${CRM_SURFACES.input} ${CRM_SURFACES.textPrimary}`}
              />
            </label>
            <div>
              <CrmButton
                type="button"
                disabled={isSubmittingPayment || paymentReference.trim().length < 4}
                onClick={() => void handleSubmitPayment()}
              >
                {isSubmittingPayment ? "Enviando…" : "Enviar comprobante"}
              </CrmButton>
            </div>
          </div>
        ) : null}
        {openPayment ? (
          <p className={`mt-3 text-sm ${CRM_SURFACES.textMuted}`}>
            Hay un pago en revisión. Puedes enviar otro cuando Innover lo apruebe o lo rechace.
          </p>
        ) : null}
      </section>
      )}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Resumen de créditos">
        <article className={`rounded-2xl p-5 ${CRM_SURFACES.elevated}`}>
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>{usage.paymentExempt ? "Cupo" : "Incluidos"}</p>
          <p className={`mt-2 text-2xl font-semibold ${CRM_SURFACES.textPrimary}`}>
            {usage.paymentExempt ? "Sin límite" : formatCount(usage.includedCredits)}
          </p>
        </article>
        <article className={`rounded-2xl p-5 ${CRM_SURFACES.elevated}`}>
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>Usados este mes</p>
          <p className={`mt-2 text-2xl font-semibold ${CRM_SURFACES.textPrimary}`}>{formatCount(usage.usedCredits)}</p>
        </article>
        <article className={`rounded-2xl p-5 ${CRM_SURFACES.elevated}`}>
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>{usage.paymentExempt ? "Acumulado" : "Restantes"}</p>
          <p className={`mt-2 text-2xl font-semibold ${CRM_SURFACES.textPrimary}`}>
            {usage.paymentExempt ? formatCount(usage.lifetimeCredits) : formatCount(usage.remainingCredits)}
          </p>
        </article>
        <article className={`rounded-2xl p-5 ${CRM_SURFACES.elevated}`}>
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>Excedente</p>
          <p className={`mt-2 text-2xl font-semibold ${CRM_SURFACES.textPrimary}`}>
            {usage.paymentExempt ? "No aplica" : formatCount(usage.overageCredits)}
          </p>
        </article>
      </section>

      {usage.paymentExempt ? (
        <div className={`mt-4 rounded-2xl p-5 ${CRM_SURFACES.elevated}`}>
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>
            Cada interacción sigue sumando créditos. El cierre de mes no corta el servicio ni borra el acumulado.
          </p>
        </div>
      ) : (
      <div className={`mt-4 rounded-2xl p-5 ${CRM_SURFACES.elevated}`}>
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className={CRM_SURFACES.textMuted}>{percent}% del cupo</span>
          <span className={CRM_SURFACES.textMuted}>
            {formatUsd(usage.plan.monthlyPriceUsd)} / mes · excedente {formatUsd(usage.plan.overagePerThousandUsd)} por 1.000
          </span>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-white/10" aria-hidden="true">
          <div className="h-full rounded-full bg-crm-accent" style={{ width: `${percent}%` }} />
        </div>
      </div>
      )}

      <section className={`mt-4 rounded-2xl p-5 ${CRM_SURFACES.elevated}`} aria-label="Consumo por tipo">
        <h3 className={`text-base font-semibold ${CRM_SURFACES.textPrimary}`}>
          {usage.paymentExempt ? "Por tipo de interacción, acumulado" : "Por tipo de interacción"}
        </h3>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {Object.entries(INTERACTION_LABELS).map(([key, label]) => (
            <li key={key} className="flex items-center justify-between text-sm">
              <span className={CRM_SURFACES.textMuted}>{label}</span>
              <span className={`font-medium tabular-nums ${CRM_SURFACES.textPrimary}`}>
                {formatCount(usage.breakdown[key] || 0)}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {usage.paymentExempt ? null : (
      <section className={`mt-4 rounded-2xl p-5 ${CRM_SURFACES.elevated}`}>
        <h3 className={`text-base font-semibold ${CRM_SURFACES.textPrimary}`}>Al agotar los créditos</h3>
        <p className={`mt-1 text-sm ${CRM_SURFACES.textMuted}`}>
          {usage.overagePolicy === "bill"
            ? "Se sigue atendiendo y el excedente se factura al cierre del mes."
            : "El agente se pausa y los mensajes pasan a un asesor. El resto del CRM sigue activo."}
        </p>
        {canManage ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <CrmButton
              type="button"
              variant={usage.overagePolicy === "pause" ? "primary" : "secondary"}
              disabled={isSaving}
              onClick={() => void handlePolicyChange("pause")}
            >
              Pausar el agente
            </CrmButton>
            <CrmButton
              type="button"
              variant={usage.overagePolicy === "bill" ? "primary" : "secondary"}
              disabled={isSaving}
              onClick={() => void handlePolicyChange("bill")}
            >
              Continuar y facturar
            </CrmButton>
          </div>
        ) : null}
      </section>
      )}
    </div>
  );
};
