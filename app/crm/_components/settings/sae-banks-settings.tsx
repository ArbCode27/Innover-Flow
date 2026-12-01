"use client";

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { Download } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  isSaePagoMovilComplete,
  saeAccountBankLabel,
  type SaeBankAccount,
} from "../../_lib/sae-account-payments";
import { CRM_DIALOG, CRM_SURFACES } from "../../_lib/crm-theme";
import { CrmButton } from "../shared/crm-button";

const pagoMovilSchema = z.object({
  phone: z
    .string()
    .trim()
    .min(7, "Indica el teléfono del pago móvil")
    .max(40, "El teléfono es demasiado largo"),
  document: z
    .string()
    .trim()
    .min(5, "Indica la cédula o el RIF")
    .max(40, "La cédula o el RIF es demasiado largo"),
  holder_name: z
    .string()
    .trim()
    .min(3, "Indica el titular")
    .max(120, "El titular es demasiado largo"),
  notes: z.string().max(500, "Las notas son demasiado largas").optional(),
});

type PagoMovilValues = z.infer<typeof pagoMovilSchema>;

type SaeUseValue = "none" | "pago_movil" | "transferencia";

const useValue = (account: SaeBankAccount): SaeUseValue =>
  account.app_method || "none";

const statusLabel = (account: SaeBankAccount) => {
  if (account.app_method === "transferencia") {
    return account.numero_cuenta
      ? "Visible en la app como transferencia"
      : "SAE no trajo número de cuenta";
  }
  if (account.app_method === "pago_movil") {
    return isSaePagoMovilComplete(account)
      ? "Visible en la app como pago móvil"
      : "Faltan teléfono, cédula o titular";
  }
  return "Sin publicar en la app";
};

