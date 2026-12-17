"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { buildMapsUrl, fieldTicketPriorityLabel, fieldTicketStatusLabel } from "@/lib/field-tickets";
import type { InstallationOrder } from "@/lib/installation-orders";
import { formatCrmDate } from "../../_lib/formatters";
import { CRM_DIALOG, CRM_SURFACES } from "../../_lib/crm-theme";

interface InstallationDetailDialogProps {
  open: boolean;
  order: InstallationOrder | null;
  onOpenChange: (open: boolean) => void;
}

export const InstallationDetailDialog = ({
  open,
  order,
  onOpenChange,
}: InstallationDetailDialogProps) => {
  if (!order) return null;
  const maps = buildMapsUrl({
    mapsUrl: order.mapsUrl,
    latitude: order.latitude,
    longitude: order.longitude,
  });
  const photos = (order.media || []).filter((item) => item.mediaUrl);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`${CRM_DIALOG} max-h-[90vh] overflow-y-auto sm:max-w-lg`}>
        <DialogHeader>
          <DialogTitle>Orden #{order.publicId}</DialogTitle>
        </DialogHeader>
        <dl className="mt-4 space-y-3 text-sm">
          <div>
            <dt className={CRM_SURFACES.textMuted}>Contacto</dt>
            <dd className={CRM_SURFACES.textPrimary}>
              {order.contactName}
              {order.contactPhone ? ` · ${order.contactPhone}` : ""}
            </dd>
          </div>
          <div>
            <dt className={CRM_SURFACES.textMuted}>Título</dt>
            <dd>{order.title}</dd>
          </div>
          <div>
            <dt className={CRM_SURFACES.textMuted}>Prioridad</dt>
            <dd>{fieldTicketPriorityLabel(order.priority)}</dd>
          </div>
          <div>
            <dt className={CRM_SURFACES.textMuted}>Estado</dt>
            <dd>{fieldTicketStatusLabel(order.status)}</dd>
          </div>
          <div>
            <dt className={CRM_SURFACES.textMuted}>Técnico</dt>
            <dd>{order.employeeName || "Sin asignar"}</dd>
          </div>
          <div>
            <dt className={CRM_SURFACES.textMuted}>Ventana</dt>
            <dd>
              {order.windowStart || order.windowEnd
                ? `${formatCrmDate(order.windowStart)} – ${formatCrmDate(order.windowEnd)}`
                : "Sin agendar"}
            </dd>
          </div>
          <div>
            <dt className={CRM_SURFACES.textMuted}>Dirección</dt>
            <dd>
              {order.addressText}
              {maps ? (
                <>
                  {" "}
                  <a href={maps} target="_blank" rel="noreferrer" className="text-crm-accent hover:underline">
                    Maps
                  </a>
                </>
              ) : null}
            </dd>
          </div>
          {order.city || order.neighborhood ? (
            <div>
              <dt className={CRM_SURFACES.textMuted}>Zona</dt>
              <dd>{[order.neighborhood, order.city].filter(Boolean).join(", ")}</dd>
            </div>
          ) : null}
          {order.description ? (
            <div>
              <dt className={CRM_SURFACES.textMuted}>Descripción</dt>
              <dd className="whitespace-pre-wrap">{order.description}</dd>
            </div>
          ) : null}
          {order.notes ? (
            <div>
              <dt className={CRM_SURFACES.textMuted}>Notas</dt>
              <dd className="whitespace-pre-wrap">{order.notes}</dd>
            </div>
          ) : null}
          {order.resolutionObservation ? (
            <div>
              <dt className={CRM_SURFACES.textMuted}>Observación de cierre</dt>
              <dd className="whitespace-pre-wrap">{order.resolutionObservation}</dd>
            </div>
          ) : null}
          {photos.length ? (
            <div>
              <dt className={CRM_SURFACES.textMuted}>Fachada</dt>
              <dd className="mt-2 grid grid-cols-2 gap-2">
                {photos.map((item) => (
                  <img
                    key={item.id || item.mediaUrl}
                    src={item.mediaUrl}
                    alt="Fachada de la instalación"
                    className="h-28 w-full rounded-md object-cover"
                  />
                ))}
              </dd>
            </div>
          ) : null}
        </dl>
        <DialogFooter className="mt-5">
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
