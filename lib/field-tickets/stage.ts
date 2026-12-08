import type { FieldTicket, FieldTicketStatus } from "./types";

/** Progressive stages for the customer home / tracking UI. */
export const FIELD_TICKET_STAGES = [
  "reported",
  "assigned",
  "scheduled",
  "visit",
  "done",
] as const;

export type FieldTicketStage = (typeof FIELD_TICKET_STAGES)[number];

export const FIELD_TICKET_STAGE_LABELS: Record<FieldTicketStage, string> = {
  reported: "Reportado",
  assigned: "Asignado",
  scheduled: "Agendado",
  visit: "Visita",
  done: "Cierre",
};

const formatWindowPart = (iso: string | null | undefined) => {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat("es-VE", {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString();
  }
};

export const formatTicketWindowLabel = (
  windowStart: string | null | undefined,
  windowEnd: string | null | undefined,
): string | null => {
  const start = formatWindowPart(windowStart);
  if (!start) return null;
  const endDate = windowEnd ? new Date(windowEnd) : null;
  if (!endDate || Number.isNaN(endDate.getTime())) return start;
  try {
    const endTime = new Intl.DateTimeFormat("es-VE", {
      hour: "numeric",
      minute: "2-digit",
    }).format(endDate);
    return `${start} – ${endTime}`;
  } catch {
    return start;
  }
};

export const resolveFieldTicketStage = (
  ticket: Pick<
    FieldTicket,
    "status" | "employeeId" | "windowStart" | "windowEnd" | "closedAt"
  >,
): FieldTicketStage => {
  const status = ticket.status as FieldTicketStatus;
  if (status === "done" || status === "cancelled" || ticket.closedAt) {
    return "done";
  }
  if (status === "scheduled" || (ticket.windowStart && ticket.windowEnd)) {
    return "scheduled";
  }
  if (ticket.employeeId) return "assigned";
  return "reported";
};

export const resolveFieldTicketStageIndex = (stage: FieldTicketStage) =>
  FIELD_TICKET_STAGES.indexOf(stage);
