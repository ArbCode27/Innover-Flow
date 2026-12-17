import {
  fieldTicketKindLabel,
  type FieldTicket,
} from "@/lib/field-tickets";
import type { FieldWorkItem, InstallationOrder } from "./types";

export const fieldTicketToWorkItem = (ticket: FieldTicket): FieldWorkItem => ({
  source: "ticket",
  sourceId: ticket.id,
  publicId: ticket.publicId,
  clientName: ticket.clientName,
  title: ticket.title,
  cause: ticket.cause,
  kindLabel: fieldTicketKindLabel(ticket.kind, ticket.title),
  addressText: ticket.addressText,
  mapsUrl: ticket.mapsUrl,
  latitude: ticket.latitude,
  longitude: ticket.longitude,
  windowStart: ticket.windowStart,
  windowEnd: ticket.windowEnd,
  closedAt: ticket.closedAt,
  status: ticket.status,
  priority: ticket.priority,
  description: ticket.description,
  phone: ticket.clientPhone,
  employeeId: ticket.employeeId,
  facadeMediaUrls: ticket.facadeMediaUrl ? [ticket.facadeMediaUrl] : [],
});

export const installationToWorkItem = (order: InstallationOrder): FieldWorkItem => ({
  source: "installation",
  sourceId: order.id,
  publicId: order.publicId,
  clientName: order.contactName,
  title: order.title?.trim() || "Instalación nueva",
  cause: order.description || order.title,
  kindLabel: "Instalación nueva",
  addressText: order.addressText,
  mapsUrl: order.mapsUrl,
  latitude: order.latitude,
  longitude: order.longitude,
  windowStart: order.windowStart,
  windowEnd: order.windowEnd,
  closedAt: order.closedAt,
  status: order.status,
  priority: order.priority,
  description: order.description,
  phone: order.contactPhone,
  employeeId: order.employeeId,
  facadeMediaUrls: (order.media || [])
    .filter((item) => item.mediaKind === "facade" && item.mediaUrl)
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .slice(0, 4)
    .map((item) => item.mediaUrl),
});
