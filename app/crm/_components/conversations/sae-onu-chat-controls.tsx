"use client";

import { useCallback, useEffect, useState } from "react";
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
import {
  canShowSaeOnuChatControls,
  formatPromiseRemaining,
  type PromiseStatus,
} from "@/lib/payment-promise";
import { CRM_DIALOG, CRM_SURFACES } from "../../_lib/crm-theme";
import { CrmButton } from "../shared/crm-button";
import { LoadingState } from "../shared/loading-state";

type ChatControl = {
  saeLinked: boolean;
  onuCount: number;
  hasActiveOnu: boolean;
  promise: {
    id: string;
    status: PromiseStatus;
    expiresAt: string;
  } | null;
};

type PendingAction = "enable_48h" | "disable";

interface SaeOnuChatControlsProps {
  clientId: number;
  clientName: string;
  saeLinked: boolean;
  refreshToken?: number;
  onChanged?: () => void;
}

const confirmCopy: Record<
  PendingAction,
  { title: string; description: string; action: string }
> = {
  enable_48h: {
    title: "¿Habilitar la ONU por 48 horas?",
    description:
      "Se habilita el servicio de forma manual durante 48 horas. Al vencer, la promesa queda en advertencia y el corte sigue siendo manual. El cliente no recibe un mensaje por el chat.",
    action: "Habilitar 48 horas",
  },
  disable: {
    title: "¿Inhabilitar la ONU?",
    description:
      "Se corta el servicio de internet en la ONU del cliente. El servicio queda cortado hasta que se vuelva a habilitar.",
    action: "Inhabilitar",
  },
};

export const SaeOnuChatControls = ({
  clientId,
  clientName,
  saeLinked,
  refreshToken = 0,
  onChanged,
}: SaeOnuChatControlsProps) => {
  const [control, setControl] = useState<ChatControl | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const loadControl = useCallback(async () => {
    if (!saeLinked) {
      setControl(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const response = await fetch(
        `/api/crm/smartolt/onu-control?clientId=${clientId}`,
        { cache: "no-store" },
      );
      const payload = (await response.json()) as {
        ok?: boolean;
        error?: string;
        control?: ChatControl;
      };
      if (!response.ok || !payload.ok || !payload.control) {
        throw new Error(payload.error || "No se pudo consultar la ONU");
      }
      setControl(payload.control);
      setError(null);
    } catch (loadError) {
      setControl(null);
      setError(
        loadError instanceof Error
          ? loadError.message
          : "No se pudo consultar la ONU",
      );
    } finally {
      setIsLoading(false);
    }
  }, [clientId, saeLinked]);

  useEffect(() => {
    void loadControl();
  }, [loadControl, refreshToken]);

  useEffect(() => {
    if (!control?.promise) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [control?.promise]);

  const handleConfirm = async () => {
    if (!pending || isSaving) return;
    setIsSaving(true);
    try {
      const response = await fetch("/api/crm/smartolt/onu-control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: pending, clientId }),
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        error?: string;
        control?: ChatControl;
      };
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error || "No se pudo actualizar la ONU");
      }
      if (payload.control) setControl(payload.control);
      toast.success(
        pending === "enable_48h"
          ? "ONU habilitada por 48 horas"
          : "Corte encolado. El servicio se corta cuando la OLT termina",
      );
      setPending(null);
      onChanged?.();
      await loadControl();
    } catch (actionError) {
      toast.error(
        actionError instanceof Error
          ? actionError.message
          : "No se pudo completar la orden",
      );
    } finally {
      setIsSaving(false);
    }
  };

  if (!saeLinked) return null;

  const visible = canShowSaeOnuChatControls({
    saeLinked: Boolean(control?.saeLinked ?? saeLinked),
    onuCount: control?.onuCount ?? 0,
  });
  const remaining = control?.promise
    ? formatPromiseRemaining(
        control.promise.expiresAt,
        now,
        control.promise.status,
      )
    : null;
  const copy = pending ? confirmCopy[pending] : null;
  const canEnable48h = !control?.promise;
  const canDisable = Boolean(control?.hasActiveOnu || control?.promise);

  return (
    <div className="space-y-2 pt-1">
      <p className={`text-[11px] uppercase tracking-wide ${CRM_SURFACES.textLabel}`}>
        Servicio ONU
      </p>

      {isLoading ? <LoadingState label="Consultando ONU..." /> : null}
      {error ? (
        <p className="text-xs text-red-600 dark:text-red-300" role="alert">
          {error}
        </p>
      ) : null}

      {!isLoading && !error && !visible ? (
        <p className={`text-[11px] leading-snug ${CRM_SURFACES.textMuted}`}>
          Vincula una ONU para habilitarla 48 horas o inhabilitarla.
        </p>
      ) : null}

      {visible ? (
        <div className="space-y-2">
          {remaining ? (
            <p
              className={`text-[11px] leading-snug ${
                remaining === "Vencida"
                  ? "font-medium text-amber-700 dark:text-amber-300"
                  : CRM_SURFACES.textMuted
              }`}>
              {remaining === "Vencida"
                ? "La promesa de 48 horas ya venció."
                : `Habilitación manual vigente: ${remaining}.`}
            </p>
          ) : (
            <p className={`text-[11px] leading-snug ${CRM_SURFACES.textMuted}`}>
              {control?.hasActiveOnu
                ? "Cliente SAE con ONU activa. Puedes habilitarla 48 horas o inhabilitarla."
                : "La ONU está inhabilitada. Puedes habilitarla 48 horas de forma manual."}
            </p>
          )}
          <div className="flex flex-col gap-1.5">
            {canEnable48h ? (
              <CrmButton
                type="button"
                variant="success"
                size="sm"
                className="w-full"
                disabled={isSaving}
                aria-label={`Habilitar ONU de ${clientName} por 48 horas`}
                onClick={() => setPending("enable_48h")}>
                Habilitar 48 horas
              </CrmButton>
            ) : null}
            {canDisable ? (
              <CrmButton
                type="button"
                variant="danger"
                size="sm"
                className="w-full"
                disabled={isSaving}
                aria-label={`Inhabilitar ONU de ${clientName}`}
                onClick={() => setPending("disable")}>
                Inhabilitar ONU
              </CrmButton>
            ) : null}
          </div>
        </div>
      ) : null}

      <AlertDialog
        open={Boolean(pending)}
        onOpenChange={(open) => {
          if (!open && !isSaving) setPending(null);
        }}>
        <AlertDialogContent className={CRM_DIALOG}>
          <AlertDialogHeader>
            <AlertDialogTitle className={CRM_SURFACES.textPrimary}>
              {copy?.title}
            </AlertDialogTitle>
            <AlertDialogDescription className={CRM_SURFACES.textMuted}>
              {copy?.description}
            </AlertDialogDescription>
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
