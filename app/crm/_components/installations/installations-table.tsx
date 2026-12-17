"use client";

import { CheckCircle2, Eye, MapPin, Pencil, Trash2, UserPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { buildMapsUrl, fieldTicketPriorityLabel, fieldTicketStatusLabel } from "@/lib/field-tickets";
import { isOpenInstallationStatus, type InstallationOrder } from "@/lib/installation-orders";
import { formatCrmDate } from "../../_lib/formatters";
import {
  fieldTicketPriorityBadgeClass,
  fieldTicketPriorityRowClass,
} from "../../_lib/field-ticket-priority-styles";
import { CRM_SURFACES, CRM_TABLE } from "../../_lib/crm-theme";

interface InstallationsTableProps {
  orders: InstallationOrder[];
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: () => void;
  onDetail: (order: InstallationOrder) => void;
  onEdit: (order: InstallationOrder) => void;
  onFinalize: (order: InstallationOrder) => void;
  onReassign: (order: InstallationOrder) => void;
  onDelete: (order: InstallationOrder) => void;
}

const formatWindow = (order: InstallationOrder) => {
  if (!order.windowStart && !order.windowEnd) return "Sin ventana";
  if (order.windowStart && order.windowEnd) {
    return `${formatCrmDate(order.windowStart)} – ${formatCrmDate(order.windowEnd)}`;
  }
  return formatCrmDate(order.windowStart || order.windowEnd);
};

export const InstallationsTable = ({
  orders,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onDetail,
  onEdit,
  onFinalize,
  onReassign,
  onDelete,
}: InstallationsTableProps) => {
  const allSelected = orders.length > 0 && orders.every((order) => selectedIds.includes(order.id));

  return (
    <div className={CRM_TABLE}>
      <div className="overflow-x-auto">
        <Table className="min-w-[1100px]">
          <TableHeader>
            <TableRow className={`${CRM_SURFACES.border} hover:bg-transparent`}>
              <TableHead className="w-10">
                <Checkbox
                  checked={allSelected}
                  onCheckedChange={onToggleSelectAll}
                  aria-label="Seleccionar todas las órdenes"
                />
              </TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>#</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Contacto</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Teléfono</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Dirección</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Prioridad</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Estado</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Técnico</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Ventana</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Acciones</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((order) => {
              const maps = buildMapsUrl({
                mapsUrl: order.mapsUrl,
                latitude: order.latitude,
                longitude: order.longitude,
              });
              const open = isOpenInstallationStatus(order.status);
              return (
                <TableRow
                  key={order.id}
                  className={cn(CRM_SURFACES.border, fieldTicketPriorityRowClass(order.priority))}
                  data-priority={order.priority}
                >
                  <TableCell>
                    <Checkbox
                      checked={selectedIds.includes(order.id)}
                      onCheckedChange={() => onToggleSelect(order.id)}
                      aria-label={`Seleccionar orden ${order.publicId}`}
                    />
                  </TableCell>
                  <TableCell className={`font-mono ${CRM_SURFACES.textPrimary}`}>
                    #{order.publicId}
                  </TableCell>
                  <TableCell className={CRM_SURFACES.textPrimary}>{order.contactName}</TableCell>
                  <TableCell className={CRM_SURFACES.textMuted}>
                    {order.contactPhone || "Sin teléfono"}
                  </TableCell>
                  <TableCell className="max-w-[16rem]">
                    <div className={`truncate text-sm ${CRM_SURFACES.textSecondary}`}>
                      {order.addressText}
                    </div>
                    {maps ? (
                      <a
                        href={maps}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-crm-accent hover:underline"
                      >
                        <MapPin className="size-3" aria-hidden="true" />
                        Maps
                      </a>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Badge className={fieldTicketPriorityBadgeClass(order.priority)}>
                      {fieldTicketPriorityLabel(order.priority)}
                    </Badge>
                  </TableCell>
                  <TableCell className={CRM_SURFACES.textSecondary}>
                    {fieldTicketStatusLabel(order.status)}
                  </TableCell>
                  <TableCell className={CRM_SURFACES.textMuted}>
                    {order.employeeName || "Sin asignar"}
                  </TableCell>
                  <TableCell className={`text-xs ${CRM_SURFACES.textMuted}`}>
                    {formatWindow(order)}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <Button type="button" size="sm" variant="outline" aria-label="Ver orden" onClick={() => onDetail(order)}>
                        <Eye className="size-3.5" aria-hidden="true" />
                        Ver
                      </Button>
                      <Button type="button" size="sm" variant="outline" aria-label="Editar orden" onClick={() => onEdit(order)}>
                        <Pencil className="size-3.5" aria-hidden="true" />
                        Editar
                      </Button>
                      <Button type="button" size="sm" variant="outline" aria-label="Reasignar orden" onClick={() => onReassign(order)}>
                        <UserPlus className="size-3.5" aria-hidden="true" />
                        Reasignar
                      </Button>
                      {open ? (
                        <Button type="button" size="sm" variant="outline" aria-label="Finalizar orden" onClick={() => onFinalize(order)}>
                          <CheckCircle2 className="size-3.5" aria-hidden="true" />
                          Finalizar
                        </Button>
                      ) : null}
                      <Button type="button" size="sm" variant="outline" aria-label="Eliminar orden" onClick={() => onDelete(order)}>
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        Eliminar
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
};
