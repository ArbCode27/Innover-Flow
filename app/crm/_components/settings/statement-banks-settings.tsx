"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { StatementReadMode } from "../../_lib/bank-statement";
import { CRM_SURFACES } from "../../_lib/crm-theme";
import { CrmButton } from "../shared/crm-button";

type StatementBankForm = {
  id: string;
  name: string;
  aliases: string[];
  readMode: StatementReadMode;
  requiresAccountNumber: boolean;
  isVerifiable: boolean;
  activeAccountCount: number;
};

export const StatementBanksSettings = ({ canEdit }: { canEdit: boolean }) => {
  const [banks, setBanks] = useState<StatementBankForm[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busyName, setBusyName] = useState<string | null>(null);

  const loadBanks = async () => {
    const response = await fetch("/api/crm/payments/statement/banks?manage=1", {
      cache: "no-store",
    });
    const payload = (await response.json()) as {
      banks?: StatementBankForm[];
      error?: string;
    };
    if (!response.ok) throw new Error(payload.error || "No se pudieron cargar los bancos");
    setBanks(payload.banks || []);
    setDrafts(
      Object.fromEntries((payload.banks || []).map((bank) => [bank.name, bank.aliases.join(", ")])),
    );
  };

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        const response = await fetch("/api/crm/payments/statement/banks?manage=1", {
          cache: "no-store",
        });
        const payload = (await response.json()) as {
          banks?: StatementBankForm[];
          error?: string;
        };
        if (!response.ok) throw new Error(payload.error || "No se pudieron cargar los bancos");
        if (cancelled) return;
        setBanks(payload.banks || []);
        setDrafts(
          Object.fromEntries(
            (payload.banks || []).map((bank) => [bank.name, bank.aliases.join(", ")]),
          ),
        );
        setError(null);
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "No se pudieron cargar los bancos");
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSave = async (bank: StatementBankForm) => {
    setBusyName(bank.name);
    try {
      const aliases = (drafts[bank.name] || "")
        .split(",")
        .map((alias) => alias.trim())
        .filter(Boolean);
      const response = await fetch("/api/crm/payments/statement/banks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: bank.name,
          aliases,
          readMode: bank.readMode,
          requiresAccountNumber: bank.requiresAccountNumber,
          isVerifiable: bank.isVerifiable,
        }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "No se pudo guardar el banco");
      toast.success(`${bank.name} actualizado para el estado de cuenta`);
      await loadBanks();
    } catch (saveError) {
      toast.error(saveError instanceof Error ? saveError.message : "No se pudo guardar el banco");
    } finally {
      setBusyName(null);
    }
  };

  const updateBank = (name: string, patch: Partial<StatementBankForm>) => {
    setBanks((current) =>
      current.map((bank) => (bank.name === name ? { ...bank, ...patch } : bank)),
    );
  };

  return (
    <div className={`grid gap-3 rounded-xl border p-3 ${CRM_SURFACES.border}`}>
      <div>
        <p className="text-sm font-medium">Estado de cuenta</p>
        <p className={`mt-1 text-xs ${CRM_SURFACES.textMuted}`}>
          Marca qué bancos receptores se pueden conciliar con un extracto. El selector de pagos
          usa solo los que tengan una cuenta activa y estén verificables.
        </p>
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      {banks.length ? (
        <ul className="grid gap-3">
          {banks.map((bank) => {
            const busy = busyName === bank.name;
            return (
              <li key={bank.name} className={`grid gap-3 rounded-xl border p-3 ${CRM_SURFACES.border}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">{bank.name}</p>
                    <p className={`text-xs ${CRM_SURFACES.textMuted}`}>
                      {bank.activeAccountCount} cuenta{bank.activeAccountCount === 1 ? "" : "s"} activa
                      {bank.activeAccountCount === 1 ? "" : "s"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Label htmlFor={`statement-verify-${bank.name}`}>Verificable</Label>
                    <Switch
                      id={`statement-verify-${bank.name}`}
                      checked={bank.isVerifiable}
                      disabled={!canEdit || busy}
                      onCheckedChange={(checked) => updateBank(bank.name, { isVerifiable: checked })}
                      aria-label={`Marcar ${bank.name} como verificable por extracto`}
                    />
                  </div>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor={`statement-mode-${bank.name}`}>Lectura</Label>
                    <Select
                      value={bank.readMode}
                      disabled={!canEdit || busy}
                      onValueChange={(value) =>
                        updateBank(bank.name, { readMode: value as StatementReadMode })
                      }
                    >
                      <SelectTrigger id={`statement-mode-${bank.name}`} aria-label={`Modo de lectura de ${bank.name}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="encabezado">Encabezado</SelectItem>
                        <SelectItem value="solo_tabla">Solo tabla</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-6">
                    <Label htmlFor={`statement-account-${bank.name}`}>Exige número de cuenta</Label>
                    <Switch
                      id={`statement-account-${bank.name}`}
                      checked={bank.requiresAccountNumber}
                      disabled={!canEdit || busy}
                      onCheckedChange={(checked) =>
                        updateBank(bank.name, { requiresAccountNumber: checked })
                      }
                      aria-label={`Exigir número de cuenta para ${bank.name}`}
                    />
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`statement-aliases-${bank.name}`}>Aliases</Label>
                  <Input
                    id={`statement-aliases-${bank.name}`}
                    value={drafts[bank.name] || ""}
                    disabled={!canEdit || busy}
                    placeholder="alias del banco, separados por coma"
                    onChange={(event) =>
                      setDrafts((current) => ({ ...current, [bank.name]: event.target.value }))
                    }
                  />
                </div>
                {canEdit ? (
                  <CrmButton
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void handleSave(bank)}
                  >
                    {busy ? "Guardando…" : "Guardar extracto"}
                  </CrmButton>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={`text-sm ${CRM_SURFACES.textMuted}`}>
          Importa cuentas receptoras para poder marcarlas como verificables.
        </p>
      )}
    </div>
  );
};
