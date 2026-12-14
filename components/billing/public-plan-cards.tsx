import { Check, X } from "lucide-react";
import type { BillingPlanDefinition, PublicBillingPlanCode } from "@/lib/billing/plans";
import { PUBLIC_BILLING_PLANS } from "@/lib/billing/plans";
import { cn } from "@/lib/utils";

type PlanFeature = {
  label: string;
  included: boolean;
};

type PublicPlanCardsProps = {
  selectedCode?: PublicBillingPlanCode;
  onChoose: (code: PublicBillingPlanCode) => void;
  chooseLabel: (plan: BillingPlanDefinition, selected: boolean) => string;
};

const PLAN_SUMMARY: Record<PublicBillingPlanCode, string> = {
  profesional: "Para la operación diaria, con créditos de IA y soporte estándar.",
  empresarial: "Más volumen, más mensajes por cliente y soporte prioritario.",
};

const formatCount = (value: number) => value.toLocaleString("es-VE");

const formatUsd = (value: number) =>
  value.toLocaleString("es-VE", {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  });

const featuresFor = (plan: BillingPlanDefinition): PlanFeature[] => [
  { label: `${formatCount(plan.credits)} créditos de IA al mes`, included: true },
  { label: `~${formatCount(plan.approxMessages)} mensajes con la mezcla habitual`, included: true },
  { label: `~${plan.messagesPerClient} mensajes por cliente al mes`, included: true },
  {
    label: `Excedente USD ${formatUsd(plan.overagePerThousandUsd)} por cada 1.000 créditos`,
    included: true,
  },
  { label: "Alertas al 80 % y al 100 %", included: true },
  { label: "Soporte estándar", included: true },
  { label: "Soporte prioritario", included: plan.support === "Prioritario" },
];

const FeatureRow = ({ feature, featured }: { feature: PlanFeature; featured: boolean }) => (
  <li className="flex items-start gap-2.5">
    <span
      className={cn(
        "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full",
        feature.included
          ? featured
            ? "bg-blue-500 text-white"
            : "bg-blue-600 text-white"
          : featured
            ? "bg-white/10 text-white/35"
            : "bg-slate-200 text-slate-400",
      )}
      aria-hidden="true"
    >
      {feature.included ? <Check className="size-3" strokeWidth={3} /> : <X className="size-3" strokeWidth={3} />}
    </span>
    <span
      className={cn(
        "text-sm leading-snug",
        feature.included
          ? featured
            ? "text-slate-100"
            : "text-slate-700"
          : featured
            ? "text-white/35"
            : "text-slate-400",
      )}
    >
      {feature.label}
    </span>
  </li>
);

export const PublicPlanCards = ({ selectedCode, onChoose, chooseLabel }: PublicPlanCardsProps) => (
  <div
    className="grid items-stretch gap-4 sm:grid-cols-2"
    role={selectedCode ? "radiogroup" : "group"}
    aria-label="Plan"
  >
    {PUBLIC_BILLING_PLANS.map((plan) => {
      const featured = plan.recommended;
      const selected = selectedCode === plan.code;
      const summary = PLAN_SUMMARY[plan.code];
      return (
        <button
          key={plan.code}
          type="button"
          role={selectedCode ? "radio" : undefined}
          aria-checked={selectedCode ? selected : undefined}
          onClick={() => onChoose(plan.code)}
          className={cn(
            "relative flex h-full flex-col rounded-[28px] border p-5 text-left transition duration-200 sm:p-6",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2",
            featured
              ? "border-blue-500/50 bg-[#10182b] text-white shadow-[0_28px_60px_-32px_rgba(37,99,235,0.85)]"
              : "border-blue-100 bg-gradient-to-b from-white to-blue-50 text-slate-900 shadow-[0_22px_50px_-32px_rgba(15,23,42,0.55)] hover:-translate-y-0.5 hover:shadow-lg",
            selected && "ring-2 ring-blue-600",
            featured && "hover:-translate-y-0.5",
          )}
        >
          <span className="flex items-center justify-between gap-2">
            <span
              className={cn(
                "inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold tracking-wide",
                featured
                  ? "bg-blue-500/15 text-blue-200"
                  : "bg-blue-600/10 text-blue-700",
              )}
            >
              {featured ? "Recomendado" : "Mayor volumen"}
            </span>
            {selected ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white">
                <Check className="size-3" strokeWidth={3} />
                Elegido
              </span>
            ) : null}
          </span>

          <span className={cn("mt-5 block text-lg font-semibold tracking-tight", featured ? "text-white" : "text-slate-900")}>
            {plan.name}
          </span>
          <span className="mt-3 flex items-end gap-1.5">
            <span className={cn("text-[2.75rem] leading-none font-extrabold tracking-tight", featured ? "text-white" : "text-slate-950")}>
              {plan.priceUsd}
            </span>
            <span className={cn("mb-1 text-sm font-medium", featured ? "text-blue-200/80" : "text-slate-500")}>
              USD / mes
            </span>
          </span>
          <span className={cn("mt-3 block min-h-10 text-sm leading-relaxed", featured ? "text-slate-300" : "text-slate-500")}>
            {summary}
          </span>

          <ul className="mt-5 flex flex-1 flex-col gap-2.5">
            {featuresFor(plan).map((feature) => (
              <FeatureRow key={feature.label} feature={feature} featured={featured} />
            ))}
          </ul>

          <span
            className={cn(
              "mt-6 inline-flex h-11 w-full items-center justify-center rounded-full text-sm font-semibold transition",
              featured
                ? "bg-white text-slate-950 shadow-sm"
                : "bg-blue-600 text-white shadow-md shadow-blue-600/25",
              selected && featured && "bg-blue-500 text-white",
            )}
          >
            {chooseLabel(plan, selected)}
          </span>
        </button>
      );
    })}
  </div>
);
