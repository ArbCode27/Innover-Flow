"use client";

import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Technician } from "@/lib/field-tickets";
import type { InstallationOrder, InstallationStatus } from "@/lib/installation-orders";
import type { InstallationOrderPayload } from "../../_lib/installation-client";
import { FieldTicketReassignDialog } from "../tickets/field-ticket-reassign-dialog";
import { LoadingState } from "../shared/loading-state";
import { CRM_DIALOG, CRM_SURFACES } from "../../_lib/crm-theme";
import { InstallationDetailDialog } from "./installation-detail-dialog";
import { InstallationFinalizeDialog } from "./installation-finalize-dialog";
import { InstallationFormDialog } from "./installation-form-dialog";
import { InstallationsTable } from "./installations-table";

type StatusTab = "all" | InstallationStatus;
type DateOrder = "asc" | "desc";

interface InstallationsViewProps {
  orders: InstallationOrder[];
  technicians: Technician[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onCreate: (payload: InstallationOrderPayload) => Promise<InstallationOrder>;
  onEdit: (id: string, payload: InstallationOrderPayload) => Promise<InstallationOrder>;
  onFinalize: (id: string, observation: string, solution?: string | null) => Promise<InstallationOrder>;
  onReassign: (id: string, employeeId: string) => Promise<InstallationOrder>;
  onDelete: (id: string) => Promise<void>;
  onBulkReassign: (ids: string[], employeeId: string) => Promise<void>;
  onBulkDelete: (ids: string[]) => Promise<void>;
  onGetOrder: (id: string) => Promise<InstallationOrder>;
  onUploadFacade: (file: File) => Promise<string>;
}

const matchesSearch = (order: InstallationOrder, term: string) => {
  if (!term) return true;
  const haystack = [
    order.contactName,
    order.contactPhone,
    order.addressText,
    order.city,
    order.neighborhood,
    order.title,
    order.employeeName,
    String(order.publicId),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(term);
};

export const InstallationsView = ({
  orders,
  technicians,
  isLoading,
  error,
  onRefresh,
  onCreate,
  onEdit,
  onFinalize,
  onReassign,
  onDelete,
  onBulkReassign,
  onBulkDelete,
  onGetOrder,
  onUploadFacade,
}: InstallationsViewProps) => {
  const [statusTab, setStatusTab] = useState<StatusTab>("scheduled");
  const [search, setSearch] = useState("");
  const [priority, setPriority] = useState("all");
  const [technicianId, setTechnicianId] = useState("all");
  const [dateOrder, setDateOrder] = useState<DateOrder>("desc");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editing, setEditing] = useState<InstallationOrder | null>(null);
  const [detail, setDetail] = useState<InstallationOrder | null>(null);
  const [finalizing, setFinalizing] = useState<InstallationOrder | null>(null);
  const [reassigning, setReassigning] = useState<InstallationOrder | null>(null);
  const [bulkReassignOpen, setBulkReassignOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<InstallationOrder | InstallationOrder[] | null>(null);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const next = orders.filter((order) => {
      if (statusTab !== "all" && order.status !== statusTab) return false;
      if (priority !== "all" && order.priority !== priority) return false;
      if (technicianId === "unassigned" && order.employeeId) return false;
      if (
        technicianId !== "all" &&
        technicianId !== "unassigned" &&
        order.employeeId !== technicianId
      ) {
        return false;
      }
      return matchesSearch(order, term);
    });
    next.sort((left, right) => {
      const delta = Date.parse(left.createdAt) - Date.parse(right.createdAt);
      return dateOrder === "asc" ? delta : -delta;
    });
    return next;
  }, [orders, statusTab, search, priority, technicianId, dateOrder]);

  const handleDetail = async (order: InstallationOrder) => {
    try {
      setDetail(await onGetOrder(order.id));
    } catch (loadError) {
      toast.error(loadError instanceof Error ? loadError.message : "No se pudo abrir la orden");
    }
  };

