import type { FieldTicketPriority, FieldTicketStatus } from "@/lib/field-tickets";

export const INSTALLATION_STATUSES = ["open", "scheduled", "done", "cancelled"] as const;
export const INSTALLATION_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const INSTALLATION_MEDIA_KINDS = ["facade", "other"] as const;
export const INSTALLATION_OPEN_STATUSES = ["open", "scheduled"] as const;

export type InstallationStatus = (typeof INSTALLATION_STATUSES)[number];
export type InstallationPriority = (typeof INSTALLATION_PRIORITIES)[number];
export type InstallationMediaKind = (typeof INSTALLATION_MEDIA_KINDS)[number];

export type InstallationMedia = {
  id: string;
  mediaUrl: string;
  mediaKind: InstallationMediaKind;
  sortOrder: number;
  createdAt: string;
};

export type InstallationOrder = {
  id: string;
  organizationId: string;
  publicId: number;
  contactName: string;
  contactPhone: string | null;
  contactPhoneLast10: string | null;
  contactDocument: string | null;
  contactEmail: string | null;
  crmClientId: number | null;
  conversationId: number | null;
  addressText: string;
  mapsUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  city: string | null;
  neighborhood: string | null;
  title: string;
  description: string | null;
  notes: string | null;
  priority: InstallationPriority;
  status: InstallationStatus;
  employeeId: string | null;
  employeeName: string | null;
  employeePhone: string | null;
  employeePhoneLast10: string | null;
  employeeDocument: string | null;
  employeeDocumentDigits: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  closedAt: string | null;
  resolutionNotes: string | null;
  resolutionObservation: string | null;
  resolutionSolution: string | null;
  createdBy: number | null;
  createdAt: string;
  updatedAt: string;
  hasFacade: boolean;
  media?: InstallationMedia[];
};

export type InstallationOrderListItem = Omit<InstallationOrder, "media">;

export const isOpenInstallationStatus = (
  status: string | null | undefined,
): status is (typeof INSTALLATION_OPEN_STATUSES)[number] =>
  status === "open" || status === "scheduled";

export type WorkQueue = "all" | "tickets" | "installations";
export type WorkTemporal = "today" | "tomorrow" | null;
export type WorkScope = "pending" | "done";
export type WorkSource = "ticket" | "installation";

export type FieldWorkItem = {
  source: WorkSource;
  sourceId: string;
  publicId: number;
  clientName: string | null;
  title: string;
  cause: string | null;
  kindLabel: string;
  addressText: string | null;
  mapsUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  windowStart: string | null;
  windowEnd: string | null;
  closedAt: string | null;
  status: FieldTicketStatus;
  priority: FieldTicketPriority;
  description: string | null;
  phone: string | null;
  employeeId: string | null;
  facadeMediaUrls: string[];
};
