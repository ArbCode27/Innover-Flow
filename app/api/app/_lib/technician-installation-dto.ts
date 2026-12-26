import {
  fieldTicketPriorityLabel,
  fieldTicketStatusLabel,
} from "@/lib/field-tickets";
import type { InstallationOrder } from "@/lib/installation-orders";

const facadeMediaUrls = (order: InstallationOrder) =>
  (order.media || [])
    .filter((item) => item.mediaKind === "facade" && item.mediaUrl)
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .map((item) => item.mediaUrl);

export const toTechnicianInstallationDto = (order: InstallationOrder) => {
  const urls = facadeMediaUrls(order);
  return {
    id: order.id,
    public_id: order.publicId,
    title: order.title,
    description: order.description,
    notes: order.notes,
    status: order.status,
    status_label: fieldTicketStatusLabel(order.status),
    priority: order.priority,
    priority_label: fieldTicketPriorityLabel(order.priority),
    contact_name: order.contactName,
    contact_phone: order.contactPhone,
    contact_document: order.contactDocument,
    address_text: order.addressText,
    city: order.city,
    neighborhood: order.neighborhood,
    maps_url: order.mapsUrl,
    latitude: order.latitude,
    longitude: order.longitude,
    window_start: order.windowStart,
    window_end: order.windowEnd,
    employee_id: order.employeeId,
    employee_name: order.employeeName,
    facade_media_url: urls[0] ?? null,
    facade_media_urls: urls,
    closed_at: order.closedAt,
    resolution_observation: order.resolutionObservation,
    resolution_solution: order.resolutionSolution,
    created_at: order.createdAt,
  };
};
