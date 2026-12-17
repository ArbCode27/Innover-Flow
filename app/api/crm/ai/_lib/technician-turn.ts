import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ASK_CLOSE_OBSERVATION,
  buildMapsUrl,
  extractObservationAfterCloseCue,
  fieldTicketKindLabel,
  fieldTicketStatusLabel,
  formatFinalizeConfirmation,
  looksLikeCloseIntent,
  looksLikeDetailRequest,
  looksLikeListRequest,
  matchTicketByPublicIdOrClientName,
  observationLooksSufficient,
  parseTechnicianQueueIntent,
  shouldSkipDetailFastPath,
  type FieldTicket,
  type Technician,
  type TechnicianQueue,
  type TechnicianTemporal,
} from "@/lib/field-tickets";
import {
  filterWorkItems,
  formatWorkList,
  type FieldWorkItem,
} from "@/lib/installation-orders";
import {
  finalizeFieldTicket,
  FieldTicketError,
  identifyTechnician,
  isTechnicianSupervisor,
  listTechnicians,
  upsertTechnician,
} from "@/app/api/crm/_lib/field-tickets";
import { listWorkForEmployee } from "@/app/api/crm/_lib/field-work";
import {
  finalizeInstallationOrder,
  InstallationOrderError,
  loadInstallationWorkItem,
} from "@/app/api/crm/_lib/installation-orders";
import { DEFAULT_AI_MODEL, normalizeAiModelId } from "@/app/crm/_lib/ai-models";
import { generateAiWithRetry } from "./ai-retry";
import {
  FINALIZE_MY_TICKET_TOOL,
  GET_MY_TICKET_DETAIL_TOOL,
  GET_TECHNICIAN_ASSIGNED_TICKETS_TOOL,
  LIST_MY_PENDING_TICKETS_TOOL,
  TECHNICIAN_TOOL_NAMES,
  listMyPendingTicketsArgsSchema,
  finalizeMyTicketArgsSchema,
  getMyTicketDetailArgsSchema,
  getTechnicianAssignedTicketsArgsSchema,
} from "./ai-tools";
import type { AgentHistoryMessage } from "./context-builder";
import { transcribeAudioWithGroq } from "./ai-client";
import { persistOutboundMessage } from "@/app/api/crm/_lib/channel-messages";

const LOG_PREFIX = "[FIELD_TICKETS_APP]";

export type TechnicianTurnResult = {
  handled: boolean;
  ok: boolean;
  reason: string;
  messageId?: string | null;
};

