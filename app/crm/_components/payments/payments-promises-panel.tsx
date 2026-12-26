"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { PowerOff, RotateCcw, Search, Trash2, X } from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import {
  OPEN_PROMISE_STATUSES,
  PROMISE_REASON_LABELS,
  PROMISE_STATUS_LABELS,
  canDisablePaymentPromise,
  formatPromiseRemaining,
  isPromiseExpired,
  isPromiseReason,
  promiseRemainingIsUrgent,
  type PaymentPromiseRow,
  type PromiseStatus,
} from "@/lib/payment-promise";
import { formatPaymentAmount } from "../../_lib/payments";
import { CRM_DIALOG, CRM_FOCUS_RING, CRM_MENU, CRM_MENU_ITEM, CRM_SURFACES } from "../../_lib/crm-theme";
import { CrmButton } from "../shared/crm-button";
import { LoadingState } from "../shared/loading-state";
import { PaymentsPagination } from "./payments-filters";
import { bulkResultMessage, runBulkSequential } from "../../_lib/bulk-actions";
import { useTableSelection } from "../../_hooks/use-table-selection";
import { BulkActionsBar } from "../shared/bulk-actions-bar";
import {
  headerSelectState,
  TableSelectCheckbox,
} from "../shared/table-select-checkbox";

const PAGE_SIZE = 10;

const STATUS_FILTERS: Array<PromiseStatus | "all"> = [
  "all",
  "pending_enable",
  "active",
  "partial",
  "expired",
  "kept_enabled",
  "failed",
  "cancelled",
];

const STATUS_BADGE: Record<
  PromiseStatus,
  "info" | "success" | "warning" | "destructive" | "outline" | "secondary"
> = {
  pending_enable: "info",
  active: "success",
  partial: "warning",
  expired: "warning",
  kept_enabled: "secondary",
  failed: "destructive",
  cancelled: "outline",
};

type PromiseAction = "retry" | "disable" | "delete";

type ConfirmState =
  | {
      type: "disable" | "delete";
      promise: PaymentPromiseRow;
    }
  | {
      type: "disable" | "delete";
      promises: PaymentPromiseRow[];
    };

type PromisesPayload = {
  ok?: boolean;
  error?: string;
  promises?: PaymentPromiseRow[];
};

interface PaymentsPromisesPanelProps {
  franchiseOrganizationId?: string;
  agentId?: number | null;
  initialStatusFilter?: string | null;
  onChanged?: () => void;
}

const foldText = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const statusFilterLabel = (value: PromiseStatus | "all") =>
  value === "all" ? "Todos" : PROMISE_STATUS_LABELS[value];

const reasonLabel = (reason: string | null) => {
  if (!reason) return null;
  return isPromiseReason(reason) ? PROMISE_REASON_LABELS[reason] : reason;
};

const actionErrorFallback: Record<PromiseAction, string> = {
  retry: "No se pudo reintentar la habilitación",
  disable: "No se pudo inhabilitar el servicio",
  delete: "No se pudo eliminar la promesa",
};

const actionSuccess: Record<PromiseAction, string> = {
  retry: "Se reintentó la habilitación",
  disable: "Se inhabilitó el servicio",
  delete: "Se eliminó la promesa",
};

const confirmTargets = (confirm: ConfirmState) =>
  "promises" in confirm ? confirm.promises : [confirm.promise];

