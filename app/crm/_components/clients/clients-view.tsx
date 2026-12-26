"use client";

import { useMemo, useRef, useState } from "react";
import { Download, Plus, Upload } from "lucide-react";
import { toast } from "sonner";
import { CrmButton } from "../shared/crm-button";
import type { Client, CreateClientInput, Ticket, UpdateClientInput } from "../../_lib/types";
import {
  DEFAULT_CLIENT_PAGE_SIZE,
  EMPTY_CLIENT_LIST_QUERY,
  filterClients,
  hasActiveClientFilters,
  countClientFranchises,
  listClientPlans,
  sliceClientPage,
  type ClientListQuery,
} from "../../_lib/client-list";
import { ClientDetailDialog } from "./client-detail-dialog";
import { ClientEditDialog } from "./client-edit-dialog";
import { ClientFormDialog } from "./client-form-dialog";
import { ClientsControls, ClientsPagination } from "./clients-controls";
import { ClientsStats } from "./clients-stats";
import { CRM_SURFACES } from "../../_lib/crm-theme";
import { bulkResultMessage, runBulkSequential } from "../../_lib/bulk-actions";
import { useTableSelection } from "../../_hooks/use-table-selection";
import { BulkActionsBar } from "../shared/bulk-actions-bar";
import { ClientsTable } from "./clients-table";
import { runOnuImport, type OnuImportProgress } from "../../_lib/run-onu-import";
import {
  emptyOnuImportView,
  OnuImportDialog,
  type OnuImportView,
} from "./onu-import-dialog";

interface ClientsViewProps {
  clients: Client[];
  tickets: Ticket[];
  onCreateClient: (input: CreateClientInput) => Promise<void>;
  onUpdateClient: (input: UpdateClientInput) => Promise<void>;
  onDeleteClient: (clientId: number) => Promise<void>;
  onClientsChanged?: () => Promise<void> | void;
}