const formatVisitWindow = (ticket: { windowStart: string | null; windowEnd: string | null }) => {
  if (!ticket.windowStart && !ticket.windowEnd) return "Sin ventana agendada";
  const fmt = (value: string | null) => {
    if (!value) return "";
    return new Intl.DateTimeFormat("es-VE", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  };
  if (ticket.windowStart && ticket.windowEnd) {
    return `${fmt(ticket.windowStart)} – ${fmt(ticket.windowEnd)}`;
  }
  return fmt(ticket.windowStart || ticket.windowEnd);
};

export const formatPendingTicketsList = (tickets: FieldTicket[]) => {
  if (!tickets.length) return "No tienes visitas pendientes.";
  const lines = tickets.map((ticket) => {
    const name = ticket.clientName?.trim() || "Cliente";
    const location = ticket.addressText?.trim() || "Sin dirección";
    return `#${ticket.publicId} ${name} — ${ticket.title} — ${location}`;
  });
  return `Pendientes:\n${lines.join("\n")}`;
};

export const formatTicketDetailText = (ticket: FieldTicket) => {
  const maps = buildMapsUrl({
    mapsUrl: ticket.mapsUrl,
    latitude: ticket.latitude,
    longitude: ticket.longitude,
  });
  const lines = [
    `#${ticket.publicId} — ${ticket.clientName || "Cliente"}`,
    `Categoría: ${fieldTicketKindLabel(ticket.kind, ticket.title)}`,
    `Estado: ${fieldTicketStatusLabel(ticket.status)}`,
    `Prioridad: ${ticket.priority}`,
    `Ventana: ${formatVisitWindow(ticket)}`,
    ticket.addressText ? `Dirección: ${ticket.addressText}` : null,
    maps ? `Mapa: ${maps}` : null,
    ticket.cause ? `Detalle: ${ticket.cause}` : null,
    ticket.description ? `Descripción: ${ticket.description}` : null,
    ticket.clientPhone ? `Teléfono: ${ticket.clientPhone}` : null,
  ].filter(Boolean);
  return lines.join("\n");
};

const formatInstallationDetailText = (item: FieldWorkItem) => {
  const maps = buildMapsUrl({
    mapsUrl: item.mapsUrl,
    latitude: item.latitude,
    longitude: item.longitude,
  });
  const lines = [
    `#${item.publicId} — ${item.clientName || "Contacto"}`,
    `Tipo: ${item.kindLabel}`,
    `Estado: ${fieldTicketStatusLabel(item.status)}`,
    `Ventana: ${formatVisitWindow(item)}`,
    item.addressText ? `Dirección: ${item.addressText}` : null,
    maps ? `Mapa: ${maps}` : null,
    item.description ? `Descripción: ${item.description}` : null,
    item.phone ? `Teléfono: ${item.phone}` : null,
  ].filter(Boolean);
  return lines.join("\n");
};

const renderQueueText = (input: {
  tickets: FieldTicket[];
  items: FieldWorkItem[];
  queue: TechnicianQueue;
  temporal: TechnicianTemporal;
  technicianName: string;
}) => {
  const ticketOnly = input.queue === "tickets" && !input.temporal;
  const onlyTickets =
    input.queue === "all" &&
    !input.temporal &&
    input.items.every((item) => item.source === "ticket");
  if (ticketOnly || onlyTickets) return formatPendingTicketsList(input.tickets);
  const filtered = filterWorkItems(input.items, {
    queue: input.queue,
    temporal: input.temporal,
  });
  return formatWorkList(filtered, {
    queue: input.queue,
    temporal: input.temporal,
    technicianName: input.technicianName,
    ticketFallback: "No tienes visitas pendientes.",
  });
};

const replyTechnician = async (
  supabase: SupabaseClient,
  input: {
    organizationId: string;
    conversationId: number;
    text: string;
    metadata?: Record<string, unknown>;
    facadeUrl?: string | null;
    facadeUrls?: string[] | null;
  },
): Promise<string | null> => {
  const saved = await persistOutboundMessage(supabase, {
    organizationId: input.organizationId,
    conversationId: input.conversationId,
    content: input.text,
    senderType: "bot",
    sentBy: "Bot IA",
    metadata: {
      engine: "field_tickets",
      ...(input.metadata || {}),
    },
  });

  const facadeUrls = (input.facadeUrls?.length
    ? input.facadeUrls
    : input.facadeUrl
      ? [input.facadeUrl]
      : []
  )
    .filter((url): url is string => Boolean(url))
    .slice(0, 4);
  for (const facadeUrl of facadeUrls) {
    await persistOutboundMessage(supabase, {
      organizationId: input.organizationId,
      conversationId: input.conversationId,
      content: "Foto de fachada",
      senderType: "bot",
      sentBy: "Bot IA",
      mediaUrl: facadeUrl,
      mediaType: "image",
      caption: "Foto de fachada",
      metadata: {
        engine: "field_tickets",
        ...(input.metadata || {}),
        kind: "facade",
      },
    });
  }

  return saved?.id != null ? String(saved.id) : null;
};

const inboundText = (message: AgentHistoryMessage | null) =>
  [message?.content, message?.caption]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .join(" ");

const lastBotMetadata = (messages: AgentHistoryMessage[]) => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.type === "out" && message.sender_type === "bot") {
      return (message.metadata || {}) as Record<string, unknown>;
    }
  }
  return {} as Record<string, unknown>;
};

const transcribeIfNeeded = async (message: AgentHistoryMessage | null) => {
  if (!message || String(message.media_type || "") !== "audio") return null;
  const existing =
    typeof message.metadata?.transcript === "string"
      ? message.metadata.transcript.trim()
      : "";
  if (existing) return existing;
  if (!message.media_url) return null;
  try {
    const response = await fetch(message.media_url);
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    return await transcribeAudioWithGroq({
      bytes,
      mimeType: message.mime_type || "audio/ogg",
    });
  } catch (error) {
    console.warn(`${LOG_PREFIX} transcribe_failed`, error);
    return null;
  }
};

