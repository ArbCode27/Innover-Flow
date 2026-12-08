import type { FieldTicket } from "./types";
import {
  fieldTicketKindLabel,
  fieldTicketPriorityLabel,
  fieldTicketStatusLabel,
} from "./labels";
import {
  FIELD_TICKET_STAGE_LABELS,
  FIELD_TICKET_STAGES,
  formatTicketWindowLabel,
  resolveFieldTicketStage,
  resolveFieldTicketStageIndex,
} from "./stage";

export {
  FIELD_TICKET_STAGES,
  FIELD_TICKET_STAGE_LABELS,
  formatTicketWindowLabel,
  resolveFieldTicketStage,
  resolveFieldTicketStageIndex,
} from "./stage";
export type { FieldTicketStage } from "./stage";

/** Compact card payload for home / list surfaces. */
export const toClientAppHomeTicket = (ticket: FieldTicket) => {
  const stage = resolveFieldTicketStage(ticket);
  const stageIndex = resolveFieldTicketStageIndex(stage);
  const statusLabel =
    stage === "scheduled"
      ? FIELD_TICKET_STAGE_LABELS.scheduled
      : stage === "assigned"
        ? FIELD_TICKET_STAGE_LABELS.assigned
        : fieldTicketStatusLabel(ticket.status);

  return {
    id: ticket.id,
    public_id: ticket.publicId,
    title: ticket.title,
    status: ticket.status,
    status_label: statusLabel,
    priority: ticket.priority,
    priority_label: fieldTicketPriorityLabel(ticket.priority),
    kind: ticket.kind,
    kind_label: fieldTicketKindLabel(ticket.kind),
    stage,
    stage_label: FIELD_TICKET_STAGE_LABELS[stage],
    stage_index: stageIndex,
    stage_total: FIELD_TICKET_STAGES.length,
    stages: FIELD_TICKET_STAGES.map((key, index) => ({
      key,
      label: FIELD_TICKET_STAGE_LABELS[key],
      reached: index <= stageIndex,
      current: index === stageIndex,
    })),
    window_start: ticket.windowStart,
    window_end: ticket.windowEnd,
    window_label: formatTicketWindowLabel(ticket.windowStart, ticket.windowEnd),
    technician_name: ticket.employeeName || null,
    cta_label: "Ver seguimiento",
    created_at: ticket.createdAt,
    updated_at: ticket.updatedAt,
  };
};

export type ClientAppHomeTicket = ReturnType<typeof toClientAppHomeTicket>;
