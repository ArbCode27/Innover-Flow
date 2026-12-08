import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  enqueueAppPush,
  notifyAppFieldTicketPush,
  notifyTechnicianTicketAssignedPush,
} from "@/lib/app-push";
import {
  assertVisitWindowRange,
  buildMapsUrl,
  digitsOnly,
  last10Digits,
  parseMapsUrlCoords,
  phonesMatchLast10,
  ticketBelongsToClient,
  fieldTicketKindLabel,
  fieldTicketPriorityLabel,
  fieldTicketStatusLabel,
  mapFieldTicketRow,
  toClientAppHomeTicket,
  type FieldTicket,
  type FieldTicketStatus,
  type Technician,
} from "@/lib/field-tickets";
import { createHash } from "node:crypto";
import { closeLegacyWisproTicket } from "./wispro-legacy-close";
import { resolveTicketCategory } from "./ticket-categories";
import {
  mapTicketCategoryRow,
  type TicketCategory,
} from "@/lib/ticket-categories";

const LIST_COLUMNS =
  "id, organization_id, issue_id, public_id, conversation_id, crm_client_id, employee_id, employee_name, employee_phone, employee_document, status, priority, kind, category_id, title, cause, description, client_name, client_phone, maps_url, latitude, longitude, address_text, facade_message_id, window_start, window_end, last_technician_report_at, last_technician_report_key, closed_at, resolution_observation, wispro_issue_id, wispro_order_id, created_at, updated_at";

const DETAIL_COLUMNS = `${LIST_COLUMNS}, facade_media_url`;

export class FieldTicketError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "FieldTicketError";
  }
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((value) => (value ? value : null));

const optionalNumber = z
  .union([z.number(), z.string()])
  .optional()
  .nullable()
  .transform((value, ctx) => {
    if (value === undefined || value === null || value === "") return null;
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Número inválido" });
      return z.NEVER;
    }
    return parsed;
  });

export const createFieldTicketSchema = z.object({
  title: z.string().trim().min(1, "El título es obligatorio").max(80),
  description: optionalText(8000),
  cause: optionalText(240),
  categoryId: z.string().uuid().optional().nullable(),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
  kind: z.enum(["technical", "installation", "resignation", "feasibility"]).optional(),
  employeeId: z.string().trim().min(1).optional().nullable(),
  mapsUrl: optionalText(2000),
  latitude: optionalNumber,
  longitude: optionalNumber,
  addressText: optionalText(500),
  facadeMediaUrl: optionalText(2000),
  facadeMessageId: optionalText(200),
  windowStart: optionalText(80),
  windowEnd: optionalText(80),
  startAt: optionalText(80),
  endAt: optionalText(80),
  conversationId: z.number().int().positive().optional().nullable(),
  crmClientId: z.number().int().positive().optional().nullable(),
  clientName: optionalText(160),
  clientPhone: optionalText(30),
});

export const updateFieldTicketSchema = z.object({
  action: z.literal("update"),
  title: z.string().trim().min(1).max(80).optional(),
  cause: optionalText(240),
  categoryId: z.string().uuid().optional().nullable(),
  description: optionalText(8000),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  kind: z.enum(["technical", "installation", "resignation", "feasibility"]).optional(),
  employeeId: z.string().trim().min(1).optional().nullable(),
  addressText: optionalText(500),
  mapsUrl: optionalText(2000),
  latitude: optionalNumber,
  longitude: optionalNumber,
  windowStart: optionalText(80),
  windowEnd: optionalText(80),
  status: z.enum(["open", "scheduled", "done", "cancelled"]).optional(),
  facadeMediaUrl: optionalText(2000),
  facadeMessageId: optionalText(200),
  crmClientId: z.number().int().positive().optional().nullable(),
  clientName: optionalText(160),
  clientPhone: optionalText(30),
});

export const reassignFieldTicketSchema = z.object({
  action: z.literal("reassign"),
  employeeId: z.string().trim().min(1).nullable(),
});

export const finalizeFieldTicketSchema = z.object({
  action: z.literal("finalize"),
  observation: z.string().trim().min(3, "La observación debe tener al menos 3 caracteres").max(4000),
  source: z.enum(["crm", "technician"]).optional().default("crm"),
  technicianEmployeeId: z.string().trim().min(1).optional().nullable(),
});