  const handleEdit = async (order: InstallationOrder) => {
    try {
      setEditing(await onGetOrder(order.id));
    } catch (loadError) {
      toast.error(loadError instanceof Error ? loadError.message : "No se pudo abrir la orden");
    }
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  const handleToggleSelectAll = () => {
    setSelectedIds((current) =>
      filtered.every((order) => current.includes(order.id))
        ? []
        : filtered.map((order) => order.id),
    );
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const targets = Array.isArray(pendingDelete) ? pendingDelete : [pendingDelete];
    try {
      if (targets.length === 1) {
        await onDelete(targets[0].id);
      } else {
        await onBulkDelete(targets.map((order) => order.id));
      }
      setSelectedIds((current) => current.filter((id) => !targets.some((order) => order.id === id)));
      setPendingDelete(null);
    } catch (deleteError) {
      toast.error(deleteError instanceof Error ? deleteError.message : "No se pudo eliminar");
    }
  };

  const deleteCount = Array.isArray(pendingDelete) ? pendingDelete.length : pendingDelete ? 1 : 0;

  return (
    <div className="crm-scrollbar crm-page-body min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className={`text-xl font-semibold md:text-2xl ${CRM_SURFACES.textPrimary}`}>
            Instalaciones
          </h2>
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>
            Órdenes de instalación para prospectos y clientes nuevos
          </p>
        </div>
        <Button type="button" onClick={() => setIsCreateOpen(true)}>
          <Plus className="size-4" aria-hidden="true" />
          Crear orden
        </Button>
      </div>

      <div className="mb-4 flex flex-col gap-3">
        <Tabs value={statusTab} onValueChange={(value) => setStatusTab(value as StatusTab)}>
          <TabsList>
            <TabsTrigger value="all">Todos</TabsTrigger>
            <TabsTrigger value="open">Abiertos</TabsTrigger>
            <TabsTrigger value="scheduled">Agendados</TabsTrigger>
            <TabsTrigger value="done">Cerrados</TabsTrigger>
            <TabsTrigger value="cancelled">Cancelados</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex flex-wrap gap-2">
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar contacto, teléfono, dirección o #"
            className={`min-w-[16rem] flex-1 ${CRM_SURFACES.input}`}
            aria-label="Buscar instalaciones"
          />
          <Select value={priority} onValueChange={setPriority}>
            <SelectTrigger className={`w-40 ${CRM_SURFACES.input}`} aria-label="Prioridad">
              <SelectValue placeholder="Prioridad" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Toda prioridad</SelectItem>
              <SelectItem value="low">Baja</SelectItem>
              <SelectItem value="medium">Media</SelectItem>
              <SelectItem value="high">Alta</SelectItem>
              <SelectItem value="urgent">Urgente</SelectItem>
            </SelectContent>
          </Select>
          <Select value={technicianId} onValueChange={setTechnicianId}>
            <SelectTrigger className={`w-48 ${CRM_SURFACES.input}`} aria-label="Técnico">
              <SelectValue placeholder="Técnico" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos los técnicos</SelectItem>
              <SelectItem value="unassigned">Sin asignar</SelectItem>
              {technicians.map((technician) => (
                <SelectItem key={technician.id} value={technician.id}>
                  {technician.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={dateOrder} onValueChange={(value) => setDateOrder(value as DateOrder)}>
            <SelectTrigger className={`w-44 ${CRM_SURFACES.input}`} aria-label="Orden por fecha">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="desc">Fecha más reciente</SelectItem>
              <SelectItem value="asc">Fecha más antigua</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {selectedIds.length ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setBulkReassignOpen(true)}>
              Reasignar seleccionados
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={() =>
                setPendingDelete(orders.filter((order) => selectedIds.includes(order.id)))
              }
            >
              Eliminar seleccionados
            </Button>
          </div>
        ) : null}
      </div>

      {isLoading ? (
        <LoadingState label="Cargando instalaciones..." />
      ) : error ? (
        <div className="space-y-3">
          <p className="text-sm text-rose-600">{error}</p>
          <Button type="button" variant="outline" onClick={() => void onRefresh()}>
            Reintentar
          </Button>
        </div>
      ) : filtered.length === 0 ? (
        <p className={`text-sm ${CRM_SURFACES.textMuted}`}>No hay instalaciones con estos filtros.</p>
      ) : (
        <InstallationsTable
          orders={filtered}
          selectedIds={selectedIds}
          onToggleSelect={handleToggleSelect}
          onToggleSelectAll={handleToggleSelectAll}
          onDetail={(order) => void handleDetail(order)}
          onEdit={(order) => void handleEdit(order)}
          onFinalize={setFinalizing}
          onReassign={setReassigning}
          onDelete={setPendingDelete}
        />
      )}

      <InstallationFormDialog
        open={isCreateOpen}
        mode="create"
        technicians={technicians}
        onOpenChange={setIsCreateOpen}
        onUploadFacade={onUploadFacade}
        onSubmit={async (payload) => {
          await onCreate(payload);
        }}
      />
      <InstallationFormDialog
        open={Boolean(editing)}
        mode="edit"
        order={editing}
        technicians={technicians}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        onUploadFacade={onUploadFacade}
        onSubmit={async (payload) => {
          if (!editing) return;
          await onEdit(editing.id, payload);
        }}
      />
      <InstallationDetailDialog
        open={Boolean(detail)}
        order={detail}
        onOpenChange={(open) => {
          if (!open) setDetail(null);
        }}
      />
      <InstallationFinalizeDialog
        open={Boolean(finalizing)}
        order={finalizing}
        onOpenChange={(open) => {
          if (!open) setFinalizing(null);
        }}
        onFinalize={async (id, observation, solution) => {
          await onFinalize(id, observation, solution);
        }}
      />
      <FieldTicketReassignDialog
        open={Boolean(reassigning)}
        technicians={technicians}
        title={reassigning ? `Reasignar orden #${reassigning.publicId}` : "Reasignar orden"}
        onOpenChange={(open) => {
          if (!open) setReassigning(null);
        }}
        onReassign={async (employeeId) => {
          if (!reassigning || !employeeId) {
            toast.error("Selecciona un técnico");
            throw new Error("Selecciona un técnico");
          }
          try {
            await onReassign(reassigning.id, employeeId);
          } catch (reassignError) {
            toast.error(
              reassignError instanceof Error ? reassignError.message : "No se pudo reasignar",
            );
            throw reassignError;
          }
        }}
      />
      <FieldTicketReassignDialog
        open={bulkReassignOpen}
        technicians={technicians}
        count={selectedIds.length}
        title={`Reasignar ${selectedIds.length} órdenes`}
        onOpenChange={setBulkReassignOpen}
        onReassign={async (employeeId) => {
          if (!employeeId) {
            toast.error("Selecciona un técnico");
            return;
          }
          try {
            await onBulkReassign(selectedIds, employeeId);
            setSelectedIds([]);
          } catch (reassignError) {
            toast.error(
              reassignError instanceof Error ? reassignError.message : "No se pudo reasignar",
            );
            throw reassignError;
          }
        }}
      />
      <AlertDialog open={Boolean(pendingDelete)} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <AlertDialogContent className={CRM_DIALOG}>
          <AlertDialogHeader>
            <AlertDialogTitle className={CRM_SURFACES.textPrimary}>
              {deleteCount > 1 ? `Eliminar ${deleteCount} órdenes` : "Eliminar orden"}
            </AlertDialogTitle>
            <AlertDialogDescription className={CRM_SURFACES.textMuted}>
              Se elimina la orden y sus fotos de fachada. Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleConfirmDelete()}>
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
