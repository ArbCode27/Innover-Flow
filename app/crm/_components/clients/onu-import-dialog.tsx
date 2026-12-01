"use client";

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
import type { OnuImportError } from "../../_lib/run-onu-import";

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
  const running = view?.status === "running";
  const percent = !view
    ? 0
    : view.status === "done"
      ? 100
      : view.total
        ? Math.min(running ? 99 : 100, Math.round((view.processed / view.total) * 100))
        : 8;
  const visibleErrors = view?.errors.slice(0, 8) || [];

  return (
    <Dialog
      open={Boolean(view)}
      onOpenChange={(open) => {
        if (!open && !running) onClose();
      }}
    >
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!running}
        onInteractOutside={(event) => {
          if (running) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (running) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {running ? "Importando equipos" : "Importación de equipos"}
          </DialogTitle>
          <DialogDescription>{view?.message}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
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

          {view?.activity.length ? (
            <ul className="grid max-h-28 gap-1 overflow-y-auto text-xs text-muted-foreground">
              {view.activity.map((line, index) => (
                <li key={`${index}-${line}`}>{line}</li>
              ))}
            </ul>
          ) : null}

          {visibleErrors.length ? (
            <ul className="grid max-h-28 gap-1 overflow-y-auto text-xs text-rose-600 dark:text-rose-300">
              {visibleErrors.map((item) => (
                <li key={`${item.row}-${item.message}`}>
                  Fila {item.row}
                  {item.name ? ` · ${item.name}` : ""}: {item.message}
                </li>
              ))}
              {view && view.errors.length > visibleErrors.length ? (
                <li>Y {view.errors.length - visibleErrors.length} errores más.</li>
              ) : null}
            </ul>
          ) : null}
        </div>

        <DialogFooter>
          <CrmButton type="button" disabled={running} onClick={onClose}>
            {running ? "Importando…" : "Cerrar"}
          </CrmButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
