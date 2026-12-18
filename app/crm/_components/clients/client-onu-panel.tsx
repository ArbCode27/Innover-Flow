"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CRM_SURFACES } from "../../_lib/crm-theme";
import { CrmButton } from "../shared/crm-button";
import { LoadingState } from "../shared/loading-state";

type ClientOnuRow = {
  id: number;
  onu_external_id: string;
  sn?: string | null;
  status?: string | null;
  board?: number | null;
  port?: number | null;
};

type PendingAction = {
  kind: "enable" | "disable" | "unlink";
  onuExternalId: string;
};

interface ClientOnuPanelProps {
  clientId: number;
  onChanged?: (onus: ClientOnuRow[]) => void;
  showServiceActions?: boolean;
}

const confirmCopy: Record<
  PendingAction["kind"],
  { title: string; description: string; action: string }
> = {
  enable: {
    title: "¿Habilitar esta ONU?",
    description: "Se encola el alta en SmartOLT. El servicio vuelve cuando la OLT termina.",
    action: "Habilitar",
  },
  disable: {
    title: "¿Inhabilitar esta ONU?",
    description:
      "Inhabilitar corta el servicio de internet en esta ONU. El cliente se queda sin conexión hasta que se vuelva a habilitar.",
    action: "Inhabilitar",
  },
  unlink: {
    title: "¿Quitar esta ONU?",
    description: "Se desvincula del cliente en el CRM. El equipo no se apaga en la OLT.",
    action: "Quitar",
  },
};

export const ClientOnuPanel = ({
  clientId,
  onChanged,
  showServiceActions = true,
}: ClientOnuPanelProps) => {
  const [onus, setOnus] = useState<ClientOnuRow[]>([]);
  const [externalId, setExternalId] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const loadOnus = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(
        `/api/crm/smartolt/onus?clientId=${clientId}`,
        { cache: "no-store" },
      );
      const payload = (await response.json()) as {
        ok?: boolean;
        error?: string;
        onus?: ClientOnuRow[];
      };
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error || "No se pudieron cargar las ONU");
      }
      const next = payload.onus || [];
      setOnus(next);
      setError(null);
      onChangedRef.current?.(next);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "No se pudieron cargar las ONU",
      );
    } finally {
      setIsLoading(false);
    }
  }, [clientId]);

  useEffect(() => {
    void loadOnus();
  }, [loadOnus]);

  const postAction = async (
    action: "link" | "unlink" | "enable" | "disable",
    onuExternalId: string,
  ) => {
    const response = await fetch("/api/crm/smartolt/onus", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, clientId, onuExternalId }),
    });
    const payload = (await response.json()) as { ok?: boolean; error?: string };
    if (!response.ok || !payload.ok) {
      throw new Error(payload.error || "No se pudo actualizar la ONU");
    }
  };

  const handleLink = async () => {
    const onuExternalId = externalId.trim();
    if (!onuExternalId || isSaving) return;
    setIsSaving(true);
    try {
      await postAction("link", onuExternalId);
      setExternalId("");
      toast.success("ONU vinculada");
      await loadOnus();
    } catch (linkError) {
      toast.error(linkError instanceof Error ? linkError.message : "No se pudo vincular");
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirm = async () => {
    if (!pending || isSaving) return;
    setIsSaving(true);
    try {
      await postAction(pending.kind, pending.onuExternalId);
      if (pending.kind === "enable") {
        toast.success("Alta encolada en SmartOLT");
      } else if (pending.kind === "disable") {
        toast.success("Corte encolado. El servicio se corta cuando la OLT termina");
      } else {
        toast.success("ONU desvinculada");
      }
      setPending(null);
      await loadOnus();
    } catch (actionError) {
      toast.error(
        actionError instanceof Error ? actionError.message : "No se pudo completar la orden",
      );
    } finally {
      setIsSaving(false);
    }
  };

  const copy = pending ? confirmCopy[pending.kind] : null;

  return (
    <div className="space-y-3">
      <p className={`text-[11px] uppercase tracking-wide ${CRM_SURFACES.textLabel}`}>
        ONU del cliente
      </p>

      {isLoading ? <LoadingState label="Cargando ONU..." /> : null}
      {error ? (
        <p className="text-xs text-red-600 dark:text-red-300" role="alert">
          {error}
        </p>
      ) : null}
      {!isLoading && !error && onus.length === 0 ? (
        <p className={`text-xs ${CRM_SURFACES.textMuted}`}>Ninguna ONU vinculada.</p>
      ) : null}

      {onus.length ? (
        <ul className="space-y-2">
          {onus.map((onu) => (
            <li
              key={onu.id}
              className="space-y-2 rounded-xl border border-border/60 p-2.5">
              <div className="min-w-0">
                <p className="truncate font-mono text-xs font-semibold">
                  {onu.onu_external_id}
                </p>
                <p className={`text-[11px] ${CRM_SURFACES.textMuted}`}>
                  {onu.sn && onu.sn !== onu.onu_external_id ? `SN ${onu.sn} · ` : ""}
                  {onu.status || "Sin estado"}
                  {onu.board != null && onu.port != null
                    ? ` · Board ${onu.board} / Puerto ${onu.port}`
                    : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {showServiceActions ? (
                  <>
                    <CrmButton
                      type="button"
                      size="sm"
                      variant="success"
                      disabled={isSaving}
                      aria-label={`Habilitar ONU ${onu.onu_external_id}`}
                      onClick={() =>
                        setPending({ kind: "enable", onuExternalId: onu.onu_external_id })
                      }>
                      Habilitar
                    </CrmButton>
                    <CrmButton
                      type="button"
                      size="sm"
                      variant="danger"
                      disabled={isSaving}
                      aria-label={`Inhabilitar ONU ${onu.onu_external_id}`}
                      onClick={() =>
                        setPending({ kind: "disable", onuExternalId: onu.onu_external_id })
                      }>
                      Inhabilitar
                    </CrmButton>
                  </>
                ) : null}
                <CrmButton
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isSaving}
                  aria-label={`Quitar ONU ${onu.onu_external_id}`}
                  onClick={() =>
                    setPending({ kind: "unlink", onuExternalId: onu.onu_external_id })
                  }>
                  Quitar
                </CrmButton>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void handleLink();
        }}>
        <Label htmlFor={`onu-external-${clientId}`} className="text-xs">
          Id externo de la ONU
        </Label>
        <div className="flex gap-2">
          <Input
            id={`onu-external-${clientId}`}
            value={externalId}
            onChange={(event) => setExternalId(event.target.value)}
            placeholder="Id externo, sin comas"
            className="font-mono text-sm"
            autoComplete="off"
            disabled={isSaving}
          />
          <CrmButton type="submit" size="sm" disabled={isSaving || !externalId.trim()}>
            Vincular
          </CrmButton>
        </div>
      </form>

      <AlertDialog open={Boolean(pending)} onOpenChange={(open) => !open && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{copy?.title}</AlertDialogTitle>
            <AlertDialogDescription>{copy?.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isSaving}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={isSaving}
              onClick={(event) => {
                event.preventDefault();
                void handleConfirm();
              }}>
              {isSaving ? "Enviando..." : copy?.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
