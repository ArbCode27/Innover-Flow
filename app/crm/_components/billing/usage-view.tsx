"use client";

import { useCallback, useEffect, useState } from "react";
import { Gauge } from "lucide-react";
import { toast } from "sonner";
import { CRM_SURFACES } from "../../_lib/crm-theme";
import { CrmButton } from "../shared/crm-button";
import { EmptyState } from "../shared/empty-state";
import { LoadingState } from "../shared/loading-state";

type OrganizationCreditUsage = {
  periodKey: string | null;
  plan: {
    name: string;
    monthlyPriceUsd: number;
    overagePerThousandUsd: number;
  } | null;
  overagePolicy: "pause" | "bill" | null;
  includedCredits: number;
  usedCredits: number;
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

export const UsageView = ({ canManage }: { canManage: boolean }) => {
  const [usage, setUsage] = useState<OrganizationCreditUsage | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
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
    } catch {
      setError("No se pudo cargar el consumo");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage]);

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

  return (
    <div className="crm-scrollbar min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
      <div className="mb-5">
        <h2 className={`flex items-center gap-2 text-xl font-semibold md:text-2xl ${CRM_SURFACES.textPrimary}`}>
          <Gauge className="size-5" aria-hidden="true" />
          Consumo de créditos
        </h2>
        <p className={`mt-1 text-sm ${CRM_SURFACES.textMuted}`}>
          {usage.plan.name} · {usage.periodKey} · este saldo es solo de la organización activa
        </p>
      </div>

      {usage.alerted100 ? (
        <p className="mb-4 rounded-2xl bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-200" role="status">
          Se alcanzó el 100 % de los créditos de este mes.
        </p>
      ) : usage.alerted80 ? (
        <p className="mb-4 rounded-2xl bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-100" role="status">
          Se alcanzó el 80 % de los créditos de este mes.
        </p>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Resumen de créditos">
        <article className={`rounded-2xl p-5 ${CRM_SURFACES.elevated}`}>
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>Incluidos</p>
          <p className={`mt-2 text-2xl font-semibold ${CRM_SURFACES.textPrimary}`}>{formatCount(usage.includedCredits)}</p>
        </article>
        <article className={`rounded-2xl p-5 ${CRM_SURFACES.elevated}`}>
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>Usados</p>
          <p className={`mt-2 text-2xl font-semibold ${CRM_SURFACES.textPrimary}`}>{formatCount(usage.usedCredits)}</p>
        </article>
        <article className={`rounded-2xl p-5 ${CRM_SURFACES.elevated}`}>
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>Restantes</p>
          <p className={`mt-2 text-2xl font-semibold ${CRM_SURFACES.textPrimary}`}>{formatCount(usage.remainingCredits)}</p>
        </article>
        <article className={`rounded-2xl p-5 ${CRM_SURFACES.elevated}`}>
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>Excedente</p>
          <p className={`mt-2 text-2xl font-semibold ${CRM_SURFACES.textPrimary}`}>{formatCount(usage.overageCredits)}</p>
        </article>
      </section>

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

      <section className={`mt-4 rounded-2xl p-5 ${CRM_SURFACES.elevated}`} aria-label="Consumo por tipo">
        <h3 className={`text-base font-semibold ${CRM_SURFACES.textPrimary}`}>Por tipo de interacción</h3>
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
    </div>
  );
};