const resolveWorkFromUtterance = (
  text: string,
  items: FieldWorkItem[],
  awaiting?: { sourceId?: string | null; source?: string | null },
) => {
  if (awaiting?.sourceId) {
    const awaitingItem = items.find(
      (item) =>
        item.sourceId === awaiting.sourceId &&
        (!awaiting.source || item.source === awaiting.source),
    );
    if (awaitingItem) return awaitingItem;
  }
  const matched = matchTicketByPublicIdOrClientName(text, items);
  if (matched) return matched;
  if (items.length === 1) return items[0];
  return null;
};

const closeMetadata = (item: FieldWorkItem | null) => ({
  awaiting_close_observation: true,
  awaiting_ticket_id: item?.sourceId || null,
  awaiting_source: item?.source || null,
  awaiting_source_id: item?.sourceId || null,
});

const formatOwnedTicketDetail = (item: FieldWorkItem, tickets: FieldTicket[]) => {
  const ticket = tickets.find((entry) => entry.id === item.sourceId);
  if (ticket) return formatTicketDetailText(ticket);
  const maps = buildMapsUrl({
    mapsUrl: item.mapsUrl,
    latitude: item.latitude,
    longitude: item.longitude,
  });
  return [
    `#${item.publicId} — ${item.clientName || "Cliente"}`,
    `Categoría: ${item.kindLabel}`,
    `Estado: ${fieldTicketStatusLabel(item.status)}`,
    `Prioridad: ${item.priority}`,
    `Ventana: ${formatVisitWindow(item)}`,
    item.addressText ? `Dirección: ${item.addressText}` : null,
    maps ? `Mapa: ${maps}` : null,
    item.cause ? `Detalle: ${item.cause}` : null,
    item.description ? `Descripción: ${item.description}` : null,
    item.phone ? `Teléfono: ${item.phone}` : null,
  ]
    .filter(Boolean)
    .join("\n");
};

const closeWorkItem = async (
  supabase: SupabaseClient,
  organizationId: string,
  item: FieldWorkItem,
  input: {
    observation: string;
    technicianEmployeeId: string;
    technicianPhone?: string | null;
  },
) => {
  if (item.source === "installation") {
    const closed = await finalizeInstallationOrder(supabase, organizationId, item.sourceId, {
      resolutionObservation: input.observation,
      source: "technician",
      technicianEmployeeId: input.technicianEmployeeId,
      technicianPhone: input.technicianPhone,
    });
    return { publicId: closed.publicId, clientName: closed.contactName };
  }
  const closed = await finalizeFieldTicket(supabase, organizationId, item.sourceId, {
    observation: input.observation,
    source: "technician",
    technicianEmployeeId: input.technicianEmployeeId,
  });
  return { publicId: closed.publicId, clientName: closed.clientName };
};

type TechnicianToolContext = {
  supabase: SupabaseClient;
  organizationId?: string | null;
  technicianId?: string | null;
  technicianName?: string | null;
  technicianPhone?: string | null;
  technicianIsSupervisor?: boolean;
};

