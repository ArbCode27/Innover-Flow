export const BILLING_PLAN_CODES = ["esencial", "profesional", "empresarial"] as const;

export type BillingPlanCode = (typeof BILLING_PLAN_CODES)[number];

export type PublicBillingPlanCode = "profesional" | "empresarial";

export type BillingPlanDefinition = {
  code: BillingPlanCode;
  name: string;
  priceUsd: number;
  credits: number;
  approxMessages: number;
  messagesPerClient: number;
  overagePerThousandUsd: number;
  support: string;
  recommended: boolean;
  isPublic: boolean;
};

export const BILLING_PLANS: BillingPlanDefinition[] = [
  {
    code: "esencial",
    name: "Esencial",
    priceUsd: 99,
    credits: 25_000,
    approxMessages: 18_000,
    messagesPerClient: 3,
    overagePerThousandUsd: 4.5,
    support: "Estándar",
    recommended: false,
    isPublic: false,
  },
  {
    code: "profesional",
    name: "Profesional",
    priceUsd: 199,
    credits: 50_000,
    approxMessages: 36_000,
    messagesPerClient: 6,
    overagePerThousandUsd: 3.6,
    support: "Estándar",
    recommended: true,
    isPublic: true,
  },
  {
    code: "empresarial",
    name: "Empresarial",
    priceUsd: 349,
    credits: 100_000,
    approxMessages: 72_000,
    messagesPerClient: 12,
    overagePerThousandUsd: 3,
    support: "Prioritario",
    recommended: false,
    isPublic: true,
  },
];

export const PUBLIC_BILLING_PLANS = BILLING_PLANS.filter(
  (plan): plan is BillingPlanDefinition & { code: PublicBillingPlanCode } => plan.isPublic,
);

export const isBillingPlanCode = (value: string): value is BillingPlanCode =>
  (BILLING_PLAN_CODES as readonly string[]).includes(value);

export const isPublicBillingPlanCode = (value: string): value is PublicBillingPlanCode =>
  PUBLIC_BILLING_PLANS.some((plan) => plan.code === value);

export const billingPlanByCode = (code: string) =>
  BILLING_PLANS.find((plan) => plan.code === code) ?? null;

export const PLATFORM_PAYMENT_METHOD_IDS = ["zelle", "binance", "bolivares"] as const;

export type PlatformPaymentMethod = (typeof PLATFORM_PAYMENT_METHOD_IDS)[number];

export const PLATFORM_PAYMENT_METHODS: { id: PlatformPaymentMethod; label: string }[] = [
  { id: "zelle", label: "Zelle" },
  { id: "binance", label: "Binance" },
  { id: "bolivares", label: "Bolívares" },
];

export const isPlatformPaymentMethod = (value: string): value is PlatformPaymentMethod =>
  (PLATFORM_PAYMENT_METHOD_IDS as readonly string[]).includes(value);

export const platformPaymentMethodLabel = (method: string) =>
  PLATFORM_PAYMENT_METHODS.find((item) => item.id === method)?.label || method;

export const subscriptionStatusLabel = (status: string | null | undefined) => {
  if (status === "active") return "Activo";
  if (status === "pending_payment") return "Pendiente de pago";
  if (status === "suspended") return "Suspendido";
  if (status === "in_review") return "En revisión";
  if (status === "processing") return "Procesando";
  if (status === "approved") return "Aprobado";
  if (status === "rejected") return "Rechazado";
  return "Sin plan";
};

export const CREDIT_COSTS = {
  text: 1,
  audio: 1,
  image: 4,
  receipt: 6,
} as const;

export type CreditInteraction = keyof typeof CREDIT_COSTS;

export const classifyCreditInteraction = (input: {
  mediaType?: string | null;
  intent?: string | null;
}): { interaction: CreditInteraction; credits: number } => {
  const media = String(input.mediaType || "").toLowerCase();
  if (media === "audio" || media === "voice") {
    return { interaction: "audio", credits: CREDIT_COSTS.audio };
  }
  if (media === "image" || media === "sticker") {
    if (input.intent === "receipt_image") {
      return { interaction: "receipt", credits: CREDIT_COSTS.receipt };
    }
    return { interaction: "image", credits: CREDIT_COSTS.image };
  }
  return { interaction: "text", credits: CREDIT_COSTS.text };
};
