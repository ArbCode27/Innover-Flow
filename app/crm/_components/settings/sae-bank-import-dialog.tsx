"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CRM_DIALOG, CRM_SURFACES } from "../../_lib/crm-theme";
import type { SaeBankAccount } from "../../_lib/sae-account-payments";
import { CrmButton } from "../shared/crm-button";

type CatalogAccount = {
  id_cuba: string;
  banco: string;
  numero_cuenta: string;
};

type FranchiseOption = {
  id: string;
  name: string;
  saeFranchiseName: string | null;
};

type ImportPreview = {
  catalog: CatalogAccount[];
  currentOrganization: { id: string; name: string };
  franchises: FranchiseOption[];
  assignments: Array<{ id_cuba: string; organization_id: string }>;
  error?: string;
};

const SKIP = "skip";

const franchiseLabel = (franchise: FranchiseOption) =>
  franchise.saeFranchiseName && franchise.saeFranchiseName !== franchise.name
    ? `${franchise.name} · ${franchise.saeFranchiseName}`
    : franchise.name;

export const SaeBankImportDialog = ({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: (accounts: SaeBankAccount[]) => void;
}) => {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const load = async () => {
      setIsLoading(true);
      setError(null);
      setPreview(null);
      try {
        const response = await fetch("/api/crm/payment-methods/sae", { cache: "no-store" });
        const payload = (await response.json()) as ImportPreview;
        if (!response.ok) throw new Error(payload.error || "No se pudieron consultar los bancos");
        if (cancelled) return;
        const assigned = new Map(
          (payload.assignments || []).map((item) => [item.id_cuba, item.organization_id]),
        );
        const next: Record<string, string> = {};
        for (const account of payload.catalog || []) {
          next[account.id_cuba] = assigned.get(account.id_cuba) || SKIP;
        }
        setPreview(payload);
        setChoices(next);
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "No se pudieron consultar los bancos");
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleSave = async () => {
    if (!preview || isSaving) return;
    const selections = Object.entries(choices)
      .filter(([, organizationId]) => organizationId && organizationId !== SKIP)
      .map(([idCuba, organizationId]) => ({
        id_cuba: idCuba,
        organization_id: organizationId,
      }));
    if (!selections.length) {
      toast.error("Elige la franquicia de al menos un banco");
      return;
    }
    setIsSaving(true);
    try {
      const response = await fetch("/api/crm/payment-methods/sae", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selections }),
      });
      const payload = (await response.json()) as {
        accounts?: SaeBankAccount[];
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error || "No se pudieron importar los bancos");
      onImported(payload.accounts || []);
      toast.success(
        selections.length === 1
          ? "Se asignó 1 banco"
          : `Se asignaron ${selections.length} bancos`,
      );
      onOpenChange(false);
    } catch (saveError) {
      toast.error(saveError instanceof Error ? saveError.message : "No se pudieron importar los bancos");
    } finally {
      setIsSaving(false);
    }
  };

  const destinations: FranchiseOption[] = preview
    ? [
        { ...preview.currentOrganization, saeFranchiseName: null },
        ...preview.franchises.filter((item) => item.id !== preview.currentOrganization.id),
      ]
    : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`${CRM_DIALOG} flex max-h-[min(92vh,820px)] flex-col gap-4 sm:max-w-3xl`}>
        <DialogHeader>
          <DialogTitle>Importar bancos de SAE</DialogTitle>
          <DialogDescription className={CRM_SURFACES.textMuted}>
            Estas cuentas pueden pertenecer a franquicias distintas. Elige dónde se guarda cada una.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>Consultando las cuentas de SAE…</p>
        ) : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {preview && !preview.catalog.length ? (
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>SAE no devolvió cuentas bancarias.</p>
        ) : null}

        {preview?.catalog.length ? (
          <ul className="grid min-h-0 flex-1 gap-2 overflow-y-auto pr-1">
            {preview.catalog.map((account) => {
              const selectId = `sae-import-${account.id_cuba}`;
              return (
                <li
                  key={account.id_cuba}
                  className={`grid gap-3 rounded-xl border p-3 md:grid-cols-[minmax(0,1fr)_240px] md:items-center ${CRM_SURFACES.border}`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{account.banco || "Banco sin nombre"}</p>
                    <p className="font-mono text-xs">{account.numero_cuenta || "Sin número de cuenta"}</p>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={selectId} className="sr-only">
                      Franquicia de {account.banco} {account.numero_cuenta}
                    </Label>
                    <Select
                      value={choices[account.id_cuba] || SKIP}
                      disabled={isSaving}
                      onValueChange={(value) =>
                        setChoices((current) => ({ ...current, [account.id_cuba]: value }))
                      }
                    >
                      <SelectTrigger id={selectId} className={`w-full ${CRM_SURFACES.input}`}>
                        <SelectValue placeholder="Franquicia" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={SKIP}>No importar</SelectItem>
                        {destinations.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {franchiseLabel(item)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}

        <DialogFooter className="gap-2 sm:gap-2">
          <CrmButton type="button" variant="secondary" disabled={isSaving} onClick={() => onOpenChange(false)}>
            Cancelar
          </CrmButton>
          <CrmButton
            type="button"
            disabled={isLoading || isSaving || !preview?.catalog.length}
            onClick={() => void handleSave()}
          >
            {isSaving ? "Guardando…" : "Guardar asignación"}
          </CrmButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
