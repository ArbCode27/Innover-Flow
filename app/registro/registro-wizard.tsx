"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PUBLIC_BILLING_PLANS, type PublicBillingPlanCode } from "@/lib/billing/plans";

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

const STEPS = ["Empresa", "Responsable", "Plan", "Pago", "Confirmación"] as const;

const emptyAccount = (method: PaymentMethod) =>
  [
    method.holderName ? `Titular: ${method.holderName}` : "",
    method.email ? `Correo: ${method.email}` : "",
    method.phone ? `Teléfono: ${method.phone}` : "",
    method.document ? `Documento: ${method.document}` : "",
    method.bankName ? `Banco: ${method.bankName}` : "",
    method.accountNumber ? `Cuenta: ${method.accountNumber}` : "",
  ].filter(Boolean);

export const RegistroWizard = () => {
  const searchParams = useSearchParams();
  const initialPlan = searchParams.get("plan") === "empresarial" ? "empresarial" : "profesional";
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDone, setIsDone] = useState(false);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [methodsError, setMethodsError] = useState("");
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
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedPlan = PUBLIC_BILLING_PLANS.find((plan) => plan.code === planCode) || PUBLIC_BILLING_PLANS[0];
  const selectedMethod = methods.find((method) => method.code === paymentMethodCode) || null;
  const accountLines = useMemo(() => (selectedMethod ? emptyAccount(selectedMethod) : []), [selectedMethod]);

  const handleNext = () => {
    setError("");
    if (step === 0 && (!organizationName.trim() || !legalName.trim() || taxId.trim().length < 3 || phone.trim().length < 7 || !companyEmail.includes("@") || address.trim().length < 4)) {
      setError("Completa los datos de la empresa.");
      return;
    }
    if (step === 1 && (ownerName.trim().length < 2 || !ownerEmail.includes("@") || password.length < 6 || password !== confirmPassword)) {
      setError(password !== confirmPassword ? "Las contraseñas no coinciden." : "Completa el responsable y una contraseña de al menos 6 caracteres.");
      return;
    }
    if (step === 3 && (!selectedMethod || paymentReference.trim().length < 4 || !receipt)) {
      setError(methods.length ? "Elige el método, escribe la referencia y adjunta el comprobante." : "Innover todavía no publicó métodos de pago.");
      return;
    }
    setStep((current) => Math.min(current + 1, STEPS.length - 1));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!receipt || isSubmitting) return;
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

  if (isDone) {
    return (
      <main className="min-h-svh bg-background px-4 py-16 text-foreground">
        <section className="mx-auto max-w-lg rounded-3xl border border-border p-8">
          <h1 className="text-2xl font-semibold">Solicitud recibida</h1>
          <p className="mt-3 text-sm text-muted-foreground">
            {organizationName} queda en revisión. Cuando Innover apruebe el comprobante, enviaremos el acceso a {ownerEmail}. Entras con ese correo y la contraseña que acabas de elegir.
          </p>
          <Button className="mt-6" asChild>
            <Link href="/">Volver al inicio</Link>
          </Button>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-svh bg-background px-4 py-10 text-foreground">
      <form className="mx-auto flex w-full max-w-2xl flex-col gap-6" onSubmit={handleSubmit}>
        <header>
          <p className="text-sm text-muted-foreground">
            <Link href="/" className="underline-offset-4 hover:underline">Inicio</Link>
          </p>
          <h1 className="mt-2 text-2xl font-semibold">Registrar organización</h1>
          <ol className="mt-4 flex flex-wrap gap-2" aria-label="Pasos del registro">
            {STEPS.map((label, index) => (
              <li key={label}>
                <span className={`rounded-full px-3 py-1 text-xs ${index === step ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                  {index + 1}. {label}
                </span>
              </li>
            ))}
          </ol>
        </header>

        {error ? <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">{error}</p> : null}

        {step === 0 ? (
          <section className="grid gap-4 sm:grid-cols-2" aria-label="Empresa">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="organization-name">Nombre comercial</Label>
              <Input id="organization-name" value={organizationName} onChange={(event) => setOrganizationName(event.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="legal-name">Razón social</Label>
              <Input id="legal-name" value={legalName} onChange={(event) => setLegalName(event.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tax-id">RIF</Label>
              <Input id="tax-id" value={taxId} onChange={(event) => setTaxId(event.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="company-phone">Teléfono</Label>
              <Input id="company-phone" value={phone} onChange={(event) => setPhone(event.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="company-email">Correo de la empresa</Label>
              <Input id="company-email" type="email" value={companyEmail} onChange={(event) => setCompanyEmail(event.target.value)} required />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="address">Dirección</Label>
              <Input id="address" value={address} onChange={(event) => setAddress(event.target.value)} required />
            </div>
          </section>
        ) : null}

        {step === 1 ? (
          <section className="grid gap-4" aria-label="Responsable">
            <div className="space-y-1.5">
              <Label htmlFor="owner-name">Nombre del responsable</Label>
              <Input id="owner-name" value={ownerName} onChange={(event) => setOwnerName(event.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="owner-email">Correo de acceso</Label>
              <Input id="owner-email" type="email" autoComplete="username" value={ownerEmail} onChange={(event) => setOwnerEmail(event.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="owner-password">Contraseña</Label>
              <Input id="owner-password" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="owner-password-confirm">Confirmar contraseña</Label>
              <Input id="owner-password-confirm" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required />
            </div>
          </section>
        ) : null}

        {step === 2 ? (
          <section className="grid gap-3 sm:grid-cols-2" aria-label="Plan">
            {PUBLIC_BILLING_PLANS.map((plan) => (
              <button
                key={plan.code}
                type="button"
                role="radio"
                aria-checked={planCode === plan.code}
                onClick={() => setPlanCode(plan.code)}
                className={`rounded-2xl border p-4 text-left ${planCode === plan.code ? "border-primary ring-2 ring-primary/30" : "border-border"}`}
              >
                <span className="block font-semibold">{plan.name}</span>
                <span className="mt-1 block text-sm">USD {plan.priceUsd} / mes</span>
                <span className="mt-1 block text-xs text-muted-foreground">{plan.credits.toLocaleString("es-VE")} créditos</span>
              </button>
            ))}
          </section>
        ) : null}

        {step === 3 ? (
          <section className="space-y-4" aria-label="Pago">
            <p className="text-sm text-muted-foreground">
              Transfiere USD {selectedPlan.priceUsd} fuera del CRM y adjunta la imagen del comprobante. Subirla no activa el plan.
            </p>
            {methodsError ? <p className="text-sm text-destructive" role="alert">{methodsError}</p> : null}
            {methods.length ? (
              <div className="grid gap-3">
                {methods.map((method) => (
                  <label key={method.code} className={`rounded-2xl border p-4 ${paymentMethodCode === method.code ? "border-primary" : "border-border"}`}>
                    <span className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="payment-method"
                        value={method.code}
                        checked={paymentMethodCode === method.code}
                        onChange={() => setPaymentMethodCode(method.code)}
                      />
                      <span className="font-medium">{method.title}</span>
                      <span className="text-xs text-muted-foreground">{method.currency}</span>
                    </span>
                    {paymentMethodCode === method.code ? (
                      <span className="mt-3 block space-y-1 text-sm text-muted-foreground">
                        {method.instructions ? <span className="block">{method.instructions}</span> : null}
                        {emptyAccount(method).map((line) => <span key={line} className="block">{line}</span>)}
                      </span>
                    ) : null}
                  </label>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No hay métodos de pago publicados.</p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="payment-reference">Referencia</Label>
              <Input id="payment-reference" value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="payment-note">Nota</Label>
              <Input id="payment-note" value={paymentNote} onChange={(event) => setPaymentNote(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="receipt">Imagen del comprobante</Label>
              <Input
                id="receipt"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(event) => setReceipt(event.target.files?.[0] || null)}
                required
              />
            </div>
          </section>
        ) : null}

        {step === 4 ? (
          <section className="space-y-2 text-sm" aria-label="Confirmación">
            <p><span className="text-muted-foreground">Empresa: </span>{organizationName} · {legalName}</p>
            <p><span className="text-muted-foreground">RIF: </span>{taxId}</p>
            <p><span className="text-muted-foreground">Acceso: </span>{ownerName} · {ownerEmail}</p>
            <p><span className="text-muted-foreground">Plan: </span>{selectedPlan.name} · USD {selectedPlan.priceUsd}</p>
            <p><span className="text-muted-foreground">Pago: </span>{selectedMethod?.title || paymentMethodCode} · {paymentReference}</p>
            {accountLines.length ? <p className="text-muted-foreground">{accountLines.join(" · ")}</p> : null}
            <p><span className="text-muted-foreground">Comprobante: </span>{receipt?.name}</p>
          </section>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {step > 0 ? (
            <Button type="button" variant="outline" onClick={() => setStep((current) => current - 1)}>
              Atrás
            </Button>
          ) : null}
          {step < STEPS.length - 1 ? (
            <Button type="button" onClick={handleNext}>Continuar</Button>
          ) : (
            <Button type="submit" disabled={isSubmitting || !receipt}>
              {isSubmitting ? "Enviando…" : "Enviar solicitud"}
            </Button>
          )}
        </div>
      </form>
    </main>
  );
};
