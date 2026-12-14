"use client";

import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";

export type PlatformPaymentMethodRow = {
  code: string;
  title: string;
  instructions: string | null;
  holderName: string | null;
  email: string | null;
  phone: string | null;
  document: string | null;
  bankName: string | null;
  accountNumber: string | null;
  currency: "USD" | "VES";
  isEnabled: boolean;
  sortOrder: number;
};

const emptyDraft = (): PlatformPaymentMethodRow => ({
  code: "",
  title: "",
  instructions: "",
  holderName: "",
  email: "",
  phone: "",
  document: "",
  bankName: "",
  accountNumber: "",
  currency: "USD",
  isEnabled: true,
  sortOrder: 0,
});

const toPayload = (draft: PlatformPaymentMethodRow) => ({
  code: draft.code.trim(),
  title: draft.title.trim(),
  instructions: draft.instructions || "",
  holderName: draft.holderName || "",
  email: draft.email || "",
  phone: draft.phone || "",
  document: draft.document || "",
  bankName: draft.bankName || "",
  accountNumber: draft.accountNumber || "",
  currency: draft.currency,
  isEnabled: draft.isEnabled,
  sortOrder: Number(draft.sortOrder) || 0,
});

export const PaymentMethodsPanel = ({
  methods,
  onSaved,
}: {
  methods: PlatformPaymentMethodRow[];
  onSaved: () => Promise<void>;
}) => {
  const [draft, setDraft] = useState<PlatformPaymentMethodRow | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) return;
    setIsSaving(true);
    try {
      const isNew = !methods.some((method) => method.code === draft.code);
      const response = await fetch(
        isNew ? "/api/admin/payment-methods" : `/api/admin/payment-methods/${draft.code}`,
        {
          method: isNew ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(toPayload(draft)),
        },
      );
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.error(payload.error || "No se pudo guardar el método");
        return;
      }
      toast.success("Método de pago guardado");
      setDraft(null);
      await onSaved();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <section className="space-y-4" aria-label="Métodos de pago">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Estas cuentas aparecen en el paso de pago del registro. Desactivar un método lo oculta sin borrar los pagos ya hechos.
        </p>
        <Button type="button" onClick={() => setDraft(emptyDraft())}>Nuevo método</Button>
      </div>
      <ul className="space-y-3">
        {methods.map((method) => (
          <li key={method.code} className="rounded-2xl border border-border p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-medium">{method.title}</p>
                <p className="text-xs text-muted-foreground">{method.code} · {method.currency}</p>
                <p className="mt-2 text-sm text-muted-foreground">{method.instructions}</p>
                <p className="mt-1 text-sm">
                  {[method.holderName, method.email, method.phone, method.bankName, method.accountNumber].filter(Boolean).join(" · ") || "Sin datos de cuenta"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="outline">{method.isEnabled ? "Visible" : "Oculto"}</Badge>
                <Button type="button" size="sm" variant="outline" onClick={() => setDraft(method)}>
                  Editar
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      {draft ? (
        <form className="grid gap-3 rounded-2xl border border-border p-4 sm:grid-cols-2" onSubmit={handleSubmit}>
          <div className="space-y-1.5">
            <Label htmlFor="method-code">Código</Label>
            <Input id="method-code" value={draft.code} disabled={methods.some((method) => method.code === draft.code)} onChange={(event) => setDraft({ ...draft, code: event.target.value })} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-title">Nombre</Label>
            <Input id="method-title" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-currency">Moneda</Label>
            <select id="method-currency" className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm" value={draft.currency} onChange={(event) => setDraft({ ...draft, currency: event.target.value as "USD" | "VES" })}>
              <option value="USD">USD</option>
              <option value="VES">VES</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-order">Orden</Label>
            <Input id="method-order" type="number" value={draft.sortOrder} onChange={(event) => setDraft({ ...draft, sortOrder: Number(event.target.value) })} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="method-instructions">Instrucciones</Label>
            <Input id="method-instructions" value={draft.instructions || ""} onChange={(event) => setDraft({ ...draft, instructions: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-holder">Titular</Label>
            <Input id="method-holder" value={draft.holderName || ""} onChange={(event) => setDraft({ ...draft, holderName: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-email">Correo</Label>
            <Input id="method-email" value={draft.email || ""} onChange={(event) => setDraft({ ...draft, email: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-phone">Teléfono</Label>
            <Input id="method-phone" value={draft.phone || ""} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-document">Documento</Label>
            <Input id="method-document" value={draft.document || ""} onChange={(event) => setDraft({ ...draft, document: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-bank">Banco</Label>
            <Input id="method-bank" value={draft.bankName || ""} onChange={(event) => setDraft({ ...draft, bankName: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-account">Cuenta</Label>
            <Input id="method-account" value={draft.accountNumber || ""} onChange={(event) => setDraft({ ...draft, accountNumber: event.target.value })} />
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={draft.isEnabled} onChange={(event) => setDraft({ ...draft, isEnabled: event.target.checked })} />
            Visible en el registro
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" disabled={isSaving}>{isSaving ? "Guardando…" : "Guardar"}</Button>
            <Button type="button" variant="outline" onClick={() => setDraft(null)}>Cancelar</Button>
          </div>
        </form>
      ) : null}
    </section>
  );
};
