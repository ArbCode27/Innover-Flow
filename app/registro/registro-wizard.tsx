"use client";

import { FormEvent, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  ImagePlus,
  LockKeyhole,
  Mail,
  MapPin,
  Phone,
  Sparkles,
  User,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { PUBLIC_BILLING_PLANS, type PublicBillingPlanCode } from "@/lib/billing/plans";
import { cn } from "@/lib/utils";

type PaymentMethod = {
  code: string;
  title: string;
  instructions: string | null;
  holderName: string | null;
  email: string | null;
  phone: string | null;
  document: string | null;
  bankName: string | null;
  accountNumber: string | null;
  currency: string;
};

type FieldKey =
  | "organizationName"
  | "legalName"
  | "taxId"
  | "phone"
  | "companyEmail"
  | "address"
  | "ownerName"
  | "ownerEmail"
  | "password"
  | "confirmPassword"
  | "paymentMethod"
  | "paymentReference"
  | "receipt";

type FieldErrors = Partial<Record<FieldKey, string>>;

type WizardStep = {
  title: string;
  description: string;
};

const STEPS: WizardStep[] = [
  {
    title: "Empresa",
    description: "Aparecen en documentos, comunicaciones y en la interfaz del CRM.",
  },
  {
    title: "Responsable",
    description: "Quién administra la organización y con qué correo entra.",
  },
  {
    title: "Plan",
    description: "Créditos de IA y el nivel de soporte que contratas este mes.",
  },
  {
    title: "Pago",
    description: "Transfiere el monto y adjunta el comprobante. Subirlo no activa el plan.",
  },
  {
    title: "Confirmación",
    description: "Revisa la solicitud antes de enviarla a revisión.",
  },
];

const PROGRESS_WIDTH = ["w-1/5", "w-2/5", "w-3/5", "w-4/5", "w-full"] as const;

const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

const controlClassName =
  "h-10 rounded-xl border-slate-200 bg-white shadow-none placeholder:text-slate-400 focus-visible:border-blue-600 focus-visible:ring-blue-600/25 dark:border-white/10 dark:bg-white/[0.04] dark:placeholder:text-slate-500";

const accountLinesFor = (method: PaymentMethod) =>
  [
    method.holderName ? `Titular: ${method.holderName}` : "",
    method.email ? `Correo: ${method.email}` : "",
    method.phone ? `Teléfono: ${method.phone}` : "",
    method.document ? `Documento: ${method.document}` : "",
    method.bankName ? `Banco: ${method.bankName}` : "",
    method.accountNumber ? `Cuenta: ${method.accountNumber}` : "",
  ].filter(Boolean);

const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

const textError = (value: string, min: number, max: number, emptyMessage: string, shortMessage: string) => {
  const trimmed = value.trim();
  if (!trimmed) return emptyMessage;
  if (trimmed.length < min) return shortMessage;
  if (trimmed.length > max) return `Usa como máximo ${max} caracteres.`;
  return "";
};

const formatBytes = (bytes: number) => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

type WizardFieldProps = {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  className?: string;
  children: ReactNode;
};

const WizardField = ({ id, label, required, error, hint, className, children }: WizardFieldProps) => (
  <div className={cn("space-y-1.5", className)}>
    <Label htmlFor={id} className="text-xs font-semibold text-slate-700 dark:text-slate-200">
      {label}
      {required ? <span className="text-destructive">*</span> : null}
    </Label>
    {children}
    {error ? (
      <p id={`${id}-error`} className="text-xs text-destructive" role="alert">
        {error}
      </p>
    ) : hint ? (
      <p id={`${id}-hint`} className="text-xs text-slate-500 dark:text-slate-400">
        {hint}
      </p>
    ) : null}
  </div>
);

const fieldDescribedBy = (id: string, error?: string, hint?: string) =>
  error ? `${id}-error` : hint ? `${id}-hint` : undefined;

export const RegistroWizard = () => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialPlan = searchParams.get("plan") === "empresarial" ? "empresarial" : "profesional";
  const headingRef = useRef<HTMLHeadingElement>(null);
  const didNavigate = useRef(false);
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDone, setIsDone] = useState(false);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [methodsError, setMethodsError] = useState("");
  const [methodsLoading, setMethodsLoading] = useState(true);
  const [leaveHref, setLeaveHref] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [copiedAccount, setCopiedAccount] = useState(false);
  const [organizationName, setOrganizationName] = useState("");
  const [legalName, setLegalName] = useState("");
  const [taxId, setTaxId] = useState("");
  const [phone, setPhone] = useState("");
  const [companyEmail, setCompanyEmail] = useState("");
  const [address, setAddress] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [planCode, setPlanCode] = useState<PublicBillingPlanCode>(initialPlan);
  const [paymentMethodCode, setPaymentMethodCode] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentNote, setPaymentNote] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/public/payment-methods", { cache: "no-store" })
      .then(async (response) => {
        const payload = (await response.json()) as { methods?: PaymentMethod[]; error?: string };
        if (!response.ok) throw new Error(payload.error || "No se pudieron cargar los métodos de pago");
        if (cancelled) return;
        const nextMethods = payload.methods || [];
        setMethods(nextMethods);
        setPaymentMethodCode((current) => current || nextMethods[0]?.code || "");
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setMethodsError(loadError instanceof Error ? loadError.message : "No se pudieron cargar los métodos de pago");
        }
      })
      .finally(() => {
        if (!cancelled) setMethodsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!receipt) {
      setReceiptPreview(null);
      return;
    }
    const url = URL.createObjectURL(receipt);
    setReceiptPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [receipt]);

  useEffect(() => {
    if (!didNavigate.current) {
      didNavigate.current = true;
      return;
    }
    headingRef.current?.focus();
    document.getElementById("wizard-panel")?.scrollIntoView({ block: "start" });
  }, [step]);

  const selectedPlan = PUBLIC_BILLING_PLANS.find((plan) => plan.code === planCode) || PUBLIC_BILLING_PLANS[0];
  const selectedMethod = methods.find((method) => method.code === paymentMethodCode) || null;
  const accountLines = useMemo(() => (selectedMethod ? accountLinesFor(selectedMethod) : []), [selectedMethod]);
  const isDirty =
    step > 0 ||
    organizationName.trim() !== "" ||
    legalName.trim() !== "" ||
    taxId.trim() !== "" ||
    phone.trim() !== "" ||
    companyEmail.trim() !== "" ||
    address.trim() !== "" ||
    ownerName.trim() !== "" ||
    ownerEmail.trim() !== "" ||
    password !== "" ||
    confirmPassword !== "" ||
    planCode !== initialPlan ||
    paymentReference.trim() !== "" ||
    paymentNote.trim() !== "" ||
    receipt !== null;

  const clearField = (key: FieldKey) => {
    setFieldErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  };

  const validateStep = (index: number): FieldErrors => {
    const errors: FieldErrors = {};
    if (index === 0) {
      const organizationError = textError(organizationName, 2, 120, "Escribe el nombre comercial.", "El nombre comercial es muy corto.");
      const legalError = textError(legalName, 2, 160, "Escribe la razón social.", "La razón social es muy corta.");
      const taxError = textError(taxId, 3, 40, "Escribe el RIF.", "El RIF debe tener al menos 3 caracteres.");
      const phoneError = textError(phone, 7, 30, "Escribe el teléfono.", "El teléfono debe tener al menos 7 caracteres.");
      const addressError = textError(address, 4, 240, "Escribe la dirección.", "La dirección es muy corta.");
      if (organizationError) errors.organizationName = organizationError;
      if (legalError) errors.legalName = legalError;
      if (taxError) errors.taxId = taxError;
      if (phoneError) errors.phone = phoneError;
      if (!companyEmail.trim()) errors.companyEmail = "Escribe el correo de la empresa.";
      else if (!isEmail(companyEmail) || companyEmail.trim().length > 160) errors.companyEmail = "Escribe un correo válido.";
      if (addressError) errors.address = addressError;
    }
    if (index === 1) {
      const ownerError = textError(ownerName, 2, 120, "Escribe el nombre del responsable.", "El nombre es muy corto.");
      if (ownerError) errors.ownerName = ownerError;
      if (!ownerEmail.trim()) errors.ownerEmail = "Escribe el correo de acceso.";
      else if (!isEmail(ownerEmail) || ownerEmail.trim().length > 160) errors.ownerEmail = "Escribe un correo válido.";
      if (password.length < 6) errors.password = "La contraseña debe tener al menos 6 caracteres.";
      else if (password.length > 100) errors.password = "La contraseña no puede superar 100 caracteres.";
      if (password !== confirmPassword) errors.confirmPassword = "Las contraseñas no coinciden.";
    }
    if (index === 3) {
      if (!methods.length || !selectedMethod) {
        errors.paymentMethod = methods.length
          ? "Elige un método de pago."
          : "Innover todavía no publicó métodos de pago.";
      }
      const referenceError = textError(paymentReference, 4, 80, "Escribe la referencia del pago.", "La referencia debe tener al menos 4 caracteres.");
      if (referenceError) errors.paymentReference = referenceError;
      if (!receipt) errors.receipt = "Adjunta la imagen del comprobante.";
      else if (!RECEIPT_TYPES.includes(receipt.type)) errors.receipt = "El comprobante debe ser JPG, PNG o WebP.";
      else if (receipt.size > MAX_RECEIPT_BYTES) errors.receipt = "El comprobante no puede superar 5 MB.";
    }
    return errors;
  };

  const handleNext = () => {
    const errors = validateStep(step);
    const firstKey = Object.keys(errors)[0] as FieldKey | undefined;
    if (firstKey) {
      setFieldErrors(errors);
      setError(errors[firstKey] || "Revisa los campos marcados.");
      document.getElementById(firstKey)?.focus();
      return;
    }
    setFieldErrors({});
    setError("");
    setStep((current) => Math.min(current + 1, STEPS.length - 1));
  };

  const handleStepSelect = (index: number) => {
    if (index >= step) return;
    setError("");
    setFieldErrors({});
    setStep(index);
  };

  const requestLeave = (href: string) => {
    if (!isDirty || isDone) {
      router.push(href);
      return;
    }
    setLeaveHref(href);
  };

  const handleConfirmLeave = () => {
    if (!leaveHref) return;
    router.push(leaveHref);
  };

  const handleCopyAccount = async () => {
    if (!accountLines.length) return;
    try {
      await navigator.clipboard.writeText(accountLines.join("\n"));
      setCopiedAccount(true);
      window.setTimeout(() => setCopiedAccount(false), 2000);
    } catch {
      setError("No se pudieron copiar los datos de la cuenta.");
    }
  };

  const handleReceiptChange = (file: File | null) => {
    clearField("receipt");
    if (!file) {
      setReceipt(null);
      return;
    }
    if (!RECEIPT_TYPES.includes(file.type)) {
      setReceipt(null);
      setFieldErrors((current) => ({ ...current, receipt: "El comprobante debe ser JPG, PNG o WebP." }));
      return;
    }
    if (file.size > MAX_RECEIPT_BYTES) {
      setReceipt(null);
      setFieldErrors((current) => ({ ...current, receipt: "El comprobante no puede superar 5 MB." }));
      return;
    }
    setReceipt(file);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;
    if (step < STEPS.length - 1) {
      handleNext();
      return;
    }
    if (!receipt) {
      setError("Adjunta la imagen del comprobante.");
      setStep(3);
      return;
    }
    setError("");
    setIsSubmitting(true);
    try {
      const form = new FormData();
      form.set("organizationName", organizationName.trim());
      form.set("legalName", legalName.trim());
      form.set("taxId", taxId.trim());
      form.set("phone", phone.trim());
      form.set("companyEmail", companyEmail.trim());
      form.set("address", address.trim());
      form.set("ownerName", ownerName.trim());
      form.set("ownerEmail", ownerEmail.trim());
      form.set("password", password);
      form.set("planCode", planCode);
      form.set("paymentMethodCode", paymentMethodCode);
      form.set("paymentReference", paymentReference.trim());
      form.set("paymentNote", paymentNote.trim());
      form.set("receipt", receipt);
      const response = await fetch("/api/public/register", { method: "POST", body: form });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(payload.error || "No se pudo enviar la solicitud");
        return;
      }
      setIsDone(true);
    } catch {
      setError("No se pudo enviar la solicitud");
    } finally {
      setIsSubmitting(false);
    }
  };

  const brandName = organizationName.trim() || "Nueva organización";

  const renderPrimaryAction = () => (
    <Button
      type="button"
      size="sm"
      onClick={step < STEPS.length - 1 ? handleNext : () => {
        const form = document.getElementById("registro-form");
        if (form instanceof HTMLFormElement) form.requestSubmit();
      }}
      disabled={isSubmitting}
      className="rounded-xl bg-blue-600 font-semibold text-white shadow-md shadow-blue-600/25 hover:bg-blue-700 hover:text-white"
    >
      {isSubmitting ? <Spinner className="size-4" /> : null}
      {step < STEPS.length - 1 ? "Continuar" : isSubmitting ? "Enviando…" : "Enviar solicitud"}
      {step < STEPS.length - 1 ? <ArrowRight className="size-4" /> : null}
    </Button>
  );

  const renderSecondaryActions = () => (
    <>
      <Button type="button" variant="ghost" size="sm" className="rounded-xl text-slate-600 dark:text-slate-300" onClick={() => requestLeave("/")}>
        Descartar
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="rounded-xl"
        onClick={() => handleStepSelect(Math.max(step - 1, 0))}
        disabled={step === 0 || isSubmitting}
      >
        <ArrowLeft className="size-4" />
        Anterior
      </Button>
    </>
  );

  return (
    <main className="min-h-svh bg-[#eef0f4] px-3 py-3 text-foreground sm:px-6 sm:py-6 dark:bg-[#09080d]">
      <form
        id="registro-form"
        className="mx-auto flex min-h-[calc(100svh_-_1.5rem)] w-full max-w-6xl flex-col overflow-hidden rounded-[28px] border border-slate-200/80 bg-white shadow-[0_24px_70px_-36px_rgba(15,23,42,0.45)] sm:min-h-[calc(100svh_-_3rem)] dark:border-white/10 dark:bg-[#120f18]"
        onSubmit={handleSubmit}
        noValidate
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-3 sm:px-6 dark:border-white/10">
          <button type="button" className="flex min-w-0 items-center gap-3 text-left" onClick={() => requestLeave("/")}>
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-md shadow-blue-600/25">
              <Sparkles className="size-5" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-bold tracking-tight text-slate-900 dark:text-white">{brandName}</span>
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">Innover Flow</span>
            </span>
          </button>
          <Button type="button" variant="outline" size="sm" className="rounded-xl" onClick={() => requestLeave("/crm")}>
            Iniciar sesión
          </Button>
        </div>

        <div className="flex flex-col gap-4 border-b border-slate-200/80 px-4 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between dark:border-white/10">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight text-slate-900 sm:text-xl dark:text-white">
                {isDone ? "Solicitud enviada" : "Registro de organización"}
              </h1>
              <Badge
                variant="outline"
                className="rounded-full border-emerald-500/20 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400"
              >
                <span className="size-1.5 rounded-full bg-emerald-500" />
                {isDone ? "En revisión" : "Borrador"}
              </Badge>
            </div>
            <p className="mt-1 max-w-xl text-sm text-slate-500 dark:text-slate-400">
              {isDone
                ? "Innover revisa el comprobante antes de abrir el acceso."
                : "Configura tu empresa para alinear procesos, documentos y el agente del CRM."}
            </p>
          </div>
          {isDone ? null : (
            <div className="flex flex-wrap items-center gap-2">
              {renderSecondaryActions()}
              {renderPrimaryAction()}
            </div>
          )}
        </div>

        {isDone ? null : (
          <div className="h-1 bg-slate-100 dark:bg-white/5" aria-hidden="true">
            <div className={cn("h-full bg-blue-600 transition-all", PROGRESS_WIDTH[step])} />
          </div>
        )}

        {isDone ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
            <div className="flex size-16 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 ring-8 ring-emerald-500/10">
              <CheckCircle2 className="size-8" />
            </div>
            <h2 className="mt-5 text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">Solicitud recibida</h2>
            <p className="mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">
              {organizationName} queda en revisión. Cuando Innover apruebe el comprobante, enviaremos el acceso a {ownerEmail}. Entras con ese correo y la contraseña que acabas de elegir.
            </p>
            <ol className="mt-8 w-full max-w-md space-y-3 text-left">
              {[
                "Revisamos la referencia y la imagen del comprobante.",
                `Te escribimos a ${ownerEmail} cuando el plan quede aprobado.`,
                "Entras al CRM con ese correo y la contraseña de este registro.",
              ].map((item, index) => (
                <li key={item} className="flex gap-3 rounded-2xl border border-slate-200/80 bg-slate-50 px-4 py-3 text-sm dark:border-white/10 dark:bg-white/[0.03]">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-semibold text-white">{index + 1}</span>
                  <span className="text-slate-700 dark:text-slate-200">{item}</span>
                </li>
              ))}
            </ol>
            <div className="mt-8 flex flex-wrap justify-center gap-2">
              <Button type="button" variant="outline" className="rounded-xl" onClick={() => router.push("/")}>
                Volver al inicio
              </Button>
              <Button type="button" className="rounded-xl bg-blue-600 text-white hover:bg-blue-700" asChild>
                <Link href="/crm">Ir a iniciar sesión</Link>
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1">
            <aside className="hidden w-72 shrink-0 flex-col border-r border-slate-200/80 bg-slate-50/80 px-4 py-6 lg:flex dark:border-white/10 dark:bg-white/[0.02]">
              <p className="px-2 text-[11px] font-semibold tracking-[0.14em] text-slate-400 uppercase">Pasos</p>
              <ol className="mt-4 space-y-1" aria-label="Pasos del registro">
                {STEPS.map((item, index) => {
                  const isActive = index === step;
                  const isComplete = index < step;
                  return (
                    <li key={item.title}>
                      <button
                        type="button"
                        onClick={() => handleStepSelect(index)}
                        disabled={!isComplete && !isActive}
                        aria-current={isActive ? "step" : undefined}
                        className={cn(
                          "flex w-full gap-3 rounded-2xl px-2 py-2.5 text-left transition-colors",
                          isActive && "bg-white shadow-sm dark:bg-white/[0.06]",
                          isComplete && "hover:bg-white/80 dark:hover:bg-white/[0.04]",
                          !isComplete && !isActive && "cursor-default",
                        )}
                      >
                        <span
                          className={cn(
                            "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[10px]",
                            isActive && "border-blue-600 bg-blue-600 text-white",
                            isComplete && "border-blue-600 bg-blue-600 text-white",
                            !isActive && !isComplete && "border-slate-300 bg-white text-transparent dark:border-white/20 dark:bg-transparent",
                          )}
                          aria-hidden="true"
                        >
                          {isComplete ? <Check className="size-3" /> : isActive ? <span className="size-1.5 rounded-full bg-white" /> : null}
                        </span>
                        <span className="min-w-0">
                          <span className={cn("block text-sm", isActive ? "font-semibold text-slate-900 dark:text-white" : "font-medium text-slate-500 dark:text-slate-400")}>
                            {index + 1}. {item.title}
                          </span>
                          {isActive ? <span className="mt-1 block text-xs leading-relaxed text-slate-500 dark:text-slate-400">{item.description}</span> : null}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </aside>

            <div className="min-w-0 flex-1 bg-[#f6f7f9] dark:bg-[#0d0b13]">
              <div id="wizard-panel" className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-4 sm:px-6 sm:py-6">
                <div className="lg:hidden">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Paso {step + 1} de {STEPS.length}
                  </p>
                  <ol className="mt-2 flex gap-2 overflow-x-auto pb-1" aria-label="Pasos del registro">
                    {STEPS.map((item, index) => {
                      const isActive = index === step;
                      const isComplete = index < step;
                      return (
                        <li key={item.title} className="shrink-0">
                          <button
                            type="button"
                            onClick={() => handleStepSelect(index)}
                            disabled={!isComplete && !isActive}
                            aria-current={isActive ? "step" : undefined}
                            className={cn(
                              "rounded-full border px-3 py-1 text-xs font-medium",
                              isActive && "border-blue-600 bg-blue-600 text-white",
                              isComplete && "border-blue-200 bg-white text-blue-700 dark:border-blue-500/30 dark:bg-transparent dark:text-blue-300",
                              !isActive && !isComplete && "border-slate-200 bg-white text-slate-400 dark:border-white/10 dark:bg-transparent",
                            )}
                          >
                            {index + 1}. {item.title}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>

                <h2 ref={headingRef} tabIndex={-1} className="sr-only">
                  {STEPS[step]?.title}
                </h2>

                {error ? (
                  <div role="alert" className="flex items-start gap-3 rounded-2xl border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" />
                    <p>{error}</p>
                  </div>
                ) : null}

                {step === 0 ? (
                  <Card className="gap-0 rounded-2xl border-slate-200/80 bg-white py-0 shadow-sm dark:border-white/10 dark:bg-[#16141f]">
                    <CardHeader className="px-5 pt-5 pb-0 sm:px-6">
                      <CardTitle className="text-base text-slate-900 dark:text-white">Datos de la empresa</CardTitle>
                      <CardDescription>Esta información identifica a tu organización dentro de Innover Flow.</CardDescription>
                    </CardHeader>
                    <CardContent className="grid gap-4 px-5 py-5 sm:grid-cols-2 sm:px-6">
                      <WizardField id="organizationName" className="sm:col-span-2" label="Nombre comercial" required error={fieldErrors.organizationName} hint="El nombre con el que te reconocen tus clientes.">
                        <div className="relative">
                          <Building2 className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
                          <Input
                            id="organizationName"
                            value={organizationName}
                            onChange={(event) => {
                              setOrganizationName(event.target.value);
                              clearField("organizationName");
                            }}
                            placeholder="Ej. Fibra Plus Telecom"
                            autoComplete="organization"
                            maxLength={120}
                            aria-invalid={Boolean(fieldErrors.organizationName)}
                            aria-describedby={fieldDescribedBy("organizationName", fieldErrors.organizationName, "El nombre con el que te reconocen tus clientes.")}
                            className={cn(controlClassName, "pl-9", fieldErrors.organizationName && "border-destructive")}
                          />
                        </div>
                      </WizardField>
                      <WizardField id="legalName" label="Razón social" required error={fieldErrors.legalName}>
                        <Input
                          id="legalName"
                          value={legalName}
                          onChange={(event) => {
                            setLegalName(event.target.value);
                            clearField("legalName");
                          }}
                          placeholder="Ej. Fibra Plus, C.A."
                          autoComplete="organization"
                          maxLength={160}
                          aria-invalid={Boolean(fieldErrors.legalName)}
                          aria-describedby={fieldDescribedBy("legalName", fieldErrors.legalName)}
                          className={cn(controlClassName, fieldErrors.legalName && "border-destructive")}
                        />
                      </WizardField>
                      <WizardField id="taxId" label="RIF" required error={fieldErrors.taxId}>
                        <Input
                          id="taxId"
                          value={taxId}
                          onChange={(event) => {
                            setTaxId(event.target.value);
                            clearField("taxId");
                          }}
                          placeholder="J-12345678-9"
                          autoComplete="off"
                          spellCheck={false}
                          maxLength={40}
                          aria-invalid={Boolean(fieldErrors.taxId)}
                          aria-describedby={fieldDescribedBy("taxId", fieldErrors.taxId)}
                          className={cn(controlClassName, fieldErrors.taxId && "border-destructive")}
                        />
                      </WizardField>
                      <WizardField id="phone" label="Teléfono" required error={fieldErrors.phone}>
                        <div className="relative">
                          <Phone className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
                          <Input
                            id="phone"
                            type="tel"
                            value={phone}
                            onChange={(event) => {
                              setPhone(event.target.value);
                              clearField("phone");
                            }}
                            placeholder="0414 000 0000"
                            autoComplete="tel"
                            maxLength={30}
                            aria-invalid={Boolean(fieldErrors.phone)}
                            aria-describedby={fieldDescribedBy("phone", fieldErrors.phone)}
                            className={cn(controlClassName, "pl-9", fieldErrors.phone && "border-destructive")}
                          />
                        </div>
                      </WizardField>
                      <WizardField id="companyEmail" label="Correo de la empresa" required error={fieldErrors.companyEmail}>
                        <div className="relative">
                          <Mail className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
                          <Input
                            id="companyEmail"
                            type="email"
                            value={companyEmail}
                            onChange={(event) => {
                              setCompanyEmail(event.target.value);
                              clearField("companyEmail");
                            }}
                            placeholder="hola@empresa.com"
                            autoComplete="email"
                            maxLength={160}
                            aria-invalid={Boolean(fieldErrors.companyEmail)}
                            aria-describedby={fieldDescribedBy("companyEmail", fieldErrors.companyEmail)}
                            className={cn(controlClassName, "pl-9", fieldErrors.companyEmail && "border-destructive")}
                          />
                        </div>
                      </WizardField>
                      <WizardField id="address" className="sm:col-span-2" label="Dirección" required error={fieldErrors.address}>
                        <div className="relative">
                          <MapPin className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
                          <Input
                            id="address"
                            value={address}
                            onChange={(event) => {
                              setAddress(event.target.value);
                              clearField("address");
                            }}
                            placeholder="Ciudad, avenida y punto de referencia"
                            autoComplete="street-address"
                            maxLength={240}
                            aria-invalid={Boolean(fieldErrors.address)}
                            aria-describedby={fieldDescribedBy("address", fieldErrors.address)}
                            className={cn(controlClassName, "pl-9", fieldErrors.address && "border-destructive")}
                          />
                        </div>
                      </WizardField>
                    </CardContent>
                  </Card>
                ) : null}

                {step === 1 ? (
                  <Card className="gap-0 rounded-2xl border-slate-200/80 bg-white py-0 shadow-sm dark:border-white/10 dark:bg-[#16141f]">
                    <CardHeader className="px-5 pt-5 pb-0 sm:px-6">
                      <CardTitle className="text-base text-slate-900 dark:text-white">Responsable del acceso</CardTitle>
                      <CardDescription>Esta persona entra al CRM cuando Innover apruebe el pago.</CardDescription>
                    </CardHeader>
                    <CardContent className="grid gap-4 px-5 py-5 sm:px-6">
                      <WizardField id="ownerName" label="Nombre del responsable" required error={fieldErrors.ownerName}>
                        <div className="relative">
                          <User className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
                          <Input
                            id="ownerName"
                            value={ownerName}
                            onChange={(event) => {
                              setOwnerName(event.target.value);
                              clearField("ownerName");
                            }}
                            placeholder="Ej. Alejandro Morales"
                            autoComplete="name"
                            maxLength={120}
                            aria-invalid={Boolean(fieldErrors.ownerName)}
                            aria-describedby={fieldDescribedBy("ownerName", fieldErrors.ownerName)}
                            className={cn(controlClassName, "pl-9", fieldErrors.ownerName && "border-destructive")}
                          />
                        </div>
                      </WizardField>
                      <WizardField id="ownerEmail" label="Correo de acceso" required error={fieldErrors.ownerEmail} hint="Con este correo inicia sesión.">
                        <div className="relative">
                          <Mail className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
                          <Input
                            id="ownerEmail"
                            type="email"
                            value={ownerEmail}
                            onChange={(event) => {
                              setOwnerEmail(event.target.value);
                              clearField("ownerEmail");
                            }}
                            placeholder="admin@empresa.com"
                            autoComplete="username"
                            maxLength={160}
                            aria-invalid={Boolean(fieldErrors.ownerEmail)}
                            aria-describedby={fieldDescribedBy("ownerEmail", fieldErrors.ownerEmail, "Con este correo inicia sesión.")}
                            className={cn(controlClassName, "pl-9", fieldErrors.ownerEmail && "border-destructive")}
                          />
                        </div>
                      </WizardField>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <WizardField id="password" label="Contraseña" required error={fieldErrors.password} hint="Mínimo 6 caracteres.">
                          <div className="relative">
                            <LockKeyhole className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
                            <Input
                              id="password"
                              type={showPassword ? "text" : "password"}
                              value={password}
                              onChange={(event) => {
                                setPassword(event.target.value);
                                clearField("password");
                              }}
                              autoComplete="new-password"
                              maxLength={100}
                              aria-invalid={Boolean(fieldErrors.password)}
                              aria-describedby={fieldDescribedBy("password", fieldErrors.password, "Mínimo 6 caracteres.")}
                              className={cn(controlClassName, "pr-10 pl-9", fieldErrors.password && "border-destructive")}
                            />
                            <button
                              type="button"
                              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700 focus-visible:ring-2 focus-visible:ring-blue-600/40 dark:hover:text-white"
                              onClick={() => setShowPassword((current) => !current)}
                              aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                            >
                              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                            </button>
                          </div>
                        </WizardField>
                        <WizardField id="confirmPassword" label="Confirmar contraseña" required error={fieldErrors.confirmPassword}>
                          <div className="relative">
                            <LockKeyhole className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
                            <Input
                              id="confirmPassword"
                              type={showConfirmPassword ? "text" : "password"}
                              value={confirmPassword}
                              onChange={(event) => {
                                setConfirmPassword(event.target.value);
                                clearField("confirmPassword");
                              }}
                              autoComplete="new-password"
                              maxLength={100}
                              aria-invalid={Boolean(fieldErrors.confirmPassword)}
                              aria-describedby={fieldDescribedBy("confirmPassword", fieldErrors.confirmPassword)}
                              className={cn(controlClassName, "pr-10 pl-9", fieldErrors.confirmPassword && "border-destructive")}
                            />
                            <button
                              type="button"
                              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:text-slate-700 focus-visible:ring-2 focus-visible:ring-blue-600/40 dark:hover:text-white"
                              onClick={() => setShowConfirmPassword((current) => !current)}
                              aria-label={showConfirmPassword ? "Ocultar confirmación" : "Mostrar confirmación"}
                            >
                              {showConfirmPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                            </button>
                          </div>
                        </WizardField>
                      </div>
                    </CardContent>
                  </Card>
                ) : null}

                {step === 2 ? (
                  <Card className="gap-0 rounded-2xl border-slate-200/80 bg-white py-0 shadow-sm dark:border-white/10 dark:bg-[#16141f]">
                    <CardHeader className="px-5 pt-5 pb-0 sm:px-6">
                      <CardTitle className="text-base text-slate-900 dark:text-white">Elige un plan</CardTitle>
                      <CardDescription>El API de WhatsApp se paga directo a Meta y no está incluido en esta cuota.</CardDescription>
                    </CardHeader>
                    <CardContent className="px-5 py-5 sm:px-6">
                      <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Plan">
                        {PUBLIC_BILLING_PLANS.map((plan) => {
                          const selected = planCode === plan.code;
                          return (
                            <button
                              key={plan.code}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              onClick={() => setPlanCode(plan.code)}
                              className={cn(
                                "rounded-2xl border p-4 text-left transition",
                                selected
                                  ? "border-blue-600 bg-blue-50 ring-2 ring-blue-600/25 dark:bg-blue-500/10"
                                  : "border-slate-200 bg-white hover:border-slate-300 dark:border-white/10 dark:bg-transparent dark:hover:border-white/20",
                              )}
                            >
                              <span className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900 dark:text-white">{plan.name}</span>
                                {plan.recommended ? (
                                  <Badge className="bg-blue-600 text-white hover:bg-blue-600">Recomendado</Badge>
                                ) : (
                                  <span className={cn("flex size-4 items-center justify-center rounded-full border", selected ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 dark:border-white/20")}>
                                    {selected ? <Check className="size-3" /> : null}
                                  </span>
                                )}
                              </span>
                              <span className="mt-3 block text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                                USD {plan.priceUsd}
                                <span className="text-sm font-medium text-slate-500"> / mes</span>
                              </span>
                              <ul className="mt-3 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                                <li>{plan.credits.toLocaleString("es-VE")} créditos de IA</li>
                                <li>~{plan.approxMessages.toLocaleString("es-VE")} mensajes con la mezcla habitual</li>
                                <li>Soporte {plan.support.toLowerCase()}</li>
                              </ul>
                            </button>
                          );
                        })}
                      </div>
                    </CardContent>
                  </Card>
                ) : null}

                {step === 3 ? (
                  <div className="space-y-4">
                    <Card className="gap-0 rounded-2xl border-blue-500/20 bg-blue-50/80 py-0 shadow-sm dark:border-blue-500/20 dark:bg-blue-500/10">
                      <CardContent className="flex flex-wrap items-end justify-between gap-3 px-5 py-4 sm:px-6">
                        <div>
                          <p className="text-xs font-semibold text-blue-700 dark:text-blue-300">Monto a transferir</p>
                          <p className="mt-1 text-3xl font-bold tracking-tight text-slate-900 dark:text-white">USD {selectedPlan.priceUsd}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">Plan {selectedPlan.name} · mensual. Subir el comprobante no activa el plan.</p>
                        </div>
                      </CardContent>
                    </Card>

                    <Card className="gap-0 rounded-2xl border-slate-200/80 bg-white py-0 shadow-sm dark:border-white/10 dark:bg-[#16141f]">
                      <CardHeader className="px-5 pt-5 pb-0 sm:px-6">
                        <CardTitle className="text-base text-slate-900 dark:text-white">Método de pago</CardTitle>
                        <CardDescription>Transfiere fuera del CRM y conserva la referencia.</CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-3 px-5 py-5 sm:px-6">
                        {methodsError ? <p className="text-sm text-destructive" role="alert">{methodsError}</p> : null}
                        {fieldErrors.paymentMethod ? <p className="text-xs text-destructive" role="alert">{fieldErrors.paymentMethod}</p> : null}
                        {methodsLoading ? (
                          <div className="space-y-2" aria-busy="true" aria-label="Cargando métodos de pago">
                            <div className="h-16 animate-pulse rounded-2xl bg-slate-100 dark:bg-white/5" />
                            <div className="h-16 animate-pulse rounded-2xl bg-slate-100 dark:bg-white/5" />
                          </div>
                        ) : methods.length ? (
                          <div id="paymentMethod" className="grid gap-2" role="radiogroup" aria-label="Método de pago" tabIndex={-1}>
                            {methods.map((method) => {
                              const selected = paymentMethodCode === method.code;
                              const lines = accountLinesFor(method);
                              return (
                                <label
                                  key={method.code}
                                  className={cn(
                                    "cursor-pointer rounded-2xl border p-4 transition",
                                    selected
                                      ? "border-blue-600 bg-blue-50/70 ring-2 ring-blue-600/20 dark:bg-blue-500/10"
                                      : "border-slate-200 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20",
                                  )}
                                >
                                  <span className="flex items-start gap-3">
                                    <input
                                      type="radio"
                                      name="payment-method"
                                      value={method.code}
                                      checked={selected}
                                      onChange={() => {
                                        setPaymentMethodCode(method.code);
                                        clearField("paymentMethod");
                                      }}
                                      className="mt-1 accent-blue-600"
                                    />
                                    <span className="min-w-0 flex-1">
                                      <span className="flex flex-wrap items-center gap-2">
                                        <span className="font-medium text-slate-900 dark:text-white">{method.title}</span>
                                        <Badge variant="outline" className="rounded-md text-[10px] uppercase">{method.currency}</Badge>
                                      </span>
                                      {selected ? (
                                        <span className="mt-2 block space-y-1 text-sm text-slate-600 dark:text-slate-300">
                                          {method.instructions ? <span className="block">{method.instructions}</span> : null}
                                          {lines.map((line) => (
                                            <span key={line} className="block">{line}</span>
                                          ))}
                                        </span>
                                      ) : null}
                                    </span>
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-sm text-slate-500 dark:text-slate-400">No hay métodos de pago publicados.</p>
                        )}
                        {accountLines.length ? (
                          <Button type="button" variant="outline" size="sm" className="rounded-xl" onClick={() => void handleCopyAccount()}>
                            {copiedAccount ? <Check className="size-4" /> : <Copy className="size-4" />}
                            {copiedAccount ? "Datos copiados" : "Copiar datos de la cuenta"}
                          </Button>
                        ) : null}
                      </CardContent>
                    </Card>

                    <Card className="gap-0 rounded-2xl border-slate-200/80 bg-white py-0 shadow-sm dark:border-white/10 dark:bg-[#16141f]">
                      <CardHeader className="px-5 pt-5 pb-0 sm:px-6">
                        <CardTitle className="text-base text-slate-900 dark:text-white">Comprobante</CardTitle>
                        <CardDescription>JPG, PNG o WebP. Máximo 5 MB.</CardDescription>
                      </CardHeader>
                      <CardContent className="grid gap-4 px-5 py-5 sm:px-6">
                        <WizardField id="paymentReference" label="Referencia" required error={fieldErrors.paymentReference}>
                          <Input
                            id="paymentReference"
                            value={paymentReference}
                            onChange={(event) => {
                              setPaymentReference(event.target.value);
                              clearField("paymentReference");
                            }}
                            placeholder="Número del comprobante"
                            spellCheck={false}
                            maxLength={80}
                            aria-invalid={Boolean(fieldErrors.paymentReference)}
                            aria-describedby={fieldDescribedBy("paymentReference", fieldErrors.paymentReference)}
                            className={cn(controlClassName, fieldErrors.paymentReference && "border-destructive")}
                          />
                        </WizardField>
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <Label htmlFor="paymentNote" className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                              Nota
                            </Label>
                            <span className="text-[11px] text-slate-400">{paymentNote.trim().length}/300</span>
                          </div>
                          <Textarea
                            id="paymentNote"
                            value={paymentNote}
                            onChange={(event) => setPaymentNote(event.target.value)}
                            placeholder="Opcional. Algo que debamos ver al revisar el pago."
                            maxLength={300}
                            className="min-h-20 rounded-xl border-slate-200 bg-white shadow-none dark:border-white/10 dark:bg-white/[0.04]"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="receipt" className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                            Imagen del comprobante <span className="text-destructive">*</span>
                          </Label>
                          <label
                            htmlFor="receipt"
                            className={cn(
                              "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed px-4 py-6 text-center transition hover:border-blue-400 hover:bg-blue-50/50 dark:hover:bg-blue-500/5",
                              fieldErrors.receipt ? "border-destructive" : "border-slate-300 dark:border-white/15",
                            )}
                          >
                            <input
                              id="receipt"
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              className="sr-only"
                              aria-invalid={Boolean(fieldErrors.receipt)}
                              aria-describedby={fieldErrors.receipt ? "receipt-error" : undefined}
                              onChange={(event) => handleReceiptChange(event.target.files?.[0] || null)}
                            />
                            {receiptPreview ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={receiptPreview} alt="Vista previa del comprobante" className="max-h-40 rounded-xl object-contain" />
                            ) : (
                              <span className="flex size-10 items-center justify-center rounded-full bg-slate-100 text-slate-500 dark:bg-white/5">
                                <ImagePlus className="size-5" />
                              </span>
                            )}
                            <span className="text-sm font-medium text-slate-800 dark:text-slate-100">
                              {receipt ? receipt.name : "Haz clic para adjuntar el comprobante"}
                            </span>
                            <span className="text-xs text-slate-500">
                              {receipt ? formatBytes(receipt.size) : "JPG, PNG o WebP · 5 MB"}
                            </span>
                          </label>
                          {fieldErrors.receipt ? (
                            <p id="receipt-error" className="text-xs text-destructive" role="alert">{fieldErrors.receipt}</p>
                          ) : null}
                          {receipt ? (
                            <Button type="button" variant="ghost" size="sm" className="rounded-xl" onClick={() => handleReceiptChange(null)}>
                              Quitar archivo
                            </Button>
                          ) : null}
                        </div>
                      </CardContent>
                    </Card>
                  </div>
                ) : null}

                {step === 4 ? (
                  <Card className="gap-0 rounded-2xl border-slate-200/80 bg-white py-0 shadow-sm dark:border-white/10 dark:bg-[#16141f]">
                    <CardHeader className="px-5 pt-5 pb-0 sm:px-6">
                      <CardTitle className="text-base text-slate-900 dark:text-white">Resumen de la solicitud</CardTitle>
                      <CardDescription>Si algo no cuadra, vuelve al paso y corrígelo antes de enviar.</CardDescription>
                    </CardHeader>
                    <CardContent className="px-5 py-2 sm:px-6">
                      {[
                        { label: "Empresa", value: `${organizationName} · ${legalName}`, edit: 0 },
                        { label: "RIF y contacto", value: `${taxId} · ${phone} · ${companyEmail}`, edit: 0 },
                        { label: "Dirección", value: address, edit: 0 },
                        { label: "Acceso", value: `${ownerName} · ${ownerEmail}`, edit: 1 },
                        { label: "Plan", value: `${selectedPlan.name} · USD ${selectedPlan.priceUsd} / mes`, edit: 2 },
                        { label: "Pago", value: `${selectedMethod?.title || paymentMethodCode} · ${paymentReference}`, edit: 3 },
                        { label: "Comprobante", value: receipt ? `${receipt.name} · ${formatBytes(receipt.size)}` : "Sin archivo", edit: 3 },
                      ].map((row) => (
                        <div key={row.label} className="flex items-start justify-between gap-4 border-b border-slate-100 py-3 last:border-0 dark:border-white/5">
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{row.label}</p>
                            <p className="mt-1 text-sm font-medium break-words text-slate-900 dark:text-white">{row.value}</p>
                          </div>
                          <Button type="button" variant="ghost" size="sm" className="shrink-0 rounded-xl" onClick={() => handleStepSelect(row.edit)}>
                            Editar
                          </Button>
                        </div>
                      ))}
                      {paymentNote.trim() ? (
                        <p className="py-3 text-sm text-slate-600 dark:text-slate-300">
                          <span className="text-slate-500">Nota: </span>
                          {paymentNote.trim()}
                        </p>
                      ) : null}
                      {accountLines.length ? <p className="pb-4 text-xs text-slate-500 dark:text-slate-400">{accountLines.join(" · ")}</p> : null}
                    </CardContent>
                  </Card>
                ) : null}
              </div>
            </div>
          </div>
        )}

      </form>

      <AlertDialog open={leaveHref !== null} onOpenChange={(open) => { if (!open) setLeaveHref(null); }}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>¿Descartar el registro?</AlertDialogTitle>
            <AlertDialogDescription>
              Los datos que escribiste se pierden. La solicitud no se envía hasta el último paso.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl">Seguir editando</AlertDialogCancel>
            <AlertDialogAction className="rounded-xl bg-blue-600 text-white hover:bg-blue-700" onClick={handleConfirmLeave}>
              Descartar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
};
