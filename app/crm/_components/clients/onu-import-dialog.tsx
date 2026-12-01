"use client";

import { useState } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { CrmButton } from "../shared/crm-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import {
  formatOnuImportError,
  formatOnuImportLog,
  type OnuImportError,
} from "../../_lib/run-onu-import";

export type OnuImportView = {
  status: "running" | "done" | "error";
  message: string;
  total: number;
  processed: number;
  linked: number;
  updated: number;
  skipped: number;
  errors: OnuImportError[];
  activity: string[];
};

export const emptyOnuImportView = (): OnuImportView => ({
  status: "running",
  message: "Leyendo la plantilla…",
  total: 0,
  processed: 0,
  linked: 0,
  updated: 0,
  skipped: 0,
  errors: [],
  activity: [],
});

type OnuImportDialogProps = {
  view: OnuImportView | null;
  onClose: () => void;
};

export const OnuImportDialog = ({ view, onClose }: OnuImportDialogProps) => {
  const [hasCopied, setHasCopied] = useState(false);
  const running = view?.status === "running";
  const percent = !view
    ? 0
    : view.status === "done"
      ? 100
      : view.total
        ? Math.min(running ? 99 : 100, Math.round((view.processed / view.total) * 100))
        : 8;

  const handleCopyLog = async () => {
    if (!view) return;
    const text = formatOnuImportLog(view);
    try {
      await navigator.clipboard.writeText(text);
      setHasCopied(true);
      toast.success("Registro copiado");
      window.setTimeout(() => setHasCopied(false), 2000);
    } catch {
      toast.error("No se pudo copiar el registro");
    }
  };

  return (
    <Dialog
      open={Boolean(view)}
      onOpenChange={(open) => {
        if (!open && !running) onClose();
      }}
    >
      <DialogContent
        className="flex max-h-[min(92vh,860px)] flex-col gap-4 overflow-hidden sm:max-w-3xl"
        showCloseButton={!running}
        onInteractOutside={(event) => {
          if (running) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (running) event.preventDefault();
        }}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>
            {running ? "Importando equipos" : "Importación de equipos"}
          </DialogTitle>
          <DialogDescription className="select-text">{view?.message}</DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto pr-1">
          <div className="grid gap-2">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {view?.total
                  ? `${Math.min(view.processed, view.total)} de ${view.total} seriales`
                  : "Leyendo el archivo"}
              </span>
              <span>{percent}%</span>
            </div>
            <Progress value={percent} aria-label="Progreso de la importación de equipos" />
          </div>

          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg border border-border/70 px-2 py-2">
              <p className="text-lg font-semibold tabular-nums">{view?.linked ?? 0}</p>
              <p className="text-[11px] text-muted-foreground">Vinculados</p>
            </div>
            <div className="rounded-lg border border-border/70 px-2 py-2">
              <p className="text-lg font-semibold tabular-nums">{view?.updated ?? 0}</p>
              <p className="text-[11px] text-muted-foreground">Actualizados</p>
            </div>
            <div className="rounded-lg border border-border/70 px-2 py-2">
              <p className="text-lg font-semibold tabular-nums">{view?.errors.length ?? 0}</p>
              <p className="text-[11px] text-muted-foreground">Con error</p>
            </div>
          </div>

          <section className="grid gap-2" aria-label="Registro de la importación">
            <h3 className="text-sm font-medium">Avance</h3>
            <ul className="grid max-h-40 select-text gap-1 overflow-y-auto rounded-lg border border-border/70 p-3 text-xs text-muted-foreground">
              {view?.activity.length ? (
                view.activity.map((line, index) => (
                  <li key={`${index}-${line}`}>{line}</li>
                ))
              ) : (
                <li>Sin avances.</li>
              )}
            </ul>

            <h3 className="text-sm font-medium">Errores</h3>
            <ul className="grid max-h-64 select-text gap-1 overflow-y-auto rounded-lg border border-border/70 p-3 text-xs text-rose-600 dark:text-rose-300">
              {view?.errors.length ? (
                view.errors.map((item, index) => (
                  <li key={`${item.row}-${index}-${item.message}`}>
                    {formatOnuImportError(item)}
                  </li>
                ))
              ) : (
                <li className="text-muted-foreground">Sin errores.</li>
              )}
            </ul>
          </section>
        </div>

        <DialogFooter className="shrink-0">
          <CrmButton
            type="button"
            variant="secondary"
            onClick={() => void handleCopyLog()}
            disabled={!view}
            aria-label="Copiar registro de la importación"
          >
            <Copy className="mr-2 size-4" aria-hidden="true" />
            {hasCopied ? "Copiado" : "Copiar registro"}
          </CrmButton>
          <CrmButton type="button" disabled={running} onClick={onClose}>
            {running ? "Importando…" : "Cerrar"}
          </CrmButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