export const fieldTicketPatchSchema = z.discriminatedUnion("action", [
  updateFieldTicketSchema,
  reassignFieldTicketSchema,
  finalizeFieldTicketSchema,
]);

export const bulkFieldTicketsSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("reassign"),
    ids: z.array(z.string().uuid()).min(1),
    employeeId: z.string().trim().min(1).nullable(),
  }),
  z.object({
    action: z.literal("delete"),
    ids: z.array(z.string().uuid()).min(1),
  }),
]);

type FieldTicketRow = Record<string, unknown>;

export const mapFieldTicket = (row: FieldTicketRow): FieldTicket =>
  mapFieldTicketRow(row);

export const mapTechnician = (row: FieldTicketRow): Technician => ({
  id: String(row.id),
  organizationId: String(row.organization_id || ""),
  name: String(row.name || ""),
  phone: row.phone ? String(row.phone) : null,
  document: row.document ? String(row.document) : null,
  isSupervisor: Boolean(row.is_supervisor),
  appEnabled: row.app_enabled !== false,
  sourceEmployeeId: row.source_employee_id ? String(row.source_employee_id) : null,
});

const withCategoryName = (
  ticket: FieldTicket,
  category: TicketCategory | null | undefined,
): FieldTicket => ({
  ...ticket,
  categoryId: category?.id ?? ticket.categoryId,
  categoryName: category?.name ?? ticket.categoryName,
});