const confirmCopy = (confirm: ConfirmState) => {
  const targets = confirmTargets(confirm);
  const count = targets.length;
  const name = targets[0]?.clientName || "el cliente";
  if (confirm.type === "disable") {
    return {
      title: count > 1 ? `Inhabilitar ${count} servicios` : "Inhabilitar servicio",
      description:
        count > 1
          ? `Se cortará el servicio de ${count} clientes y sus promesas quedarán canceladas.`
          : `Se cortará el servicio de ${name} y la promesa quedará cancelada.`,
      confirmLabel: "Inhabilitar",
      pendingLabel: "Inhabilitando...",
      destructive: false,
    };
  }

  const watchesExpiry = targets.some((promise) =>
    OPEN_PROMISE_STATUSES.includes(promise.status),
  );
  return {
    title: count > 1 ? `Eliminar ${count} promesas` : "Eliminar promesa",
    description:
      count > 1
        ? watchesExpiry
          ? `Se eliminarán ${count} promesas. Las ONU conservarán su estado actual y dejará de vigilarse el vencimiento de 48 horas. Esta acción no se puede deshacer.`
          : `Se eliminarán ${count} promesas. Las ONU conservarán su estado actual. Esta acción no se puede deshacer.`
        : watchesExpiry
          ? `Se eliminará la promesa de ${name}. La ONU conservará su estado actual y dejará de vigilarse el vencimiento de 48 horas. Esta acción no se puede deshacer.`
          : `Se eliminará la promesa de ${name}. La ONU conservará su estado actual. Esta acción no se puede deshacer.`,
    confirmLabel: "Eliminar",
    pendingLabel: "Eliminando...",
    destructive: true,
  };
};

const OnuCell = ({ ids }: { ids: string[] }) => {
  if (!ids.length) {
    return <span className={CRM_SURFACES.textMuted}>Sin ONU</span>;
  }

  const summary = ids.join(", ");
  return (
    <div className="flex max-w-44 items-center gap-1.5" title={summary}>
      <Badge variant="secondary">{ids.length}</Badge>
      <span className={`truncate font-mono text-xs ${CRM_SURFACES.textSecondary}`}>
        {ids[0]}
      </span>
    </div>
  );
};

