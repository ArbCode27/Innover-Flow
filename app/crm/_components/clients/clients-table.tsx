"use client";

import { Eye, MoreHorizontal, Pencil, Smartphone, Trash2 } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CRM_MENU, CRM_MENU_ITEM, CRM_SURFACES, CRM_TABLE } from "../../_lib/crm-theme";
import { formatClientDocument } from "../../_lib/client-profile-utils";
import type { Client, Ticket } from "../../_lib/types";
import { AvatarInitials } from "../shared/avatar-initials";
import { CrmButton } from "../shared/crm-button";
import { StatusBadge } from "../shared/status-badge";
import {
  headerSelectState,
  TableSelectCheckbox,
} from "../shared/table-select-checkbox";

interface ClientsTableProps {
  clients: Client[];
  tickets: Ticket[];
  selectedIds: number[];
  allSelected: boolean;
  someSelected: boolean;
  emptyMessage?: string;
  onToggleSelect: (id: number) => void;
  onToggleSelectAll: () => void;
  onView: (client: Client) => void;
  onEdit: (client: Client) => void;
  onDelete: (client: Client) => void;
}

export const ClientsTable = ({
  clients,
  tickets,
  selectedIds,
  allSelected,
  someSelected,
  emptyMessage = "Sin clientes aún.",
  onToggleSelect,
  onToggleSelectAll,
  onView,
  onEdit,
  onDelete,
}: ClientsTableProps) => {
  return (
    <div className={CRM_TABLE}>
      <div className="overflow-x-auto">
        <Table className="min-w-[1180px]">
          <TableHeader>
            <TableRow className={`${CRM_SURFACES.border} hover:bg-transparent`}>
              <TableHead className="w-10">
                <TableSelectCheckbox
                  checked={headerSelectState(allSelected, someSelected)}
                  onCheckedChange={onToggleSelectAll}
                  label="Seleccionar todos los clientes de esta página"
                />
              </TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Cliente</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Cédula / Doc</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Teléfono</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Plan</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Zona</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Franquicia</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Estado</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>App Móvil</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Tickets</TableHead>
              <TableHead className={`text-right ${CRM_SURFACES.textMuted}`}>
                Acciones
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {clients.length ? (
              clients.map((client) => {
                const openTickets = tickets.filter(
                  (ticket) => ticket.client_id === client.id && ticket.status !== "Resuelto",
                );
                const isAppEnabled = client.app_enabled !== false;

                return (
                  <TableRow key={client.id} className={`${CRM_SURFACES.border} ${CRM_SURFACES.hover}`}>
                    <TableCell>
                      <TableSelectCheckbox
                        checked={selectedIds.includes(client.id)}
                        onCheckedChange={() => onToggleSelect(client.id)}
                        label={`Seleccionar a ${client.name}`}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <AvatarInitials
                          name={client.name}
                          initials={client.initials}
                          color={client.color}
                          bg={client.bg}
                          size="sm"
                        />
                        <span className={`font-medium ${CRM_SURFACES.textPrimary}`}>
                          {client.name}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {client.cedula ? (
                        <span className="rounded bg-muted/50 px-1.5 py-0.5 text-foreground">
                          {formatClientDocument(client.cedula)}
                        </span>
                      ) : (
                        <span className={CRM_SURFACES.textMuted}>—</span>
                      )}
                    </TableCell>
                    <TableCell className={`font-mono ${CRM_SURFACES.textMuted}`}>
                      {client.phone}
                    </TableCell>
                    <TableCell className={CRM_SURFACES.textSecondary}>
                      {client.plan || "—"}
                    </TableCell>
                    <TableCell className={CRM_SURFACES.textMuted}>
                      {client.zone || "—"}
                    </TableCell>
                    <TableCell className={CRM_SURFACES.textSecondary}>
                      {client.franquicia?.trim() || "—"}
                    </TableCell>
                    <TableCell>
                      {client.account ? (
                        <StatusBadge status={client.account} />
                      ) : (
                        <span className={CRM_SURFACES.textMuted}>—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {isAppEnabled ? (
                        <Badge
                          variant="secondary"
                          className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 gap-1 text-[11px]"
                        >
                          <Smartphone className="size-3" aria-hidden="true" />
                          Habilitada
                        </Badge>
                      ) : (
                        <Badge
                          variant="secondary"
                          className="bg-muted text-muted-foreground border-border/40 text-[11px]"
                        >
                          Inactiva
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={
                          openTickets.length
                            ? `${openTickets.length} abierto${openTickets.length > 1 ? "s" : ""}`
                            : "Resuelto"
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <CrmButton
                              type="button"
                              variant="secondary"
                              size="icon"
                              className="size-8"
                              aria-label={`Acciones de ${client.name}`}>
                              <MoreHorizontal className="size-4" aria-hidden="true" />
                            </CrmButton>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className={CRM_MENU}>
                            <DropdownMenuItem
                              className={CRM_MENU_ITEM}
                              onClick={() => onView(client)}>
                              <Eye className="size-4" aria-hidden="true" />
                              Ver ficha
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className={CRM_MENU_ITEM}
                              onClick={() => onEdit(client)}>
                              <Pencil className="size-4" aria-hidden="true" />
                              Editar
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className={`${CRM_MENU_ITEM} text-destructive`}
                              onClick={() => onDelete(client)}>
                              <Trash2 className="size-4" aria-hidden="true" />
                              Eliminar
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            ) : (
              <TableRow className={CRM_SURFACES.border}>
                <TableCell colSpan={11} className={`h-24 text-center ${CRM_SURFACES.textMuted}`}>
                  {emptyMessage}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
};
