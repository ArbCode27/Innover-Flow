"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import type { Technician } from "@/lib/field-tickets/types";
import type { OrganizationRole } from "../../_lib/types";
import { CRM_SURFACES } from "../../_lib/crm-theme";
import { CrmButton } from "../shared/crm-button";
import { LoadingState } from "../shared/loading-state";
import {
  TechnicianFormDialog,
  type TechnicianFormValues,
} from "./technician-form-dialog";
import { TechnicianDetailDialog } from "./technician-detail-dialog";
import { TechniciansTable } from "./technicians-table";
import { bulkResultMessage, runBulkSequential } from "../../_lib/bulk-actions";
import { useTableSelection } from "../../_hooks/use-table-selection";
import { BulkActionsBar } from "../shared/bulk-actions-bar";

interface TechniciansViewProps {
  organizationRole: OrganizationRole | null;
  franchiseOrganizationId?: string;
}

export const TechniciansView = ({
  organizationRole,
  franchiseOrganizationId,
}: TechniciansViewProps) => {
  const canEdit =
    organizationRole === "owner" || organizationRole === "admin";

  const [technicians, setTechnicians] = useState<Technician[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingTechnician, setEditingTechnician] = useState<Technician | null>(
    null,
  );
  const [viewingTechnician, setViewingTechnician] = useState<Technician | null>(
    null,
  );
  const technicianIds = useMemo(
    () => technicians.map((technician) => technician.id),
    [technicians],
  );
  const selection = useTableSelection(technicianIds);
  const [isBulkBusy, setIsBulkBusy] = useState(false);
  const selectedTechnicians = technicians.filter((technician) =>
    selection.selectedIds.includes(technician.id),
  );

  const loadTechnicians = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({ source: "local" });
      if (franchiseOrganizationId) params.set("franchise", franchiseOrganizationId);
      const response = await fetch(`/api/crm/technicians?${params.toString()}`, {
        cache: "no-store",
      });
      const payload = (await response.json()) as {
        data?: Technician[];
        error?: string;
      };
      if (!response.ok) {
        throw new Error(payload.error || "No se pudieron cargar los técnicos");
      }
      const sorted = [...(payload.data || [])].sort((a, b) =>
        a.name.localeCompare(b.name, "es"),
      );
      setTechnicians(sorted);
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "No se pudieron cargar los técnicos",
      );
    } finally {
      setIsLoading(false);
    }
  }, [franchiseOrganizationId]);

  useEffect(() => {
    void loadTechnicians();
  }, [loadTechnicians]);

  const handleOpenCreate = () => {
    setEditingTechnician(null);
    setIsFormOpen(true);
  };

  const handleOpenEdit = (technician: Technician) => {
    setEditingTechnician(technician);
    setIsFormOpen(true);
  };

  const handleOpenView = (technician: Technician) => {
    setViewingTechnician(technician);
  };

  const handleSave = async (values: TechnicianFormValues) => {
    if (!canEdit) return;
    setIsSaving(true);
    try {
      const response = await fetch("/api/crm/technicians", {
        method: values.id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: values.id,
          name: values.name,
          phone: values.phone,
          document: values.document,
          is_supervisor: values.isSupervisor,
          app_enabled: values.appEnabled,
        }),
      });
      const payload = (await response.json()) as {
        data?: Technician;
        error?: string;
      };
      if (!response.ok || !payload.data) {
        throw new Error(payload.error || "No se pudo guardar");
      }

      setTechnicians((current) => {
        const others = current.filter((item) => item.id !== payload.data!.id);
        return [...others, payload.data!].sort((a, b) =>
          a.name.localeCompare(b.name, "es"),
        );
      });
      toast.success(values.id ? "Técnico actualizado" : "Técnico registrado");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "No se pudo guardar el técnico";
      toast.error(message);
      throw error;
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (technician: Technician) => {
    if (!canEdit) return;
    const confirmed = window.confirm(
      `¿Eliminar a ${technician.name} del catálogo? Los tickets históricos no se borran.`,
    );
    if (!confirmed) return;

    try {
      const response = await fetch(
        `/api/crm/technicians?id=${encodeURIComponent(technician.id)}`,
        { method: "DELETE" },
      );
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "No se pudo eliminar");
      }
      setTechnicians((current) =>
        current.filter((item) => item.id !== technician.id),
      );
      selection.removeIds([technician.id]);
      if (viewingTechnician?.id === technician.id) {
        setViewingTechnician(null);
      }
      toast.success("Técnico eliminado");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "No se pudo eliminar",
      );
    }
  };

  const handleBulkDelete = async () => {
    if (!canEdit || !selectedTechnicians.length || isBulkBusy) return;
    const confirmed = window.confirm(
      `¿Eliminar ${selectedTechnicians.length} técnicos del catálogo? Los tickets históricos no se borran.`,
    );
    if (!confirmed) return;

    setIsBulkBusy(true);
    try {
      const result = await runBulkSequential(selectedTechnicians, async (technician) => {
        const response = await fetch(
          `/api/crm/technicians?id=${encodeURIComponent(technician.id)}`,
          { method: "DELETE" },
        );
        const payload = (await response.json()) as { error?: string };
        if (!response.ok) {
          throw new Error(payload.error || "No se pudo eliminar");
        }
      });
      const deletedIds = selectedTechnicians.map((technician) => technician.id);
      if (!result.failed) {
        setTechnicians((current) =>
          current.filter((item) => !deletedIds.includes(item.id)),
        );
        selection.clear();
      } else {
        await loadTechnicians();
        selection.clear();
      }
      if (viewingTechnician && deletedIds.includes(viewingTechnician.id)) {
        setViewingTechnician(null);
      }
      const message = bulkResultMessage(result, {
        singular: "técnico",
        plural: "técnicos",
        verb: "eliminados",
      });
      if (result.failed) toast.error(message);
      else toast.success(message);
    } finally {
      setIsBulkBusy(false);
    }
  };

  const handleBulkAppEnabled = async (appEnabled: boolean) => {
    if (!canEdit || !selectedTechnicians.length || isBulkBusy) return;
    setIsBulkBusy(true);
    try {
      const result = await runBulkSequential(selectedTechnicians, async (technician) => {
        const response = await fetch("/api/crm/technicians", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: technician.id,
            name: technician.name,
            phone: technician.phone,
            document: technician.document,
            is_supervisor: technician.isSupervisor,
            app_enabled: appEnabled,
          }),
        });
        const payload = (await response.json()) as {
          data?: Technician;
          error?: string;
        };
        if (!response.ok || !payload.data) {
          throw new Error(payload.error || "No se pudo actualizar el técnico");
        }
        setTechnicians((current) =>
          current.map((item) => (item.id === payload.data!.id ? payload.data! : item)),
        );
      });
      const message = bulkResultMessage(result, {
        singular: "técnico",
        plural: "técnicos",
        verb: appEnabled ? "con app activa" : "con app inactiva",
      });
      if (result.failed) toast.error(message);
      else {
        toast.success(message);
        selection.clear();
      }
    } finally {
      setIsBulkBusy(false);
    }
  };

  const handleSyncWispro = async () => {
    if (!canEdit || isSyncing) return;
    setIsSyncing(true);
    try {
      const response = await fetch("/api/crm/technicians/sync", {
        method: "POST",
      });
      const payload = (await response.json()) as {
        synced?: number;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(payload.error || "No se pudo sincronizar");
      }
      toast.success(
        `Sincronizados ${payload.synced ?? 0} técnicos`,
      );
      await loadTechnicians();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "No se pudo sincronizar",
      );
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="crm-scrollbar crm-page-body min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2
            className={`text-xl font-semibold md:text-2xl ${CRM_SURFACES.textPrimary}`}
          >
            Técnicos y supervisores
          </h2>
          <p className={`mt-1 text-sm ${CRM_SURFACES.textMuted}`}>
            Catálogo de campo: asigna tickets, habilita acceso a la app y marca
            supervisores. Contraseña de app = cédula (dígitos) + iniciales del
            nombre.
          </p>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <CrmButton
              type="button"
              variant="secondary"
              disabled={isSyncing}
              onClick={() => void handleSyncWispro()}
            >
              <RefreshCw
                className={`mr-2 size-4 ${isSyncing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              {isSyncing ? "Sincronizando…" : "Sincronizar"}
            </CrmButton>
            <CrmButton
              type="button"
              onClick={handleOpenCreate}
              className="w-full sm:w-auto"
            >
              <Plus className="mr-2 size-4" aria-hidden="true" />
              Nuevo técnico
            </CrmButton>
          </div>
        ) : null}
      </div>

      {isLoading ? <LoadingState label="Cargando técnicos…" /> : null}

      {!isLoading && loadError ? (
        <div
          className={`flex flex-wrap items-center gap-3 rounded-2xl p-4 ${CRM_SURFACES.elevated}`}
        >
          <p className="text-sm text-destructive">{loadError}</p>
          <CrmButton
            type="button"
            variant="secondary"
            onClick={() => void loadTechnicians()}
          >
            Reintentar
          </CrmButton>
        </div>
      ) : null}

      {!isLoading && !loadError ? (
        <>
          <p className={`mb-3 text-sm ${CRM_SURFACES.textMuted}`}>
            {technicians.length}{" "}
            {technicians.length === 1 ? "registro" : "registros"}
          </p>
          {canEdit ? (
            <div className="mb-3">
              <BulkActionsBar
                selectedCount={selection.selectedIds.length}
                noun={
                  selection.selectedIds.length === 1
                    ? "técnico seleccionado"
                    : "técnicos seleccionados"
                }
                disabled={isBulkBusy}
                onClear={selection.clear}>
                <CrmButton
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isBulkBusy}
                  onClick={() => void handleBulkAppEnabled(true)}>
                  Activar app
                </CrmButton>
                <CrmButton
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isBulkBusy}
                  onClick={() => void handleBulkAppEnabled(false)}>
                  Desactivar app
                </CrmButton>
                <CrmButton
                  type="button"
                  size="sm"
                  variant="danger"
                  disabled={isBulkBusy}
                  onClick={() => void handleBulkDelete()}>
                  Eliminar seleccionados
                </CrmButton>
              </BulkActionsBar>
            </div>
          ) : null}
          <TechniciansTable
            technicians={technicians}
            canEdit={canEdit}
            selectedIds={selection.selectedIds}
            allSelected={selection.allSelected}
            someSelected={selection.someSelected}
            onToggleSelect={selection.toggle}
            onToggleSelectAll={selection.toggleAll}
            onView={handleOpenView}
            onEdit={handleOpenEdit}
            onDelete={(technician) => void handleDelete(technician)}
          />
          {!canEdit ? (
            <p className={`mt-3 text-xs ${CRM_SURFACES.textMuted}`}>
              Solo un administrador puede crear, editar o eliminar técnicos.
            </p>
          ) : null}
        </>
      ) : null}

      <TechnicianFormDialog
        open={isFormOpen}
        editingTechnician={editingTechnician}
        isSaving={isSaving}
        onOpenChange={setIsFormOpen}
        onSave={handleSave}
      />

      <TechnicianDetailDialog
        open={Boolean(viewingTechnician)}
        technician={viewingTechnician}
        canEdit={canEdit}
        onOpenChange={(open) => {
          if (!open) setViewingTechnician(null);
        }}
        onEdit={handleOpenEdit}
      />
    </div>
  );
};