const attachCategories = async (
  supabase: SupabaseClient,
  organizationId: string | string[],
  tickets: FieldTicket[],
): Promise<FieldTicket[]> => {
  const ids = [
    ...new Set(
      tickets
        .map((ticket) => ticket.categoryId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  if (!ids.length) return tickets;

  const categoryQuery = supabase
    .from("ticket_categories")
    .select("id, organization_id, name, slug, kind, sort_order, is_active")
    .in("id", ids);
  const { data, error } = await (Array.isArray(organizationId)
    ? categoryQuery.in("organization_id", organizationId)
    : categoryQuery.eq("organization_id", organizationId));
  if (error) throw error;

  const byId = new Map(
    (data || []).map((row) => {
      const category = mapTicketCategoryRow(row);
      return [category.id, category] as const;
    }),
  );

  return tickets.map((ticket) =>
    withCategoryName(
      ticket,
      ticket.categoryId ? byId.get(ticket.categoryId) : null,
    ),
  );
};

const resolveWindow = (start?: string | null, end?: string | null) => {
  const windowStart = start || null;
  const windowEnd = end || null;
  const range = assertVisitWindowRange(windowStart, windowEnd);
  if (!range.ok) {
    throw new FieldTicketError(
      "invalid_window",
      "La fecha de fin debe ser posterior o igual al inicio",
    );
  }
  return { windowStart, windowEnd };
};

const resolveGeo = (input: {
  mapsUrl?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}) => {
  const parsed = parseMapsUrlCoords(input.mapsUrl);
  const latitude = input.latitude ?? parsed?.latitude ?? null;
  const longitude = input.longitude ?? parsed?.longitude ?? null;
  const mapsUrl = buildMapsUrl({
    mapsUrl: input.mapsUrl,
    latitude,
    longitude,
  });
  return { mapsUrl, latitude, longitude };
};

export const listTechnicians = async (
  supabase: SupabaseClient,
  organizationId: string | string[],
) => {
  const technicianQuery = supabase.from("technicians").select("*");
  const { data, error } = await (Array.isArray(organizationId)
    ? technicianQuery.in("organization_id", organizationId)
    : technicianQuery.eq("organization_id", organizationId)
  ).order("name");
  if (error) throw error;
  return (data || []).map(mapTechnician);
};

export const upsertTechnician = async (
  supabase: SupabaseClient,
  organizationId: string,
  input: {
    id?: string | null;
    name: string;
    phone?: string | null;
    document?: string | null;
    isSupervisor?: boolean;
    appEnabled?: boolean;
    sourceEmployeeId?: string | null;
  },
) => {
  const payload: Record<string, unknown> = {
    organization_id: organizationId,
    name: input.name.trim(),
    phone: input.phone || null,
    document: input.document || null,
    is_supervisor: Boolean(input.isSupervisor),
    source_employee_id: input.sourceEmployeeId || null,
    updated_at: new Date().toISOString(),
  };
  if (typeof input.appEnabled === "boolean") {
    payload.app_enabled = input.appEnabled;
  }

  if (input.id) {
    const { data: byId } = await supabase
      .from("technicians")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("id", input.id)
      .maybeSingle();
    if (byId) {
      const { data, error } = await supabase
        .from("technicians")
        .update(payload)
        .eq("id", byId.id)
        .select("*")
        .single();
      if (error) throw error;
      return mapTechnician(data);
    }
  }

  if (payload.source_employee_id) {
    const { data: bySource } = await supabase
      .from("technicians")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("source_employee_id", payload.source_employee_id)
      .maybeSingle();
    if (bySource) {
      const { data, error } = await supabase
        .from("technicians")
        .update(payload)
        .eq("id", bySource.id)
        .select("*")
        .single();
      if (error) throw error;
      return mapTechnician(data);
    }
  }

  const { data, error } = await supabase
    .from("technicians")
    .insert(payload)
    .select("*")
    .single();
  if (error) throw error;
  return mapTechnician(data);
};

export const resolveTechnicianAssignment = async (
  supabase: SupabaseClient,
  organizationId: string,
  employeeId: string | null | undefined,
) => {
  if (!employeeId) {
    return {
      employee_id: null,
      employee_name: null,
      employee_phone: null,
      employee_document: null,
    };
  }

  const { data } = await supabase
    .from("technicians")
    .select("*")
    .eq("organization_id", organizationId)
    .or(`id.eq.${employeeId},source_employee_id.eq.${employeeId}`)
    .maybeSingle();

  if (!data) {
    throw new FieldTicketError("technician_not_found", "Técnico no encontrado", 404);
  }

  const technician = mapTechnician(data);
  return {
    employee_id: technician.id,
    employee_name: technician.name,
    employee_phone: technician.phone,
    employee_document: technician.document,
  };
};

export const toClientAppTicket = (ticket: FieldTicket) => {
  const home = toClientAppHomeTicket(ticket);
  return {
    id: ticket.id,
    public_id: ticket.publicId,
    status: ticket.status,
    status_label: home.status_label,
    priority: ticket.priority,
    priority_label: fieldTicketPriorityLabel(ticket.priority),
    kind: ticket.kind,
    kind_label: fieldTicketKindLabel(ticket.kind),
    title: ticket.title,
    cause: ticket.cause,
    description: ticket.description,
    technician: ticket.employeeName
      ? {
          name: ticket.employeeName,
          phone: ticket.employeePhone,
        }
      : null,
    maps_url: ticket.mapsUrl,
    latitude: ticket.latitude,
    longitude: ticket.longitude,
    address: ticket.addressText,
    window_start: ticket.windowStart,
    window_end: ticket.windowEnd,
    window_label: home.window_label,
    closed_at: ticket.closedAt,
    resolution: ticket.resolutionObservation,
    created_at: ticket.createdAt,
    updated_at: ticket.updatedAt,
    stage: home.stage,
    stage_label: home.stage_label,
    stage_index: home.stage_index,
    stage_total: home.stage_total,
    stages: home.stages,
    technician_name: home.technician_name,
    cta_label: home.cta_label,
  };
};

export { toClientAppHomeTicket };

export const listFieldTicketsForClient = async (
  supabase: SupabaseClient,
  organizationId: string,
  input: {
    clientId: number;
    phone?: string | null;
    /** Skip expensive phone fallback when a fast path is enough. */
    includePhoneFallback?: boolean;
  },
) => {
  // Hot path: tickets linked directly to the CRM client.
  const { data: byClient, error: byClientError } = await supabase
    .from("field_tickets")
    .select(LIST_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("crm_client_id", input.clientId)
    .order("created_at", { ascending: false });
  if (byClientError) throw byClientError;

  const byId = new Map(
    (byClient || []).map((row) => [String(row.id), mapFieldTicket(row)]),
  );

  const { data: conversations, error: conversationError } = await supabase
    .from("conversations")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("client_id", input.clientId);
  if (conversationError) throw conversationError;

  const conversationIds = (conversations || [])
    .map((row) => Number(row.id))
    .filter((id) => Number.isFinite(id) && id > 0);

  if (conversationIds.length) {
    const { data: byConversation, error } = await supabase
      .from("field_tickets")
      .select(LIST_COLUMNS)
      .eq("organization_id", organizationId)
      .in("conversation_id", conversationIds)
      .order("created_at", { ascending: false });
    if (error) throw error;
    for (const row of byConversation || []) {
      const ticket = mapFieldTicket(row);
      if (!byId.has(ticket.id)) byId.set(ticket.id, ticket);
    }
  }

  const allowPhoneFallback = input.includePhoneFallback !== false;
  const phoneDigits = last10Digits(input.phone);
  // Phone ILIKE is expensive; only use it when we still have no tickets.
  if (allowPhoneFallback && byId.size === 0 && phoneDigits.length >= 7) {
    const { data: byPhone, error: phoneError } = await supabase
      .from("field_tickets")
      .select(LIST_COLUMNS)
      .eq("organization_id", organizationId)
      .ilike("client_phone", `%${phoneDigits}%`)
      .order("created_at", { ascending: false })
      .limit(20);
    if (phoneError) throw phoneError;
    for (const row of byPhone || []) {
      const ticket = mapFieldTicket(row);
      if (
        phonesMatchLast10(ticket.clientPhone, input.phone) &&
        !byId.has(ticket.id)
      ) {
        byId.set(ticket.id, ticket);
      }
    }
  }

  return [...byId.values()].sort(
    (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt),
  );
};

/** Newest open/scheduled ticket for the customer home card. */
export const getActiveFieldTicketForClient = async (
  supabase: SupabaseClient,
  organizationId: string,
  input: { clientId: number; phone?: string | null },
) => {
  const tickets = await listFieldTicketsForClient(supabase, organizationId, {
    ...input,
    includePhoneFallback: true,
  });
  return (
    tickets.find(
      (ticket) => ticket.status === "open" || ticket.status === "scheduled",
    ) || null
  );
};

export const getFieldTicketForClient = async (
  supabase: SupabaseClient,
  organizationId: string,
  ticketId: string,
  input: { clientId: number; phone?: string | null },
) => {
  const { data: conversations, error: conversationError } = await supabase
    .from("conversations")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("client_id", input.clientId);
  if (conversationError) throw conversationError;

  const conversationIds = (conversations || [])
    .map((row) => Number(row.id))
    .filter((id) => Number.isFinite(id) && id > 0);

  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      ticketId,
    );
  const publicId = Number(ticketId);

  let query = supabase
    .from("field_tickets")
    .select(DETAIL_COLUMNS)
    .eq("organization_id", organizationId);

  query = isUuid
    ? query.eq("id", ticketId)
    : Number.isInteger(publicId) && publicId > 0
      ? query.eq("public_id", publicId)
      : query.eq("id", ticketId);

  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new FieldTicketError("not_found", "Ticket no encontrado", 404);
  }

  const ticket = mapFieldTicket(data);
  const belongs = ticketBelongsToClient(ticket, {
    id: input.clientId,
    phone: input.phone,
    conversationIds,
  });
  if (!belongs) {
    throw new FieldTicketError("not_found", "Ticket no encontrado", 404);
  }
  return ticket;
};

export const listFieldTickets = async (
  supabase: SupabaseClient,
  organizationId: string | string[],
) => {
  const ticketQuery = supabase.from("field_tickets").select(LIST_COLUMNS);
  const { data, error } = await (Array.isArray(organizationId)
    ? ticketQuery.in("organization_id", organizationId)
    : ticketQuery.eq("organization_id", organizationId)
  ).order("created_at", { ascending: false });
  if (error) throw error;
  return attachCategories(
    supabase,
    organizationId,
    (data || []).map(mapFieldTicket),
  );
};

export const getFieldTicket = async (
  supabase: SupabaseClient,
  organizationId: string,
  id: string,
) => {
  const { data, error } = await supabase
    .from("field_tickets")
    .select(DETAIL_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new FieldTicketError("not_found", "Ticket no encontrado", 404);
  }
  const [ticket] = await attachCategories(supabase, organizationId, [
    mapFieldTicket(data),
  ]);
  return ticket;
};

const resolveCrmClient = async (
  supabase: SupabaseClient,
  organizationId: string,
  crmClientId: number | null | undefined,
  fallbackName: string | null | undefined,
  fallbackPhone: string | null | undefined,
) => {
  if (!crmClientId) {
    return {
      crm_client_id: null as number | null,
      client_name: fallbackName || null,
      client_phone: fallbackPhone || null,
    };
  }
  const { data, error } = await supabase
    .from("clients")
    .select("id, name, phone")
    .eq("organization_id", organizationId)
    .eq("id", crmClientId)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new FieldTicketError(
      "invalid_client",
      "El cliente seleccionado no existe en esta organización",
      400,
    );
  }
  return {
    crm_client_id: Number(data.id),
    client_name: fallbackName || (data.name ? String(data.name) : null),
    client_phone: fallbackPhone || (data.phone ? String(data.phone) : null),
  };
};

export const createFieldTicket = async (
  supabase: SupabaseClient,
  organizationId: string,
  input: z.infer<typeof createFieldTicketSchema>,
) => {
  const window = resolveWindow(
    input.windowStart || input.startAt,
    input.windowEnd || input.endAt,
  );
  const geo = resolveGeo(input);
  const assignment = await resolveTechnicianAssignment(
    supabase,
    organizationId,
    input.employeeId,
  );
  const category = await resolveTicketCategory(supabase, organizationId, {
    categoryId: input.categoryId,
    kind: input.kind,
  });
  const kind = category?.kind || input.kind;
  if (!kind) {
    throw new FieldTicketError(
      "invalid_category",
      "Selecciona una categoría del CRM",
      400,
    );
  }
  const clientLink = await resolveCrmClient(
    supabase,
    organizationId,
    input.crmClientId,
    input.clientName,
    input.clientPhone,
  );
  const hasWindow = Boolean(window.windowStart || window.windowEnd);
  const status: FieldTicketStatus =
    assignment.employee_id && hasWindow ? "scheduled" : "open";

  const { data, error } = await supabase
    .from("field_tickets")
    .insert({
      organization_id: organizationId,
      conversation_id: input.conversationId || null,
      crm_client_id: clientLink.crm_client_id,
      ...assignment,
      status,
      priority: input.priority,
      kind,
      category_id: category?.id || null,
      title: input.title,
      cause: input.cause,
      description: input.description,
      client_name: clientLink.client_name,
      client_phone: clientLink.client_phone,
      maps_url: geo.mapsUrl,
      latitude: geo.latitude,
      longitude: geo.longitude,
      address_text: input.addressText,
      facade_media_url: input.facadeMediaUrl,
      facade_message_id: input.facadeMessageId,
      window_start: window.windowStart,
      window_end: window.windowEnd,
    })
    .select(DETAIL_COLUMNS)
    .single();

  if (error) throw error;
  const created = mapFieldTicket(data);
  const wisproIssueId = created.wisproIssueId || created.issueId;
  const wisproOrderId = created.wisproOrderId || `ord-${created.id}`;
  const finishCreatedTicket = (ticket: FieldTicket) => {
    enqueueAppPush(() =>
      notifyAppFieldTicketPush(supabase, {
        organizationId,
        clientId: ticket.crmClientId,
        conversationId: ticket.conversationId,
        ticketId: ticket.id,
        publicId: ticket.publicId > 0 ? ticket.publicId : null,
        title: ticket.title?.trim() || null,
      }),
    );
    if (ticket.employeeId) {
      enqueueAppPush(() =>
        notifyTechnicianTicketAssignedPush(supabase, {
          organizationId,
          technicianId: ticket.employeeId!,
          ticketId: ticket.id,
          publicId: ticket.publicId > 0 ? ticket.publicId : null,
          title: ticket.title?.trim() || null,
          clientName: ticket.clientName,
          addressText: ticket.addressText,
          priority: ticket.priority,
        }),
      );
    }
    return ticket;
  };
  if (
    created.wisproIssueId !== wisproIssueId ||
    created.wisproOrderId !== wisproOrderId
  ) {
    const { data: patched, error: patchError } = await supabase
      .from("field_tickets")
      .update({
        wispro_issue_id: wisproIssueId,
        wispro_order_id: wisproOrderId,
      })
      .eq("id", created.id)
      .eq("organization_id", organizationId)
      .select(DETAIL_COLUMNS)
      .single();
    if (!patchError && patched) {
      return finishCreatedTicket(withCategoryName(mapFieldTicket(patched), category));
    }
  }
  return finishCreatedTicket(withCategoryName(created, category));
};

export const updateFieldTicket = async (
  supabase: SupabaseClient,
  organizationId: string,
  id: string,
  input: z.infer<typeof updateFieldTicketSchema>,
) => {
  const current = await getFieldTicket(supabase, organizationId, id);
  const patch: Record<string, unknown> = {};

  if (input.title !== undefined) patch.title = input.title;
  if (input.cause !== undefined) patch.cause = input.cause;
  if (input.description !== undefined) patch.description = input.description;
  if (input.priority !== undefined) patch.priority = input.priority;
  if (input.categoryId !== undefined || input.kind !== undefined) {
    const category = await resolveTicketCategory(supabase, organizationId, {
      categoryId: input.categoryId,
      kind: input.kind,
    });
    if (category) {
      patch.category_id = category.id;
      patch.kind = category.kind;
    } else if (input.kind !== undefined) {
      patch.kind = input.kind;
    }
  }
  if (input.addressText !== undefined) patch.address_text = input.addressText;
  if (
    input.crmClientId !== undefined ||
    input.clientName !== undefined ||
    input.clientPhone !== undefined
  ) {
    const clientLink = await resolveCrmClient(
      supabase,
      organizationId,
      input.crmClientId !== undefined ? input.crmClientId : current.crmClientId,
      input.clientName !== undefined ? input.clientName : current.clientName,
      input.clientPhone !== undefined ? input.clientPhone : current.clientPhone,
    );
    if (input.crmClientId !== undefined) {
      patch.crm_client_id = clientLink.crm_client_id;
    }
    if (input.clientName !== undefined || input.crmClientId !== undefined) {
      patch.client_name = clientLink.client_name;
    }
    if (input.clientPhone !== undefined || input.crmClientId !== undefined) {
      patch.client_phone = clientLink.client_phone;
    }
  }
  if (input.facadeMediaUrl !== undefined) patch.facade_media_url = input.facadeMediaUrl;
  if (input.facadeMessageId !== undefined) patch.facade_message_id = input.facadeMessageId;
  if (input.status !== undefined) patch.status = input.status;

  if (
    input.mapsUrl !== undefined ||
    input.latitude !== undefined ||
    input.longitude !== undefined
  ) {
    const geo = resolveGeo({
      mapsUrl: input.mapsUrl !== undefined ? input.mapsUrl : current.mapsUrl,
      latitude: input.latitude !== undefined ? input.latitude : current.latitude,
      longitude: input.longitude !== undefined ? input.longitude : current.longitude,
    });
    patch.maps_url = geo.mapsUrl;
    patch.latitude = geo.latitude;
    patch.longitude = geo.longitude;
  }

  if (input.windowStart !== undefined || input.windowEnd !== undefined) {
    const window = resolveWindow(
      input.windowStart !== undefined ? input.windowStart : current.windowStart,
      input.windowEnd !== undefined ? input.windowEnd : current.windowEnd,
    );
    patch.window_start = window.windowStart;
    patch.window_end = window.windowEnd;
  }

  if (input.employeeId !== undefined) {
    Object.assign(
      patch,
      await resolveTechnicianAssignment(supabase, organizationId, input.employeeId),
    );
  }

  if (input.status === undefined && (patch.window_start || patch.employee_id)) {
    const nextStatus = current.status;
    if (nextStatus === "open" && (patch.window_start || current.windowStart) && (patch.employee_id || current.employeeId)) {
      patch.status = "scheduled";
    }
  }

  const { data, error } = await supabase
    .from("field_tickets")
    .update(patch)
    .eq("id", id)
    .eq("organization_id", organizationId)
    .select(DETAIL_COLUMNS)
    .single();
  if (error) throw error;
  const [ticket] = await attachCategories(supabase, organizationId, [
    mapFieldTicket(data),
  ]);

  if (patch.employee_id && patch.employee_id !== current.employeeId) {
    enqueueAppPush(() =>
      notifyTechnicianTicketAssignedPush(supabase, {
        organizationId,
        technicianId: ticket.employeeId!,
        ticketId: ticket.id,
        publicId: ticket.publicId > 0 ? ticket.publicId : null,
        title: ticket.title?.trim() || null,
        clientName: ticket.clientName,
        addressText: ticket.addressText,
        priority: ticket.priority,
      }),
    );
  }

  return ticket;
};

export const reassignFieldTicket = async (
  supabase: SupabaseClient,
  organizationId: string,
  id: string,
  employeeId: string | null,
) => {
  const assignment = await resolveTechnicianAssignment(
    supabase,
    organizationId,
    employeeId,
  );
  const current = await getFieldTicket(supabase, organizationId, id);
  const patch: Record<string, unknown> = { ...assignment };
  if (
    current.status === "open" &&
    assignment.employee_id &&
    (current.windowStart || current.windowEnd)
  ) {
    patch.status = "scheduled";
  }

  const { data, error } = await supabase
    .from("field_tickets")
    .update(patch)
    .eq("id", id)
    .eq("organization_id", organizationId)
    .select(DETAIL_COLUMNS)
    .single();
  if (error) throw error;
  const updated = mapFieldTicket(data);
  if (updated.employeeId && updated.employeeId !== current.employeeId) {
    enqueueAppPush(() =>
      notifyTechnicianTicketAssignedPush(supabase, {
        organizationId,
        technicianId: updated.employeeId!,
        ticketId: updated.id,
        publicId: updated.publicId > 0 ? updated.publicId : null,
        title: updated.title?.trim() || null,
        clientName: updated.clientName,
        addressText: updated.addressText,
        priority: updated.priority,
      }),
    );
  }
  return updated;
};

const observationKey = (ticketId: string, observation: string) =>
  createHash("sha256").update(`${ticketId}:${observation.trim()}`).digest("hex");

export const finalizeFieldTicket = async (
  supabase: SupabaseClient,
  organizationId: string,
  id: string,
  input: {
    observation: string;
    source?: "crm" | "technician";
    technicianEmployeeId?: string | null;
  },
) => {
  const current = await getFieldTicket(supabase, organizationId, id);
  if (current.status === "done") {
    throw new FieldTicketError("already_closed", "Este ticket ya está cerrado", 409);
  }

  if (input.source === "technician") {
    if (
      !current.employeeId ||
      !input.technicianEmployeeId ||
      current.employeeId !== input.technicianEmployeeId
    ) {
      throw new FieldTicketError(
        "forbidden",
        "Este caso no está asignado a ti",
        403,
      );
    }
  }

  const observation = input.observation.trim();
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("field_tickets")
    .update({
      status: "done",
      closed_at: now,
      resolution_observation: observation,
      last_technician_report_at: now,
      last_technician_report_key: observationKey(id, observation),
    })
    .eq("id", id)
    .eq("organization_id", organizationId)
    .select(DETAIL_COLUMNS)
    .single();
  if (error) throw error;
  const closed = mapFieldTicket(data);
  try {
    await closeLegacyWisproTicket({
      organizationId,
      wisproIssueId: closed.wisproIssueId,
      wisproOrderId: closed.wisproOrderId,
    });
  } catch (legacyError) {
    console.warn("[FIELD_TICKETS] legacy_wispro_close_soft_failed", {
      ticketId: closed.id,
      error:
        legacyError instanceof Error
          ? legacyError.message
          : String(legacyError),
    });
  }
  return closed;
};

export const deleteFieldTicket = async (
  supabase: SupabaseClient,
  organizationId: string,
  id: string,
) => {
  const { error } = await supabase
    .from("field_tickets")
    .delete()
    .eq("id", id)
    .eq("organization_id", organizationId);
  if (error) throw error;
};

export const bulkReassignFieldTickets = async (
  supabase: SupabaseClient,
  organizationId: string,
  ids: string[],
  employeeId: string | null,
) => {
  const results = [];
  for (const id of ids) {
    results.push(await reassignFieldTicket(supabase, organizationId, id, employeeId));
  }
  return results;
};

export const bulkDeleteFieldTickets = async (
  supabase: SupabaseClient,
  organizationId: string,
  ids: string[],
) => {
  const { error } = await supabase
    .from("field_tickets")
    .delete()
    .in("id", ids)
    .eq("organization_id", organizationId);
  if (error) throw error;
};

export const listPendingTicketsForEmployee = async (
  supabase: SupabaseClient,
  organizationId: string,
  employeeId: string,
) => {
  const { data, error } = await supabase
    .from("field_tickets")
    .select(DETAIL_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("employee_id", employeeId)
    .in("status", ["open", "scheduled"])
    .order("window_start", { ascending: true, nullsFirst: false });
  if (error) throw error;
  return (data || []).map(mapFieldTicket);
};

export const listOpenTicketsForConversation = async (
  supabase: SupabaseClient,
  organizationId: string,
  input: { conversationId: number; crmClientId?: number | null },
) => {
  let query = supabase
    .from("field_tickets")
    .select(DETAIL_COLUMNS)
    .eq("organization_id", organizationId)
    .in("status", ["open", "scheduled"]);

  if (input.crmClientId) {
    query = query.or(
      `conversation_id.eq.${input.conversationId},crm_client_id.eq.${input.crmClientId}`,
    );
  } else {
    query = query.eq("conversation_id", input.conversationId);
  }

  const { data, error } = await query.order("created_at", { ascending: false });
  if (error) throw error;
  return (data || []).map(mapFieldTicket);
};

export const identifyTechnician = async (
  supabase: SupabaseClient,
  organizationId: string,
  input: { phone?: string | null; document?: string | null },
): Promise<Technician | null> => {
  const phoneTail = last10Digits(input.phone);
  const document = digitsOnly(input.document);

  const { data: technicians, error } = await supabase
    .from("technicians")
    .select("*")
    .eq("organization_id", organizationId);
  if (error) throw error;

  const mapped = (technicians || []).map(mapTechnician);
  if (phoneTail.length >= 7) {
    const byPhone = mapped.filter(
      (item) => last10Digits(item.phone) === phoneTail,
    );
    if (byPhone.length === 1) return byPhone[0];
  }
  if (document.length >= 5) {
    const byDoc = mapped.filter((item) => digitsOnly(item.document) === document);
    if (byDoc.length === 1) return byDoc[0];
  }

  if (phoneTail.length >= 7) {
    const { data: tickets } = await supabase
      .from("field_tickets")
      .select("employee_id, employee_name, employee_phone, employee_document")
      .eq("organization_id", organizationId)
      .not("employee_id", "is", null)
      .limit(200);
    const match = (tickets || []).find(
      (row) => last10Digits(String(row.employee_phone || "")) === phoneTail,
    );
    if (match?.employee_id) {
      return {
        id: String(match.employee_id),
        organizationId,
        name: String(match.employee_name || "Técnico"),
        phone: match.employee_phone ? String(match.employee_phone) : input.phone || null,
        document: match.employee_document ? String(match.employee_document) : null,
        isSupervisor: false,
        appEnabled: true,
        sourceEmployeeId: String(match.employee_id),
      };
    }
  }

  return null;
};

export const supervisorPhonesFromEnv = () =>
  String(process.env.FIELD_TICKET_SUPERVISOR_PHONES || "")
    .split(",")
    .map((item) => last10Digits(item))
    .filter((item) => item.length >= 7);

export const isTechnicianSupervisor = (technician: Technician) => {
  if (technician.isSupervisor) return true;
  return supervisorPhonesFromEnv().includes(last10Digits(technician.phone));
};