export const PaymentsPromisesPanel = ({
  franchiseOrganizationId,
  agentId = null,
  initialStatusFilter = null,
  onChanged,
}: PaymentsPromisesPanelProps) => {
  const [promises, setPromises] = useState<PaymentPromiseRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<PromiseStatus | "all">("all");
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<PromiseAction | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const busyRef = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadPromises = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) setIsLoading(true);
    try {
      const params = new URLSearchParams();
      if (franchiseOrganizationId) params.set("franchise", franchiseOrganizationId);
      const response = await fetch(`/api/crm/smartolt/promises?${params.toString()}`, {
        cache: "no-store",
      });
      const payload = (await response.json()) as PromisesPayload;
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error || "No se pudieron cargar las promesas");
      }
      setPromises(payload.promises || []);
      setError(null);
      return true;
    } catch (loadError) {
      const message =
        loadError instanceof Error
          ? loadError.message
          : "No se pudieron cargar las promesas";
      if (!options?.silent) setError(message);
      return false;
    } finally {
      if (!options?.silent) setIsLoading(false);
    }
  }, [franchiseOrganizationId]);

  useEffect(() => {
    setPage(1);
    void loadPromises();
  }, [loadPromises]);

  useEffect(() => {
    const next = STATUS_FILTERS.find((item) => item === initialStatusFilter);
    if (!next) return;
    setStatusFilter(next);
    setPage(1);
  }, [initialStatusFilter]);

  const filtered = useMemo(() => {
    const query = foldText(searchTerm.trim());
    return promises.filter((promise) => {
      const expired = isPromiseExpired(promise.expiresAt, now, promise.status);
      const displayStatus = expired ? "expired" : promise.status;
      if (statusFilter !== "all" && displayStatus !== statusFilter) return false;
      if (!query) return true;
      const haystack = foldText(
        [
          promise.clientName,
          promise.cedula || "",
          promise.reference || "",
          promise.onuExternalIds.join(" "),
        ].join(" "),
      );
      return haystack.includes(query);
    });
  }, [now, promises, searchTerm, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pageRows = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );
  const pagePromiseIds = pageRows.map((promise) => promise.id);
  const selection = useTableSelection(pagePromiseIds);
  const selectedPromises = promises.filter((promise) =>
    selection.selectedIds.includes(promise.id),
  );
  const hasActiveFilters = Boolean(searchTerm.trim()) || statusFilter !== "all";
  const isBusy = Boolean(busyId);

  const handleSearchChange = (value: string) => {
    setSearchTerm(value);
    setPage(1);
  };

  const handleStatusChange = (value: string) => {
    const next = STATUS_FILTERS.find((item) => item === value);
    if (!next) return;
    setStatusFilter(next);
    setPage(1);
  };

  const handleClearFilters = () => {
    setSearchTerm("");
    setStatusFilter("all");
    setPage(1);
  };

  const handleReload = () => {
    void loadPromises();
  };

  const handleOpenDisable = (promise: PaymentPromiseRow) => {
    if (busyRef.current || !canDisablePaymentPromise(promise.status)) return;
    setActionError(null);
    setConfirm({ type: "disable", promise });
  };

  const handleOpenDelete = (promise: PaymentPromiseRow) => {
    if (busyRef.current) return;
    setActionError(null);
    setConfirm({ type: "delete", promise });
  };

  const handleOpenBulkDisable = () => {
    if (busyRef.current) return;
    const targets = selectedPromises.filter((promise) => {
      const expired = isPromiseExpired(promise.expiresAt, now, promise.status);
      return canDisablePaymentPromise(expired ? "expired" : promise.status);
    });
    if (!targets.length) {
      toast.error("Ninguna promesa seleccionada tiene el servicio habilitado");
      return;
    }
    setActionError(null);
    setConfirm({ type: "disable", promises: targets });
  };

  const handleOpenBulkDelete = () => {
    if (busyRef.current || !selectedPromises.length) return;
    setActionError(null);
    setConfirm({ type: "delete", promises: selectedPromises });
  };

  const handleConfirmOpenChange = (open: boolean) => {
    if (busyRef.current) return;
    if (!open) {
      setConfirm(null);
      setActionError(null);
    }
  };

  const runAction = async (action: PromiseAction, promiseId: string) => {
    if (busyRef.current) return;
    if (action === "retry" && !agentId) {
      toast.error("No hay un agente en sesión para reintentar");
      return;
    }

    busyRef.current = true;
    setBusyId(promiseId);
    setBusyAction(action);
    setActionError(null);
    let synced = false;

    try {
      const params = new URLSearchParams();
      if (franchiseOrganizationId) params.set("franchise", franchiseOrganizationId);
      const body: Record<string, unknown> = {
        action,
        promise_id: promiseId,
      };
      if (action === "retry") body.agent_id = agentId;

      const response = await fetch(`/api/crm/smartolt/promises?${params.toString()}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json()) as PromisesPayload;
      if (Array.isArray(payload.promises)) {
        setPromises(payload.promises);
        synced = true;
      }
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error || actionErrorFallback[action]);
      }
      if (!synced) {
        const refreshed = await loadPromises({ silent: true });
        if (!refreshed) toast.error("No se pudo actualizar la lista");
      }
      if (action !== "retry") {
        setConfirm(null);
        setActionError(null);
      }
      toast.success(actionSuccess[action]);
      onChanged?.();
    } catch (actionErrorValue) {
      const message =
        actionErrorValue instanceof Error
          ? actionErrorValue.message
          : actionErrorFallback[action];
      setActionError(message);
      toast.error(message);
      if (!synced) await loadPromises({ silent: true });
    } finally {
      busyRef.current = false;
      setBusyId(null);
      setBusyAction(null);
    }
  };

  const handleRetry = (promiseId: string) => {
    void runAction("retry", promiseId);
  };

  const postPromiseAction = async (action: PromiseAction, promiseId: string) => {
    const params = new URLSearchParams();
    if (franchiseOrganizationId) params.set("franchise", franchiseOrganizationId);
    const body: Record<string, unknown> = {
      action,
      promise_id: promiseId,
    };
    if (action === "retry") body.agent_id = agentId;
    const response = await fetch(`/api/crm/smartolt/promises?${params.toString()}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await response.json()) as PromisesPayload;
    if (Array.isArray(payload.promises)) {
      setPromises(payload.promises);
    }
    if (!response.ok || !payload.ok) {
      throw new Error(payload.error || actionErrorFallback[action]);
    }
  };

  const runBulkAction = async (action: PromiseAction, targets: PaymentPromiseRow[]) => {
    if (busyRef.current || !targets.length) return;
    if (action === "retry" && !agentId) {
      toast.error("No hay un agente en sesión para reintentar");
      return;
    }

    busyRef.current = true;
    setBusyId(targets[0].id);
    setBusyAction(action);
    setActionError(null);
    try {
      const result = await runBulkSequential(targets, async (promise) => {
        await postPromiseAction(action, promise.id);
      });
      await loadPromises({ silent: true });
      selection.clear();
      if (action !== "retry") {
        setConfirm(null);
        setActionError(null);
      }
      const message = bulkResultMessage(result, {
        singular: "promesa",
        plural: "promesas",
        verb:
          action === "retry"
            ? "reintentadas"
            : action === "disable"
              ? "inhabilitadas"
              : "eliminadas",
      });
      if (result.failed) toast.error(message);
      else toast.success(message);
      onChanged?.();
    } catch (actionErrorValue) {
      const message =
        actionErrorValue instanceof Error
          ? actionErrorValue.message
          : actionErrorFallback[action];
      setActionError(message);
      toast.error(message);
    } finally {
      busyRef.current = false;
      setBusyId(null);
      setBusyAction(null);
    }
  };

  const handleBulkRetry = () => {
    const targets = selectedPromises.filter((promise) => promise.status === "failed");
    if (!targets.length) {
      toast.error("Ninguna promesa seleccionada está fallida");
      return;
    }
    void runBulkAction("retry", targets);
  };

  const handleConfirmAction = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (!confirm) return;
    const targets = confirmTargets(confirm);
    if (targets.length === 1 && !("promises" in confirm)) {
      void runAction(confirm.type, targets[0].id);
      return;
    }
    void runBulkAction(confirm.type, targets);
  };

  const dialog = confirm ? confirmCopy(confirm) : null;

  return (
    <TooltipProvider>
      <div className="w-full min-w-0 max-w-full space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative min-w-0 flex-1">
            <label htmlFor="crm-promise-search" className="sr-only">
              Buscar cliente, cédula o referencia
            </label>
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-500"
              aria-hidden="true"
            />
            <Input
              id="crm-promise-search"
              value={searchTerm}
              onChange={(event) => handleSearchChange(event.target.value)}
              placeholder="Buscar cliente, cédula o referencia"
              className={`pr-9 pl-9 ${CRM_SURFACES.border} ${CRM_SURFACES.input} ${CRM_SURFACES.textPrimary} ${CRM_SURFACES.placeholder}`}
            />
            {searchTerm ? (
              <button
                type="button"
                className={`absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 ${CRM_FOCUS_RING}`}
                aria-label="Borrar búsqueda"
                onClick={() => handleSearchChange("")}>
                <X className="size-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <Select value={statusFilter} onValueChange={handleStatusChange}>
            <SelectTrigger
              className={`w-full lg:w-52 ${CRM_SURFACES.border} ${CRM_SURFACES.input} ${CRM_SURFACES.textPrimary}`}
              aria-label="Filtrar por estado">
              <SelectValue placeholder="Estado" />
            </SelectTrigger>
            <SelectContent className={CRM_MENU}>
              {STATUS_FILTERS.map((item) => (
                <SelectItem key={item} value={item} className={CRM_MENU_ITEM}>
                  {statusFilterLabel(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>
            {filtered.length} de {promises.length} promesas
          </p>
          {hasActiveFilters ? (
            <CrmButton type="button" variant="ghost" size="sm" onClick={handleClearFilters}>
              <X className="size-4" aria-hidden="true" />
              Limpiar filtros
            </CrmButton>
          ) : null}
        </div>

        {error && !isLoading ? (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-500/40 dark:bg-red-950/40 dark:text-red-100"
            role="alert">
            <p>{error}</p>
            <CrmButton
              type="button"
              variant="secondary"
              size="sm"
              disabled={isBusy}
              onClick={handleReload}>
              Reintentar
            </CrmButton>
          </div>
        ) : null}

        {isLoading && promises.length === 0 ? (
          <LoadingState label="Cargando promesas..." />
        ) : null}

        {!isLoading && !error && promises.length === 0 ? (
          <p className={`rounded-2xl border border-dashed px-3 py-10 text-center text-sm ${CRM_SURFACES.border} ${CRM_SURFACES.textMuted}`}>
            No hay promesas de pago
          </p>
        ) : null}

        {!isLoading && promises.length > 0 && filtered.length === 0 ? (
          <p className={`rounded-2xl border border-dashed px-3 py-10 text-center text-sm ${CRM_SURFACES.border} ${CRM_SURFACES.textMuted}`}>
            Ningún cliente coincide con la búsqueda.{" "}
            <button
              type="button"
              className={`cursor-pointer underline underline-offset-2 ${CRM_SURFACES.textPrimary} ${CRM_FOCUS_RING}`}
              onClick={handleClearFilters}>
              Limpiar filtros
            </button>
          </p>
        ) : null}

        <BulkActionsBar
          selectedCount={selection.selectedIds.length}
          noun={
            selection.selectedIds.length === 1
              ? "promesa seleccionada"
              : "promesas seleccionadas"
          }
          disabled={isBusy}
          onClear={selection.clear}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isBusy}
            onClick={handleBulkRetry}>
            Reintentar seleccionadas
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isBusy}
            onClick={handleOpenBulkDisable}>
            Inhabilitar seleccionadas
          </Button>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            disabled={isBusy}
            onClick={handleOpenBulkDelete}>
            Eliminar seleccionadas
          </Button>
        </BulkActionsBar>

        {pageRows.length > 0 ? (
          <Card className={`min-w-0 gap-0 overflow-hidden rounded-2xl border-0 py-0 shadow-none ${CRM_SURFACES.elevated}`}>
            <Table className="min-w-[1080px]">
              <TableHeader>
                <TableRow className="bg-muted hover:bg-muted">
                  <TableHead className="w-10">
                    <TableSelectCheckbox
                      checked={headerSelectState(selection.allSelected, selection.someSelected)}
                      onCheckedChange={selection.toggleAll}
                      label="Seleccionar todas las promesas de esta página"
                    />
                  </TableHead>
                  <TableHead className={CRM_SURFACES.textMuted}>Cliente</TableHead>
                  <TableHead className={CRM_SURFACES.textMuted}>Cédula</TableHead>
                  <TableHead className={CRM_SURFACES.textMuted}>ONUs</TableHead>
                  <TableHead className={CRM_SURFACES.textMuted}>Pago/mensualidad</TableHead>
                  <TableHead className={CRM_SURFACES.textMuted}>Referencia</TableHead>
                  <TableHead className={CRM_SURFACES.textMuted}>Tiempo restante</TableHead>
                  <TableHead className={CRM_SURFACES.textMuted}>Estado</TableHead>
                  <TableHead className={`text-right ${CRM_SURFACES.textMuted}`}>Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageRows.map((promise) => {
                  const expired = isPromiseExpired(
                    promise.expiresAt,
                    now,
                    promise.status,
                  );
                  const displayStatus = expired ? "expired" : promise.status;
                  const remaining = formatPromiseRemaining(
                    promise.expiresAt,
                    now,
                    displayStatus,
                  );
                  const urgent = promiseRemainingIsUrgent(
                    promise.expiresAt,
                    now,
                    promise.status,
                  );
                  const serviceEnabled = canDisablePaymentPromise(displayStatus);
                  const rowBusy = busyId === promise.id;
                  const reason = reasonLabel(promise.reason);

                  return (
                    <TableRow
                      key={promise.id}
                      aria-busy={rowBusy}
                      className={
                        expired
                          ? "bg-amber-50 hover:bg-amber-100/80 dark:bg-amber-950/30 dark:hover:bg-amber-950/50"
                          : CRM_SURFACES.hover
                      }>
                      <TableCell>
                        <TableSelectCheckbox
                          checked={selection.isSelected(promise.id)}
                          onCheckedChange={() => selection.toggle(promise.id)}
                          label={`Seleccionar promesa de ${promise.clientName}`}
                        />
                      </TableCell>
                      <TableCell>
                        <div
                          className={`max-w-48 truncate font-semibold ${CRM_SURFACES.textPrimary}`}
                          title={promise.clientName}>
                          {promise.clientName}
                        </div>
                      </TableCell>
                      <TableCell className={`font-mono text-xs ${CRM_SURFACES.textSecondary}`}>
                        {promise.cedula || "—"}
                      </TableCell>
                      <TableCell>
                        <OnuCell ids={promise.onuExternalIds} />
                      </TableCell>
                      <TableCell className={`text-xs ${CRM_SURFACES.textPrimary}`}>
                        {formatPaymentAmount(promise.paidAmount)} /{" "}
                        {formatPaymentAmount(promise.monthlyAmount)}
                      </TableCell>
                      <TableCell className={`max-w-36 truncate font-mono text-xs ${CRM_SURFACES.textSecondary}`}>
                        {promise.reference || "—"}
                      </TableCell>
                      <TableCell>
                        <span
                          className={
                            urgent || expired
                              ? "font-semibold text-amber-700 dark:text-amber-300"
                              : CRM_SURFACES.textSecondary
                          }>
                          {remaining || "—"}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <div className="flex max-w-56 flex-col items-start gap-1">
                          <Badge variant={STATUS_BADGE[displayStatus]}>
                            {PROMISE_STATUS_LABELS[displayStatus]}
                          </Badge>
                          {expired ? (
                            <span className="text-xs text-amber-800 dark:text-amber-200">
                              La promesa de 48 horas ya venció
                            </span>
                          ) : null}
                          {reason ? (
                            <span className={`text-xs ${CRM_SURFACES.textMuted}`}>{reason}</span>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          {promise.status === "failed" ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="cursor-pointer"
                              disabled={isBusy}
                              aria-label={`Reintentar promesa de ${promise.clientName}`}
                              onClick={() => handleRetry(promise.id)}>
                              <RotateCcw aria-hidden="true" />
                              {rowBusy && busyAction === "retry" ? "Reintentando..." : "Reintentar"}
                            </Button>
                          ) : null}
                          {serviceEnabled ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="cursor-pointer"
                              disabled={isBusy}
                              aria-label={`Inhabilitar servicio de ${promise.clientName}`}
                              onClick={() => handleOpenDisable(promise)}>
                              <PowerOff aria-hidden="true" />
                              Inhabilitar
                            </Button>
                          ) : (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span
                                  className={`inline-flex cursor-not-allowed rounded-md ${CRM_FOCUS_RING}`}
                                  tabIndex={0}
                                  aria-disabled="true"
                                  aria-label={`Inhabilitar servicio de ${promise.clientName}. El servicio no está habilitado`}>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled
                                    aria-label={`Inhabilitar servicio de ${promise.clientName}`}>
                                    <PowerOff aria-hidden="true" />
                                    Inhabilitar
                                  </Button>
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>El servicio no está habilitado</TooltipContent>
                            </Tooltip>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            className="cursor-pointer"
                            disabled={isBusy}
                            aria-label={`Eliminar promesa de ${promise.clientName}`}
                            onClick={() => handleOpenDelete(promise)}>
                            <Trash2 aria-hidden="true" />
                            Eliminar
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>
        ) : null}

        <PaymentsPagination
          page={currentPage}
          pageSize={PAGE_SIZE}
          total={filtered.length}
          isLoading={isLoading || isBusy}
          onPageChange={setPage}
        />
      </div>

      <AlertDialog open={Boolean(confirm)} onOpenChange={handleConfirmOpenChange}>
        <AlertDialogContent className={CRM_DIALOG}>
          <AlertDialogHeader>
            <AlertDialogTitle className={CRM_SURFACES.textPrimary}>
              {dialog?.title}
            </AlertDialogTitle>
            <AlertDialogDescription className={CRM_SURFACES.textMuted}>
              {dialog?.description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {actionError ? (
            <p className="text-sm text-red-700 dark:text-red-200" role="alert">
              {actionError}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isBusy}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className={cn(
                buttonVariants({
                  variant: dialog?.destructive ? "destructive" : "default",
                }),
              )}
              disabled={isBusy}
              onClick={handleConfirmAction}>
              {isBusy ? dialog?.pendingLabel : dialog?.confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TooltipProvider>
  );
};