export const handleTechnicianTool = async (
  ctx: TechnicianToolContext,
  toolName: string,
  rawArgs: unknown,
) => {
  const organizationId = ctx.organizationId;
  const technicianId = ctx.technicianId;
  if (!organizationId || !technicianId) {
    return {
      name: toolName,
      ok: false,
      response: { ok: false, error: "Técnico no identificado" },
    };
  }

  const queueArgs = listMyPendingTicketsArgsSchema.safeParse(rawArgs || {});
  const requestedScope =
    toolName === LIST_MY_PENDING_TICKETS_TOOL && queueArgs.success
      ? queueArgs.data.scope || "pending"
      : "pending";
  const loaded = await listWorkForEmployee(ctx.supabase, organizationId, {
    employeeId: technicianId,
    phone: ctx.technicianPhone,
    scope: requestedScope,
  });
  const pendingItems = filterWorkItems(loaded.items, { scope: requestedScope });

  if (toolName === LIST_MY_PENDING_TICKETS_TOOL) {
    const queue = queueArgs.success ? queueArgs.data.queue || "all" : "all";
    const temporal = queueArgs.success ? queueArgs.data.temporal || null : null;
    const filtered = filterWorkItems(loaded.items, { queue, temporal, scope: requestedScope });
    const text = renderQueueText({
      tickets: loaded.tickets,
      items: filtered,
      queue,
      temporal,
      technicianName: ctx.technicianName || "Técnico",
    });
    return {
      name: toolName,
      ok: true,
      stopAgent: true,
      response: { ok: true, delivered: true, text, count: filtered.length },
    };
  }

  if (toolName === GET_MY_TICKET_DETAIL_TOOL) {
    const parsed = getMyTicketDetailArgsSchema.safeParse(rawArgs || {});
    const query = [
      parsed.success && parsed.data.public_id ? `#${parsed.data.public_id}` : "",
      parsed.success ? parsed.data.client_name || "" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const item = resolveWorkFromUtterance(query, pendingItems);
    if (!item) {
      return {
        name: toolName,
        ok: false,
        response: {
          ok: false,
          error: pendingItems.length
            ? "Indica el número o el nombre del cliente."
            : "No tienes visitas pendientes.",
        },
      };
    }
    const detail =
      item.source === "installation"
        ? await loadInstallationWorkItem(ctx.supabase, organizationId, item.sourceId)
        : item;
    const facadeUrls = detail.facadeMediaUrls.slice(0, 4);
    return {
      name: toolName,
      ok: true,
      stopAgent: true,
      response: {
        ok: true,
        delivered: true,
        text:
          detail.source === "installation"
            ? formatInstallationDetailText(detail)
            : formatOwnedTicketDetail(detail, loaded.tickets),
        facade_media_url: facadeUrls[0] || null,
        facade_media_urls: facadeUrls,
        send_facade: facadeUrls.length > 0,
      },
    };
  }

  if (toolName === FINALIZE_MY_TICKET_TOOL) {
    const parsed = finalizeMyTicketArgsSchema.safeParse(rawArgs || {});
    if (!parsed.success) {
      return {
        name: toolName,
        ok: false,
        response: { ok: false, error: ASK_CLOSE_OBSERVATION },
      };
    }
    const query = [
      parsed.data.public_id ? `#${parsed.data.public_id}` : "",
      parsed.data.client_name || "",
    ]
      .filter(Boolean)
      .join(" ");
    const item = resolveWorkFromUtterance(query, pendingItems);
    if (!item) {
      return {
        name: toolName,
        ok: false,
        response: {
          ok: false,
          error: pendingItems.length
            ? "Indica cuál visita cerrar (número o nombre)."
            : "No tienes visitas pendientes para cerrar.",
        },
      };
    }
    try {
      const closed = await closeWorkItem(ctx.supabase, organizationId, item, {
        observation: parsed.data.observation,
        technicianEmployeeId: technicianId,
        technicianPhone: ctx.technicianPhone,
      });
      return {
        name: toolName,
        ok: true,
        stopAgent: true,
        response: {
          ok: true,
          delivered: true,
          text: formatFinalizeConfirmation(closed.publicId, closed.clientName),
        },
      };
    } catch (error) {
      if (error instanceof FieldTicketError || error instanceof InstallationOrderError) {
        const message =
          error.code === "already_closed"
            ? `El caso #${item.publicId} ya estaba cerrado.`
            : error.code === "forbidden"
              ? "Ese caso no está asignado a ti."
              : ASK_CLOSE_OBSERVATION;
        return {
          name: toolName,
          ok: false,
          response: { ok: false, code: error.code, error: message },
        };
      }
      throw error;
    }
  }

  if (toolName === GET_TECHNICIAN_ASSIGNED_TICKETS_TOOL) {
    if (!ctx.technicianIsSupervisor) {
      return {
        name: toolName,
        ok: false,
        response: { ok: false, error: "No autorizado." },
      };
    }
    const parsed = getTechnicianAssignedTicketsArgsSchema.safeParse(rawArgs || {});
    if (!parsed.success) {
      return {
        name: toolName,
        ok: false,
        response: { ok: false, error: "Dime el nombre del técnico." },
      };
    }
    const technicians = await listTechnicians(ctx.supabase, organizationId);
    const needle = parsed.data.technician_name.trim().toLowerCase();
    const matches = technicians.filter((item) =>
      item.name.toLowerCase().includes(needle),
    );
    if (matches.length !== 1) {
      return {
        name: toolName,
        ok: false,
        response: {
          ok: false,
          error:
            matches.length === 0
              ? "No encontré a ese técnico."
              : "Hay varios con ese nombre. Sé más específico.",
        },
      };
    }
    const assigned = await listWorkForEmployee(ctx.supabase, organizationId, {
      employeeId: matches[0].id,
      phone: matches[0].phone,
    });
    const text = renderQueueText({
      tickets: assigned.tickets,
      items: assigned.items,
      queue: "all",
      temporal: null,
      technicianName: matches[0].name,
    });
    return {
      name: toolName,
      ok: true,
      stopAgent: true,
      response: {
        ok: true,
        delivered: true,
        text: `${matches[0].name}:\n${text}`,
      },
    };
  }

  return {
    name: toolName,
    ok: false,
    response: { ok: false, error: "Tool no soportada" },
  };
};

const runTechnicianLlm = async (input: {
  supabase: SupabaseClient;
  organizationId: string;
  conversationId: number;
  technician: Technician;
  tickets: FieldTicket[];
  items: FieldWorkItem[];
  messages: AgentHistoryMessage[];
  latestText: string;
}) => {
  const queue = renderQueueText({
    tickets: input.tickets,
    items: input.items,
    queue: "all",
    temporal: null,
    technicianName: input.technician.name,
  });
  const supervisorNote = isTechnicianSupervisor(input.technician)
    ? "Eres supervisor: puedes consultar pendientes de otro técnico por el nombre que te den."
    : "No puedes ver ni cerrar casos de otros técnicos.";

  const allowedToolNames = isTechnicianSupervisor(input.technician)
    ? [...TECHNICIAN_TOOL_NAMES]
    : TECHNICIAN_TOOL_NAMES.filter(
        (name) => name !== GET_TECHNICIAN_ASSIGNED_TICKETS_TOOL,
      );

  const ctx: TechnicianToolContext = {
    supabase: input.supabase,
    organizationId: input.organizationId,
    technicianId: input.technician.id,
    technicianName: input.technician.name,
    technicianPhone: input.technician.phone,
    technicianIsSupervisor: isTechnicianSupervisor(input.technician),
  };

  const generated = await generateAiWithRetry({
    systemPrompt: [
      "Eres el asistente de visitas de campo del canal de la app.",
      "Habla en español, breve. Nunca nombres APIs, helpdesk ni sistemas internos.",
      supervisorNote,
      "La cola inyectada es la fuente de verdad. No reenvíes el listado salvo que lo pida.",
      "Para cerrar un caso necesitas UNA observación (mínimo 3 caracteres). Si no la da, pídela en una frase.",
      "Pendientes, ruta, tickets o instalaciones: usa list_my_pending_tickets.",
      "Si pide solo instalaciones u órdenes de instalación, queue=installations. Si además dice hoy o mañana, temporal=today o tomorrow.",
      "Si pide solo tickets o soporte, queue=tickets.",
      "Cerrar un ticket o una instalación exige la observación del trabajo. No cierres trabajos de otro técnico.",
      "El listado es un solo texto, sin fotos. La ficha sí puede incluir fotos de fachada.",
      "Cola pendiente:",
      queue,
    ].join("\n"),
    contents: [
      {
        role: "user",
        parts: [{ text: input.latestText || "Hola" }],
      },
    ],
    model:
      normalizeAiModelId(process.env.GROQ_TECHNICIAN_MODEL || "") ||
      DEFAULT_AI_MODEL,
    enableTools: true,
    allowedToolNames,
    timeoutsMs: [18000, 25000],
    backoffMs: 800,
    logContext: {
      conversationId: input.conversationId,
      technicianId: input.technician.id,
    },
  });

  if (generated.functionCalls.length) {
    const call = generated.functionCalls[0];
    const result = await handleTechnicianTool(ctx, call.name, call.args);
    return result.response;
  }

  return {
    ok: true,
    delivered: false,
    text: generated.text.trim(),
  };
};

export const tryHandleTechnicianTurn = async (input: {
  supabase: SupabaseClient;
  conversation: {
    id: number;
    organization_id: string;
    customer_phone: string | null;
  };
  messages: AgentHistoryMessage[];
  latestInbound: AgentHistoryMessage | null;
  recipientPhone: string | null;
}): Promise<TechnicianTurnResult> => {
  const phone = input.recipientPhone || input.conversation.customer_phone;
  const inbound = inboundText(input.latestInbound);
  const inboundIsAudio =
    String(input.latestInbound?.media_type || "") === "audio";
  const transcript = await transcribeIfNeeded(input.latestInbound);
  const documentGuess = inbound.replace(/\D/g, "");
  const technician = await identifyTechnician(
    input.supabase,
    input.conversation.organization_id,
    {
      phone,
      document: documentGuess.length >= 5 && documentGuess.length <= 12 ? documentGuess : null,
    },
  );

  if (!technician) {
    return { handled: false, ok: true, reason: "not_technician" };
  }

  if (phone && last10Missing(technician.phone, phone)) {
    await upsertTechnician(input.supabase, input.conversation.organization_id, {
      id: technician.id,
      name: technician.name,
      phone,
      document: technician.document,
      isSupervisor: technician.isSupervisor,
      sourceEmployeeId: technician.sourceEmployeeId,
    });
  }

  const loaded = await listWorkForEmployee(
    input.supabase,
    input.conversation.organization_id,
    { employeeId: technician.id, phone: technician.phone },
  );
  const pendingItems = filterWorkItems(loaded.items, { scope: "pending" });
  const metadata = lastBotMetadata(input.messages);
  const awaitingCloseObservation = Boolean(
    metadata.awaiting_close_observation,
  );
  const awaitingTicketId =
    typeof metadata.awaiting_ticket_id === "string"
      ? metadata.awaiting_ticket_id
      : null;
  const awaitingSource =
    metadata.awaiting_source === "installation" || metadata.awaiting_source === "ticket"
      ? metadata.awaiting_source
      : null;
  const awaitingSourceId =
    typeof metadata.awaiting_source_id === "string"
      ? metadata.awaiting_source_id
      : awaitingTicketId;
  const workingText = transcript || inbound;
  const skipDetail = shouldSkipDetailFastPath({
    awaitingCloseObservation,
    inboundIsAudio,
    text: workingText,
  });

  const send = (
    text: string,
    extra?: { facadeUrl?: string | null; facadeUrls?: string[] | null; meta?: Record<string, unknown> },
  ) =>
    replyTechnician(input.supabase, {
      organizationId: input.conversation.organization_id,
      conversationId: input.conversation.id,
      text,
      facadeUrl: extra?.facadeUrl,
      facadeUrls: extra?.facadeUrls,
      metadata: extra?.meta,
    });

  const awaiting = { sourceId: awaitingSourceId, source: awaitingSource };

  if (awaitingCloseObservation || (inboundIsAudio && looksLikeCloseIntent(workingText))) {
    const observation = observationLooksSufficient(workingText)
      ? workingText.trim()
      : "";
    if (!observation) {
      const wa = await send(ASK_CLOSE_OBSERVATION, {
        meta: closeMetadata(
          resolveWorkFromUtterance("", pendingItems, awaiting) ||
            (awaitingSourceId
              ? pendingItems.find((item) => item.sourceId === awaitingSourceId) || null
              : null),
        ),
      });
      return { handled: true, ok: true, reason: "ask_observation", messageId: wa };
    }
    const item = resolveWorkFromUtterance(workingText, pendingItems, awaiting);
    if (!item) {
      const wa = await send(
        pendingItems.length
          ? "¿Cuál visita cierro? Dime el número o el nombre del cliente."
          : "No tienes visitas pendientes para cerrar.",
        { meta: closeMetadata(null) },
      );
      return { handled: true, ok: true, reason: "ask_which_ticket", messageId: wa };
    }
    try {
      const closed = await closeWorkItem(
        input.supabase,
        input.conversation.organization_id,
        item,
        {
          observation,
          technicianEmployeeId: technician.id,
          technicianPhone: technician.phone,
        },
      );
      const wa = await send(formatFinalizeConfirmation(closed.publicId, closed.clientName));
      return { handled: true, ok: true, reason: "finalized", messageId: wa };
    } catch (error) {
      if (
        (error instanceof FieldTicketError || error instanceof InstallationOrderError) &&
        error.code === "already_closed"
      ) {
        const wa = await send(`El caso #${item.publicId} ya estaba cerrado.`);
        return { handled: true, ok: true, reason: "already_closed", messageId: wa };
      }
      throw error;
    }
  }

  if (looksLikeCloseIntent(workingText)) {
    const leftover = extractObservationAfterCloseCue(workingText);
    if (!observationLooksSufficient(leftover) && !transcript) {
      const matched = resolveWorkFromUtterance(workingText, pendingItems);
      const wa = await send(ASK_CLOSE_OBSERVATION, { meta: closeMetadata(matched) });
      return { handled: true, ok: true, reason: "ask_observation", messageId: wa };
    }
    if (observationLooksSufficient(leftover) || (transcript && observationLooksSufficient(transcript))) {
      const observation = observationLooksSufficient(leftover) ? leftover : String(transcript);
      const item = resolveWorkFromUtterance(workingText, pendingItems);
      if (!item) {
        const wa = await send(
          pendingItems.length
            ? "¿Cuál visita cierro? Dime el número o el nombre del cliente."
            : "No tienes visitas pendientes para cerrar.",
          { meta: closeMetadata(null) },
        );
        return { handled: true, ok: true, reason: "ask_which_ticket", messageId: wa };
      }
      const closed = await closeWorkItem(
        input.supabase,
        input.conversation.organization_id,
        item,
        {
          observation,
          technicianEmployeeId: technician.id,
          technicianPhone: technician.phone,
        },
      );
      const wa = await send(formatFinalizeConfirmation(closed.publicId, closed.clientName));
      return { handled: true, ok: true, reason: "finalized", messageId: wa };
    }
  }

  if (looksLikeDetailRequest(workingText) && !skipDetail) {
    const item = resolveWorkFromUtterance(workingText, pendingItems);
    if (!item) {
      const wa = await send(
        pendingItems.length
          ? `${renderQueueText({
              tickets: loaded.tickets,
              items: pendingItems,
              queue: "all",
              temporal: null,
              technicianName: technician.name,
            })}\n\nDime el número para ver la ficha.`
          : "No tienes visitas pendientes.",
      );
      return { handled: true, ok: true, reason: "detail_need_id", messageId: wa };
    }
    if (item.source === "installation") {
      const detail = await loadInstallationWorkItem(
        input.supabase,
        input.conversation.organization_id,
        item.sourceId,
      );
      const wa = await send(formatInstallationDetailText(detail), {
        facadeUrls: detail.facadeMediaUrls.slice(0, 4),
      });
      return { handled: true, ok: true, reason: "detail", messageId: wa };
    }
    const wa = await send(formatOwnedTicketDetail(item, loaded.tickets), {
      facadeUrl: item.facadeMediaUrls[0] || null,
    });
    return { handled: true, ok: true, reason: "detail", messageId: wa };
  }

  if (looksLikeListRequest(workingText)) {
    const intent = parseTechnicianQueueIntent(workingText);
    const filtered = filterWorkItems(loaded.items, intent);
    const wa = await send(
      renderQueueText({
        tickets: loaded.tickets,
        items: intent.queue === "tickets" && !intent.temporal ? loaded.items : filtered,
        queue: intent.queue,
        temporal: intent.temporal,
        technicianName: technician.name,
      }),
    );
    return { handled: true, ok: true, reason: "list", messageId: wa };
  }

  try {
    const llm = await runTechnicianLlm({
      supabase: input.supabase,
      organizationId: input.conversation.organization_id,
      conversationId: input.conversation.id,
      technician,
      tickets: loaded.tickets,
      items: pendingItems,
      messages: input.messages,
      latestText: workingText,
    });
    const text = String(llm.text || "").trim();
    if (!text) {
      const wa = await send(
        renderQueueText({
          tickets: loaded.tickets,
          items: pendingItems,
          queue: "all",
          temporal: null,
          technicianName: technician.name,
        }),
      );
      return { handled: true, ok: true, reason: "queue_fallback", messageId: wa };
    }
    const facadeUrls = Array.isArray(llm.facade_media_urls)
      ? llm.facade_media_urls.filter((url): url is string => typeof url === "string")
      : llm.send_facade && typeof llm.facade_media_url === "string"
        ? [llm.facade_media_url]
        : [];
    const wa = await send(text, { facadeUrls });
    return { handled: true, ok: true, reason: "llm", messageId: wa };
  } catch (error) {
    console.warn(`${LOG_PREFIX} llm_failed`, error);
    const wa = await send(
      renderQueueText({
        tickets: loaded.tickets,
        items: pendingItems,
        queue: "all",
        temporal: null,
        technicianName: technician.name,
      }),
    );
    return { handled: true, ok: true, reason: "queue_injected", messageId: wa };
  }
};

const last10Missing = (stored: string | null, incoming: string) => {
  const a = String(stored || "").replace(/\D/g, "").slice(-10);
  const b = incoming.replace(/\D/g, "").slice(-10);
  return b.length >= 7 && a !== b;
};
