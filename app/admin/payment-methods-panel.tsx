"use client";

import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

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

  const fieldClassName = "h-10 rounded-xl";

  return (
    <section className="space-y-4" aria-label="Métodos de pago">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 shadow-sm dark:border-white/10 dark:bg-[#16141f]">
        <p className="max-w-xl text-sm text-slate-500 dark:text-slate-400">
          Estas cuentas aparecen en el paso de pago del registro. Ocultar un método no borra los pagos ya hechos.
        </p>
        <Button type="button" className="rounded-xl bg-blue-600 text-white hover:bg-blue-700" onClick={() => setDraft(emptyDraft())}>Nuevo método</Button>
      </div>
      {methods.length ? (
        <ul className="grid gap-3">
          {methods.map((method) => (
            <li key={method.code} className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-[#16141f]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-slate-900 dark:text-white">{method.title}</p>
                    <Badge variant="outline" className="rounded-full">{method.currency}</Badge>
                    <Badge variant="outline" className={method.isEnabled ? "rounded-full border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "rounded-full"}>
                      {method.isEnabled ? "Visible" : "Oculto"}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{method.code}</p>
                  {method.instructions ? <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{method.instructions}</p> : null}
                  <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">
                    {[method.holderName, method.email, method.phone, method.bankName, method.accountNumber].filter(Boolean).join(" · ") || "Sin datos de cuenta"}
                  </p>
                </div>
                <Button type="button" size="sm" variant="outline" className="rounded-xl" onClick={() => setDraft(method)}>
                  Editar
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500 dark:border-white/15 dark:bg-[#16141f]">
          Todavía no hay métodos publicados.
        </p>
      )}

      <Dialog open={Boolean(draft)} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto rounded-2xl sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{draft && methods.some((method) => method.code === draft.code) ? "Editar método" : "Nuevo método"}</DialogTitle>
            <DialogDescription>Estos datos se muestran al cliente cuando elige cómo pagar.</DialogDescription>
          </DialogHeader>
          {draft ? (
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={handleSubmit}>
          <div className="space-y-1.5">
            <Label htmlFor="method-code">Código</Label>
            <Input id="method-code" className={fieldClassName} value={draft.code} disabled={methods.some((method) => method.code === draft.code)} onChange={(event) => setDraft({ ...draft, code: event.target.value })} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-title">Nombre</Label>
            <Input id="method-title" className={fieldClassName} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-currency">Moneda</Label>
            <select id="method-currency" className="h-10 w-full rounded-xl border border-slate-200 bg-transparent px-3 text-sm dark:border-white/10" value={draft.currency} onChange={(event) => setDraft({ ...draft, currency: event.target.value as "USD" | "VES" })}>
              <option value="USD">USD</option>
              <option value="VES">VES</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-order">Orden</Label>
            <Input id="method-order" className={fieldClassName} type="number" value={draft.sortOrder} onChange={(event) => setDraft({ ...draft, sortOrder: Number(event.target.value) })} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="method-instructions">Instrucciones</Label>
            <Input id="method-instructions" className={fieldClassName} value={draft.instructions || ""} onChange={(event) => setDraft({ ...draft, instructions: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-holder">Titular</Label>
            <Input id="method-holder" className={fieldClassName} value={draft.holderName || ""} onChange={(event) => setDraft({ ...draft, holderName: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-email">Correo</Label>
            <Input id="method-email" className={fieldClassName} value={draft.email || ""} onChange={(event) => setDraft({ ...draft, email: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-phone">Teléfono</Label>
            <Input id="method-phone" className={fieldClassName} value={draft.phone || ""} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-document">Documento</Label>
            <Input id="method-document" className={fieldClassName} value={draft.document || ""} onChange={(event) => setDraft({ ...draft, document: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-bank">Banco</Label>
            <Input id="method-bank" className={fieldClassName} value={draft.bankName || ""} onChange={(event) => setDraft({ ...draft, bankName: event.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-account">Cuenta</Label>
            <Input id="method-account" className={fieldClassName} value={draft.accountNumber || ""} onChange={(event) => setDraft({ ...draft, accountNumber: event.target.value })} />
          </div>
          <div className="flex items-center justify-between gap-3 sm:col-span-2">
            <Label htmlFor="method-enabled">Visible en el registro</Label>
            <Switch id="method-enabled" checked={draft.isEnabled} onCheckedChange={(checked) => setDraft({ ...draft, isEnabled: checked })} />
          </div>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" className="rounded-xl" onClick={() => setDraft(null)}>Cancelar</Button>
            <Button type="submit" className="rounded-xl bg-blue-600 text-white hover:bg-blue-700" disabled={isSaving}>{isSaving ? "Guardando…" : "Guardar"}</Button>
          </DialogFooter>
        </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
};
