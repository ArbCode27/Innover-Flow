import type {
  InstallationMedia,
  InstallationMediaKind,
  InstallationOrder,
  InstallationPriority,
  InstallationStatus,
} from "./types";

const asString = (value: unknown) => (value == null || value === "" ? null : String(value));

const asNumber = (value: unknown) => {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const asStatus = (value: unknown): InstallationStatus => {
  if (value === "scheduled" || value === "done" || value === "cancelled" || value === "open") {
    return value;
  }
  return "open";
};

const asPriority = (value: unknown): InstallationPriority => {
  if (value === "low" || value === "high" || value === "urgent" || value === "medium") {
    return value;
  }
  return "medium";
};

const asMediaKind = (value: unknown): InstallationMediaKind =>
  value === "other" ? "other" : "facade";

export const mapInstallationMediaRow = (row: Record<string, unknown>): InstallationMedia => ({
  id: String(row.id || ""),
  mediaUrl: String(row.media_url || ""),
  mediaKind: asMediaKind(row.media_kind),
  sortOrder: Number(row.sort_order || 0),
  createdAt: String(row.created_at || ""),
});

export const mapInstallationOrderRow = (
  row: Record<string, unknown>,
  extras?: { hasFacade?: boolean; media?: InstallationMedia[] },
): InstallationOrder => ({
  id: String(row.id || ""),
  organizationId: String(row.organization_id || ""),
  publicId: Number(row.public_id || 0),
  contactName: String(row.contact_name || ""),
  contactPhone: asString(row.contact_phone),
  contactPhoneLast10: asString(row.contact_phone_last10),
  contactDocument: asString(row.contact_document),
  contactEmail: asString(row.contact_email),
  crmClientId: asNumber(row.crm_client_id),
  conversationId: asNumber(row.conversation_id),
  addressText: String(row.address_text || ""),
  mapsUrl: asString(row.maps_url),
  latitude: asNumber(row.latitude),
  longitude: asNumber(row.longitude),
  city: asString(row.city),
  neighborhood: asString(row.neighborhood),
  title: String(row.title || "Instalación nueva"),
  description: asString(row.description),
  notes: asString(row.notes),
  priority: asPriority(row.priority),
  status: asStatus(row.status),
  employeeId: asString(row.employee_id),
  employeeName: asString(row.employee_name),
  employeePhone: asString(row.employee_phone),
  employeePhoneLast10: asString(row.employee_phone_last10),
  employeeDocument: asString(row.employee_document),
  employeeDocumentDigits: asString(row.employee_document_digits),
  windowStart: asString(row.window_start),
  windowEnd: asString(row.window_end),
  closedAt: asString(row.closed_at),
  resolutionNotes: asString(row.resolution_notes),
  resolutionObservation: asString(row.resolution_observation),
  resolutionSolution: asString(row.resolution_solution),
  createdBy: asNumber(row.created_by),
  createdAt: String(row.created_at || ""),
  updatedAt: String(row.updated_at || ""),
  hasFacade: Boolean(extras?.hasFacade),
  media: extras?.media,
});