export const ClientsView = ({
  clients,
  tickets,
  onCreateClient,
  onUpdateClient,
  onDeleteClient,
  onClientsChanged,
}: ClientsViewProps) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importLock = useRef(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importView, setImportView] = useState<OnuImportView | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [viewingClient, setViewingClient] = useState<Client | null>(null);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [query, setQuery] = useState<ClientListQuery>(EMPTY_CLIENT_LIST_QUERY);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_CLIENT_PAGE_SIZE);
  const [isBulkBusy, setIsBulkBusy] = useState(false);

  const filteredClients = useMemo(
    () => filterClients(clients, tickets, query),
    [clients, tickets, query],
  );
  const plans = useMemo(() => listClientPlans(clients), [clients]);
  const franchises = useMemo(() => countClientFranchises(clients), [clients]);
  const currentPage = useMemo(
    () => sliceClientPage(filteredClients, page, pageSize),
    [filteredClients, page, pageSize],
  );
  const pageClientIds = useMemo(
    () => currentPage.items.map((client) => client.id),
    [currentPage.items],
  );
  const selection = useTableSelection(pageClientIds);
  const filtersActive = hasActiveClientFilters(query);

  const selectedClients = useMemo(
    () => clients.filter((client) => selection.selectedIds.includes(client.id)),
    [clients, selection.selectedIds],
  );

  const handleQueryChange = (next: ClientListQuery) => {
    setQuery(next);
    setPage(1);
  };

  const handleClearFilters = () => {
    setQuery(EMPTY_CLIENT_LIST_QUERY);
    setPage(1);
  };

  const handlePageSizeChange = (nextSize: number) => {
    setPageSize(nextSize);
    setPage(1);
  };

  const handleOpenEdit = (client: Client) => {
    setEditingClient(client);
  };

  const handleSaveEdit = async (input: UpdateClientInput) => {
    try {
      await onUpdateClient(input);
      setViewingClient((current) =>
        current?.id === input.id
          ? {
              ...current,
              name: input.name,
              phone: input.phone,
              cedula: input.cedula ?? null,
              plan: input.plan ?? null,
              zone: input.zone ?? null,
              account: input.account,
              app_enabled: input.app_enabled,
            }
          : current,
      );
      toast.success("Cliente actualizado");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo actualizar el cliente");
      throw error;
    }
  };

  const handleDelete = async (client: Client) => {
    const confirmed = window.confirm(
      `¿Eliminar a ${client.name}? Se quitan sus tickets y el acceso a la app. Las conversaciones quedan sin cliente vinculado.`,
    );
    if (!confirmed) return;

    try {
      await onDeleteClient(client.id);
      selection.removeIds([client.id]);
      if (viewingClient?.id === client.id) setViewingClient(null);
      if (editingClient?.id === client.id) setEditingClient(null);
      toast.success("Cliente eliminado");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo eliminar el cliente");
    }
  };

  const handleBulkDelete = async () => {
    if (!selectedClients.length || isBulkBusy) return;
    const confirmed = window.confirm(
      `¿Eliminar ${selectedClients.length} clientes? Se quitan sus tickets y el acceso a la app. Las conversaciones quedan sin cliente vinculado.`,
    );
    if (!confirmed) return;

    setIsBulkBusy(true);
    try {
      const result = await runBulkSequential(selectedClients, async (client) => {
        await onDeleteClient(client.id);
      });
      selection.clear();
      if (viewingClient && selectedClients.some((client) => client.id === viewingClient.id)) {
        setViewingClient(null);
      }
      if (editingClient && selectedClients.some((client) => client.id === editingClient.id)) {
        setEditingClient(null);
      }
      if (result.failed) {
        toast.error(
          bulkResultMessage(result, {
            singular: "cliente",
            plural: "clientes",
            verb: "eliminados",
          }),
        );
      } else {
        toast.success(
          bulkResultMessage(result, {
            singular: "cliente",
            plural: "clientes",
            verb: "eliminados",
          }),
        );
      }
    } finally {
      setIsBulkBusy(false);
    }
  };

  const handleBulkAppEnabled = async (appEnabled: boolean) => {
    if (!selectedClients.length || isBulkBusy) return;
    setIsBulkBusy(true);
    try {
      const result = await runBulkSequential(selectedClients, async (client) => {
        const phone = (client.phone || "").trim();
        if (phone.replace(/\D/g, "").length < 8) {
          throw new Error(`${client.name} no tiene un teléfono válido`);
        }
        await onUpdateClient({
          id: client.id,
          name: client.name,
          phone,
          cedula: client.cedula ?? null,
          plan: client.plan ?? null,
          zone: client.zone ?? null,
          account: client.account || "Prospecto",
          app_enabled: appEnabled,
        });
      });
      const message = bulkResultMessage(result, {
        singular: "cliente",
        plural: "clientes",
        verb: appEnabled ? "con app habilitada" : "con app desactivada",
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

  const handleDownloadTemplate = async () => {
    try {
      let part = 1;
      let parts = 1;
      while (part <= parts) {
        const response = await fetch(`/api/crm/clients/onu-template?part=${part}`, {
          cache: "no-store",
        });
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(payload?.error || "No se pudo descargar la plantilla");
        }
        parts = Number(response.headers.get("X-Onu-Template-Parts") || 1);
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download =
          parts === 1
            ? "plantilla-equipos.xlsx"
            : `plantilla-equipos-${part}-de-${parts}.xlsx`;
        link.click();
        URL.revokeObjectURL(url);
        part += 1;
      }
      toast.success(
        parts === 1
          ? "Plantilla descargada"
          : `Se descargaron ${parts} plantillas de hasta 500 clientes`,
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "No se pudo descargar la plantilla",
      );
    }
  };

  const handleImportFile = (file: File) => {
    if (importLock.current) return;
    importLock.current = true;
    setIsImporting(true);
    setImportView(emptyOnuImportView());

    void runOnuImport(file, (progress: OnuImportProgress) => {
      setImportView((current) => {
        const base = current || emptyOnuImportView();
        const activity =
          progress.message === base.message
            ? base.activity
            : [...base.activity, progress.message];
        return {
          status: progress.done ? "done" : "running",
          message: progress.message,
          total: progress.total,
          processed: progress.processed,
          linked: progress.linked,
          updated: progress.updated,
          skipped: progress.skipped,
          errors: progress.errors,
          activity,
        };
      });
    })
      .then(async (result) => {
        if (!result.linked && !result.updated) return;
        try {
          await onClientsChanged?.();
        } catch (refreshError) {
          console.error("[ONU_IMPORT] refresh", refreshError);
        }
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error ? error.message : "No se pudo importar la plantilla";
        setImportView((current) => ({
          ...(current || emptyOnuImportView()),
          status: "error",
          message,
        }));
        toast.error(message);
      })
      .finally(() => {
        importLock.current = false;
        setIsImporting(false);
      });
  };

  const viewingFromList =
    viewingClient && clients.find((client) => client.id === viewingClient.id);

  return (
    <div className={`crm-scrollbar crm-page-body min-h-0 flex-1 overflow-y-auto p-4 md:p-6`}>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className={`text-xl font-semibold md:text-2xl ${CRM_SURFACES.textPrimary}`}>Clientes</h2>
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>
            Suscriptores de la organización
          </p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <CrmButton
            type="button"
            variant="secondary"
            onClick={() => void handleDownloadTemplate()}
            className="w-full sm:w-auto"
          >
            <Download className="mr-2 size-4" aria-hidden="true" />
            Plantilla equipos
          </CrmButton>
          <CrmButton
            type="button"
            variant="secondary"
            disabled={isImporting}
            onClick={() => fileInputRef.current?.click()}
            className="w-full sm:w-auto"
          >
            <Upload className="mr-2 size-4" aria-hidden="true" />
            {isImporting ? "Importando…" : "Importar equipos"}
          </CrmButton>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            aria-label="Importar plantilla de equipos"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void handleImportFile(file);
            }}
          />
          <CrmButton type="button" onClick={() => setIsDialogOpen(true)} className="w-full sm:w-auto">
            <Plus className="mr-2 size-4" aria-hidden="true" />
            Nuevo cliente
          </CrmButton>
        </div>
      </div>
      <div className="space-y-5">
        <ClientsStats clients={clients} tickets={tickets} />
        {clients.length ? (
          <ClientsControls
            query={query}
            plans={plans}
            franchises={franchises}
            hasActiveFilters={filtersActive}
            onQueryChange={handleQueryChange}
            onClear={handleClearFilters}
          />
        ) : null}
        <BulkActionsBar
          selectedCount={selection.selectedIds.length}
          noun={selection.selectedIds.length === 1 ? "cliente seleccionado" : "clientes seleccionados"}
          disabled={isBulkBusy}
          onClear={selection.clear}>
          <CrmButton
            type="button"
            size="sm"
            variant="secondary"
            disabled={isBulkBusy}
            onClick={() => void handleBulkAppEnabled(true)}>
            Habilitar app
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
        <ClientsTable
          clients={currentPage.items}
          tickets={tickets}
          selectedIds={selection.selectedIds}
          allSelected={selection.allSelected}
          someSelected={selection.someSelected}
          emptyMessage={
            clients.length
              ? "Ningún cliente coincide con la búsqueda o los filtros."
              : "Sin clientes aún."
          }
          onToggleSelect={selection.toggle}
          onToggleSelectAll={selection.toggleAll}
          onView={setViewingClient}
          onEdit={handleOpenEdit}
          onDelete={(client) => void handleDelete(client)}
        />
        <ClientsPagination
          page={currentPage.page}
          pageSize={pageSize}
          total={currentPage.total}
          filtered={filtersActive}
          onPageChange={setPage}
          onPageSizeChange={handlePageSizeChange}
        />
      </div>
      <OnuImportDialog view={importView} onClose={() => setImportView(null)} />
      <ClientFormDialog
        open={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        onCreateClient={onCreateClient}
      />
      <ClientDetailDialog
        open={Boolean(viewingFromList)}
        client={viewingFromList ?? null}
        tickets={tickets}
        onOpenChange={(open) => {
          if (!open) setViewingClient(null);
        }}
        onEdit={handleOpenEdit}
      />
      <ClientEditDialog
        open={Boolean(editingClient)}
        client={editingClient}
        onOpenChange={(open) => {
          if (!open) setEditingClient(null);
        }}
        onSave={handleSaveEdit}
      />
    </div>
  );
};