const SaePagoMovilDialog = ({
  account,
  isSaving,
  onOpenChange,
  onSubmit,
}: {
  account: SaeBankAccount | null;
  isSaving: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (values: PagoMovilValues) => Promise<void>;
}) => {
  const form = useForm<PagoMovilValues>({
    resolver: zodResolver(pagoMovilSchema),
    defaultValues: {
      phone: "",
      document: "",
      holder_name: "",
      notes: "",
    },
  });

  useEffect(() => {
    if (!account) return;
    form.reset({
      phone: account.phone || "",
      document: account.document || "",
      holder_name: account.holder_name || "",
      notes: account.notes || "",
    });
  }, [account, form]);

  const handleSubmit = form.handleSubmit(async (values) => {
    await onSubmit(values);
  });

  return (
    <Dialog open={Boolean(account)} onOpenChange={onOpenChange}>
      <DialogContent className={`${CRM_DIALOG} sm:max-w-lg`}>
        <DialogHeader>
          <DialogTitle>Datos de pago móvil</DialogTitle>
        </DialogHeader>
        {account ? (
          <form className="grid gap-4" onSubmit={(event) => void handleSubmit(event)}>
            <p className={`text-sm ${CRM_SURFACES.textMuted}`}>
              {saeAccountBankLabel(account)} llega desde SAE. Completa el
              teléfono, la cédula o RIF y el titular que verá el cliente.
            </p>
            <div className="grid gap-1.5">
              <Label htmlFor="sae-pm-phone">Teléfono</Label>
              <Input
                id="sae-pm-phone"
                disabled={isSaving}
                placeholder="0412 0000000"
                className={CRM_SURFACES.input}
                {...form.register("phone")}
              />
              {form.formState.errors.phone ? (
                <p className="text-xs text-destructive">
                  {form.formState.errors.phone.message}
                </p>
              ) : null}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="sae-pm-document">Cédula / RIF</Label>
              <Input
                id="sae-pm-document"
                disabled={isSaving}
                placeholder="J-12345678-9"
                className={CRM_SURFACES.input}
                {...form.register("document")}
              />
              {form.formState.errors.document ? (
                <p className="text-xs text-destructive">
                  {form.formState.errors.document.message}
                </p>
              ) : null}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="sae-pm-holder">Titular</Label>
              <Input
                id="sae-pm-holder"
                disabled={isSaving}
                placeholder="Nombre del titular"
                className={CRM_SURFACES.input}
                {...form.register("holder_name")}
              />
              {form.formState.errors.holder_name ? (
                <p className="text-xs text-destructive">
                  {form.formState.errors.holder_name.message}
                </p>
              ) : null}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="sae-pm-notes">Notas para el cliente</Label>
              <Textarea
                id="sae-pm-notes"
                rows={2}
                disabled={isSaving}
                placeholder="Instrucciones adicionales (opcional)"
                className={CRM_SURFACES.input}
                {...form.register("notes")}
              />
            </div>
            <DialogFooter className="gap-2 sm:gap-2">
              <CrmButton
                type="button"
                variant="secondary"
                disabled={isSaving}
                onClick={() => onOpenChange(false)}
              >
                Cancelar
              </CrmButton>
              <CrmButton type="submit" variant="primary" disabled={isSaving}>
                {isSaving ? "Guardando…" : "Guardar pago móvil"}
              </CrmButton>
            </DialogFooter>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
};

export const SaeBanksSettings = ({
  accounts,
  canEdit,
  onAccountsChange,
}: {
  accounts: SaeBankAccount[];
  canEdit: boolean;
  onAccountsChange: Dispatch<SetStateAction<SaeBankAccount[]>>;
}) => {
  const [isImporting, setIsImporting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<SaeBankAccount | null>(null);

  const replaceAccount = (account: SaeBankAccount) => {
    onAccountsChange((current) => {
      const exists = current.some((item) => item.id_cuba === account.id_cuba);
      if (!exists) return [...current, account];
      return current.map((item) =>
        item.id_cuba === account.id_cuba ? account : item,
      );
    });
  };

  const handleImport = async () => {
    if (!canEdit || isImporting) return;
    setIsImporting(true);
    try {
      const response = await fetch("/api/crm/payment-methods/sae", {
        method: "POST",
      });
      const payload = (await response.json()) as {
        accounts?: SaeBankAccount[];
        error?: string | null;
      };
      if (!response.ok) {
        throw new Error(payload.error || "No se pudieron importar los bancos");
      }
      onAccountsChange(payload.accounts || []);
      if (payload.error) {
        toast.error(payload.error);
      } else {
        const count = payload.accounts?.length || 0;
        toast.success(
          count === 1
            ? "Se importó 1 banco de SAE"
            : `Se importaron ${count} bancos de SAE`,
        );
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "No se pudieron importar los bancos",
      );
    } finally {
      setIsImporting(false);
    }
  };

  const saveUse = async (body: {
    id_cuba: string;
    app_method: "pago_movil" | "transferencia" | null;
    phone?: string | null;
    document?: string | null;
    holder_name?: string | null;
    notes?: string | null;
  }) => {
    setBusyId(body.id_cuba);
    try {
      const response = await fetch("/api/crm/payment-methods/sae", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json()) as {
        account?: SaeBankAccount;
        error?: string;
      };
      if (!response.ok || !payload.account) {
        throw new Error(payload.error || "No se pudo guardar el banco");
      }
      replaceAccount(payload.account);
      return payload.account;
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "No se pudo guardar el banco",
      );
      return null;
    } finally {
      setBusyId(null);
    }
  };

  const handleUseChange = async (account: SaeBankAccount, value: SaeUseValue) => {
    if (!canEdit || busyId) return;
    if (value === "pago_movil") {
      setEditing(account);
      return;
    }
    const saved = await saveUse({
      id_cuba: account.id_cuba,
      app_method: value === "none" ? null : "transferencia",
    });
    if (!saved) return;
    toast.success(
      value === "transferencia"
        ? `${saeAccountBankLabel(account)} se publicó como transferencia`
        : `${saeAccountBankLabel(account)} ya no se muestra en la app`,
    );
  };

  const handlePagoMovilSubmit = async (values: PagoMovilValues) => {
    if (!editing) return;
    const saved = await saveUse({
      id_cuba: editing.id_cuba,
      app_method: "pago_movil",
      phone: values.phone,
      document: values.document,
      holder_name: values.holder_name,
      notes: values.notes?.trim() || null,
    });
    if (!saved) return;
    toast.success(`${saeAccountBankLabel(editing)} se publicó como pago móvil`);
    setEditing(null);
  };

  return (
    <div className={`grid gap-3 rounded-xl border p-3 ${CRM_SURFACES.border}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-sm font-medium">Bancos de SAE</p>
          <p className={`mt-1 text-xs ${CRM_SURFACES.textMuted}`}>
            Importa las cuentas registradas en SAE y elige si cada una se
            ofrece como pago móvil o como transferencia. En pago móvil completa
            teléfono, cédula y titular.
          </p>
        </div>
        {canEdit ? (
          <CrmButton
            type="button"
            variant="secondary"
            disabled={isImporting || Boolean(busyId)}
            onClick={() => void handleImport()}
          >
            <Download className="size-3.5" aria-hidden="true" />
            {isImporting ? "Importando…" : "Importar bancos"}
          </CrmButton>
        ) : null}
      </div>

      {accounts.length ? (
        <ul className="grid gap-2">
          {accounts.map((account) => {
            const bank = saeAccountBankLabel(account);
            const selectId = `sae-use-${account.id_cuba}`;
            const isBusy = busyId === account.id_cuba;
            return (
              <li
                key={account.id_cuba}
                className={`grid gap-3 rounded-xl border p-3 md:grid-cols-[minmax(0,1fr)_220px_auto] md:items-center ${CRM_SURFACES.border}`}
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{bank}</p>
                  <p className="font-mono text-xs">
                    {account.numero_cuenta || "Sin número de cuenta"}
                  </p>
                  <p className={`text-xs ${CRM_SURFACES.textMuted}`}>
                    {statusLabel(account)}
                    {account.app_method === "pago_movil" && account.phone
                      ? ` · ${account.phone}`
                      : ""}
                  </p>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={selectId} className="sr-only">
                    Uso de {bank} en la app
                  </Label>
                  <Select
                    value={useValue(account)}
                    disabled={!canEdit || isBusy || isImporting}
                    onValueChange={(value) =>
                      void handleUseChange(account, value as SaeUseValue)
                    }
                  >
                    <SelectTrigger id={selectId} className={`w-full ${CRM_SURFACES.input}`}>
                      <SelectValue placeholder="Uso en la app" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Sin publicar</SelectItem>
                      <SelectItem value="pago_movil">Pago móvil</SelectItem>
                      <SelectItem value="transferencia" disabled={!account.numero_cuenta}>
                        Transferencia
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {account.app_method === "pago_movil" && canEdit ? (
                  <CrmButton
                    type="button"
                    variant="secondary"
                    disabled={isBusy || isImporting}
                    aria-label={`Editar datos de pago móvil de ${bank}`}
                    onClick={() => setEditing(account)}
                  >
                    Editar datos
                  </CrmButton>
                ) : (
                  <span className="hidden md:block" />
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={`text-sm ${CRM_SURFACES.textMuted}`}>
          Todavía no hay bancos importados. Usa Importar bancos para traer las
          cuentas registradas en SAE.
        </p>
      )}

      <SaePagoMovilDialog
        account={editing}
        isSaving={Boolean(editing && busyId === editing.id_cuba)}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        onSubmit={handlePagoMovilSubmit}
      />
    </div>
  );
};
