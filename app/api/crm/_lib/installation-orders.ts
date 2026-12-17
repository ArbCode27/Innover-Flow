import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildMapsUrl,
  datetimeLocalToIso,
  digitsOnly,
  last10Digits,
  parseMapsUrlCoords,
} from "@/lib/field-tickets";
import {
  assertInstallationWindow,
  deriveInstallationStatus,
  installationToWorkItem,
  mapInstallationMediaRow,
  mapInstallationOrderRow,
  type InstallationMediaInput,
  type InstallationOrder,
  type InstallationStatus,
} from "@/lib/installation-orders";
import { FieldTicketError, resolveTechnicianAssignment } from "./field-tickets";

const LIST_COLUMNS =
  "id, organization_id, public_id, contact_name, contact_phone, contact_phone_last10, contact_document, contact_email, crm_client_id, conversation_id, address_text, maps_url, latitude, longitude, city, neighborhood, title, description, notes, priority, status, employee_id, employee_name, employee_phone, employee_phone_last10, employee_document, employee_document_digits, window_start, window_end, closed_at, resolution_notes, resolution_observation, resolution_solution, created_by, created_at, updated_at";

export class InstallationOrderError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "InstallationOrderError";
  }
}

const toTimestamp = (value: string | null | undefined) => {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return datetimeLocalToIso(value);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
};

const resolveWindow = (start?: string | null, end?: string | null) => {
  const windowStart = toTimestamp(start);
  const windowEnd = toTimestamp(end);
  try {
    assertInstallationWindow(windowStart, windowEnd);
  } catch {
    throw new InstallationOrderError(
      "invalid_window",
      "La fecha de fin debe ser posterior al inicio",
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
  const latitude = parsed?.latitude ?? input.latitude ?? null;
  const longitude = parsed?.longitude ?? input.longitude ?? null;
  return {
    mapsUrl: buildMapsUrl({ mapsUrl: input.mapsUrl, latitude, longitude }),
    latitude,
    longitude,
  };
};

const assignmentColumns = async (
  supabase: SupabaseClient,
  organizationId: string,
  employeeId: string | null | undefined,
) => {
  const assignment = await resolveTechnicianAssignment(
    supabase,
    organizationId,
    employeeId,
  ).catch((error: unknown) => {
    if (error instanceof FieldTicketError) {
      throw new InstallationOrderError(error.code, error.message, error.status);
    }
    throw error;
  });
  const phoneLast = last10Digits(assignment.employee_phone);
  const documentDigits = digitsOnly(assignment.employee_document);
  return {
    employee_id: assignment.employee_id,
    employee_name: assignment.employee_name,
    employee_phone: assignment.employee_phone,
    employee_phone_last10: phoneLast || null,
    employee_document: assignment.employee_document,
    employee_document_digits: documentDigits || null,
  };
};

const assertOptionalClient = async (
  supabase: SupabaseClient,
  organizationId: string,
  crmClientId: number | null | undefined,
) => {
  if (!crmClientId) return null;
  const { data, error } = await supabase
    .from("clients")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("id", crmClientId)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new InstallationOrderError(
      "invalid_client",
      "El cliente seleccionado no existe en esta organización",
    );
  }
  return Number(data.id);
};

const assertOptionalConversation = async (
  supabase: SupabaseClient,
  organizationId: string,
  conversationId: number | null | undefined,
) => {
  if (!conversationId) return null;
  const { data, error } = await supabase
    .from("conversations")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new InstallationOrderError(
      "invalid_conversation",
      "La conversación no existe en esta organización",
    );
  }
  return Number(data.id);
};

const attachFacadeFlags = async (
  supabase: SupabaseClient,
  orders: InstallationOrder[],
) => {
  if (!orders.length) return orders;
  const ids = orders.map((order) => order.id);
  const { data, error } = await supabase
    .from("crm_installation_order_media")
    .select("installation_order_id")
    .in("installation_order_id", ids)
    .eq("media_kind", "facade");
  if (error) throw error;
  const withFacade = new Set(
    (data || []).map((row) => String(row.installation_order_id)),
  );
  return orders.map((order) => ({
    ...order,
    hasFacade: withFacade.has(order.id),
    media: undefined,
  }));
};

const loadMedia = async (supabase: SupabaseClient, orderId: string) => {
  const { data, error } = await supabase
    .from("crm_installation_order_media")
    .select("id, media_url, media_kind, sort_order, created_at")
    .eq("installation_order_id", orderId)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  return (data || []).map((row) => mapInstallationMediaRow(row));
};

const replaceMedia = async (
  supabase: SupabaseClient,
  organizationId: string,
  orderId: string,
  media: InstallationMediaInput[],
) => {
  const items = media.map((item, index) => ({
    mediaUrl: item.mediaUrl,
    mediaKind: item.mediaKind,
    sortOrder: item.sortOrder ?? index,
  }));
  const { error } = await supabase.rpc("replace_installation_order_media", {
    p_order_id: orderId,
    p_organization_id: organizationId,
    p_items: items,
  });
  if (!error) return;
  const missingRpc =
    error.message.includes("replace_installation_order_media") ||
    error.code === "PGRST202";
  if (!missingRpc) throw error;

  const { error: deleteError } = await supabase
    .from("crm_installation_order_media")
    .delete()
    .eq("installation_order_id", orderId);
  if (deleteError) throw deleteError;
  if (!items.length) return;
  const { error: insertError } = await supabase.from("crm_installation_order_media").insert(
    items.map((item) => ({
      installation_order_id: orderId,
      media_url: item.mediaUrl,
      media_kind: item.mediaKind,
      sort_order: item.sortOrder,
    })),
  );
  if (insertError) throw insertError;
};

const reservePublicId = async (supabase: SupabaseClient) => {
  const { data, error } = await supabase.rpc("crm_installation_orders_next_public_id");
  const parsed = Number(data);
  if (error || !Number.isInteger(parsed) || parsed <= 0) return null;
  return parsed;
};

export const listInstallationOrders = async (
  supabase: SupabaseClient,
  organizationId: string | string[],
) => {
  const query = supabase.from("crm_installation_orders").select(LIST_COLUMNS);
  const scoped = Array.isArray(organizationId)
    ? query.in("organization_id", organizationId)
    : query.eq("organization_id", organizationId);
  const { data, error } = await scoped.order("created_at", { ascending: false });
  if (error) throw error;
  const orders = (data || []).map((row) => mapInstallationOrderRow(row));
  return attachFacadeFlags(supabase, orders);
};

export const getInstallationOrder = async (
  supabase: SupabaseClient,
  organizationId: string,
  id: string,
) => {
  const { data, error } = await supabase
    .from("crm_installation_orders")
    .select(LIST_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new InstallationOrderError("not_found", "Orden no encontrada", 404);
  }
  const media = await loadMedia(supabase, id);
  return mapInstallationOrderRow(data, {
    hasFacade: media.some((item) => item.mediaKind === "facade"),
    media,
  });
};

export const createInstallationOrder = async (
  supabase: SupabaseClient,
  organizationId: string,
  createdBy: number | null,
  input: {
    contactName: string;
    contactPhone?: string | null;
    contactDocument?: string | null;
    contactEmail?: string | null;
    addressText: string;
    mapsUrl?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    city?: string | null;
    neighborhood?: string | null;
    title?: string | null;
    description: string;
    notes?: string | null;
    priority: InstallationOrder["priority"];
    employeeId?: string | null;
    windowStart?: string | null;
    windowEnd?: string | null;
    crmClientId?: number | null;
    conversationId?: number | null;
    media?: InstallationMediaInput[];
  },
) => {
  const window = resolveWindow(input.windowStart, input.windowEnd);
  const geo = resolveGeo(input);
  const assignment = await assignmentColumns(supabase, organizationId, input.employeeId);
  const crmClientId = await assertOptionalClient(supabase, organizationId, input.crmClientId);
  const conversationId = await assertOptionalConversation(
    supabase,
    organizationId,
    input.conversationId,
  );
  const status = deriveInstallationStatus({
    employeeId: assignment.employee_id,
    windowStart: window.windowStart,
    windowEnd: window.windowEnd,
  });
  const publicId = await reservePublicId(supabase);
  const phoneLast = last10Digits(input.contactPhone);

  const { data, error } = await supabase
    .from("crm_installation_orders")
    .insert({
      organization_id: organizationId,
      ...(publicId ? { public_id: publicId } : {}),
      contact_name: input.contactName,
      contact_phone: input.contactPhone || null,
      contact_phone_last10: phoneLast || null,
      contact_document: input.contactDocument || null,
      contact_email: input.contactEmail || null,
      crm_client_id: crmClientId,
      conversation_id: conversationId,
      address_text: input.addressText,
      maps_url: geo.mapsUrl,
      latitude: geo.latitude,
      longitude: geo.longitude,
      city: input.city || null,
      neighborhood: input.neighborhood || null,
      title: input.title?.trim() || "Instalación nueva",
      description: input.description,
      notes: input.notes || null,
      priority: input.priority,
      status,
      ...assignment,
      window_start: window.windowStart,
      window_end: window.windowEnd,
      created_by: createdBy,
    })
    .select(LIST_COLUMNS)
    .single();
  if (error) throw error;

  const created = mapInstallationOrderRow(data);
  if (input.media) {
    await replaceMedia(supabase, organizationId, created.id, input.media);
  }
  return getInstallationOrder(supabase, organizationId, created.id);
};

export const updateInstallationOrder = async (
  supabase: SupabaseClient,
  organizationId: string,
  id: string,
  input: {
    contactName: string;
    contactPhone?: string | null;
    contactDocument?: string | null;
    contactEmail?: string | null;
    addressText: string;
    mapsUrl?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    city?: string | null;
    neighborhood?: string | null;
    title: string;
    description?: string | null;
    notes?: string | null;
    priority: InstallationOrder["priority"];
    status?: InstallationStatus;
    employeeId?: string | null;
    windowStart?: string | null;
    windowEnd?: string | null;
    crmClientId?: number | null;
    conversationId?: number | null;
    media?: InstallationMediaInput[];
  },
) => {
  const current = await getInstallationOrder(supabase, organizationId, id);
  const window = resolveWindow(input.windowStart, input.windowEnd);
  const geo = resolveGeo(input);
  const assignment = await assignmentColumns(
    supabase,
    organizationId,
    input.employeeId === undefined ? current.employeeId : input.employeeId,
  );
  const crmClientId = await assertOptionalClient(supabase, organizationId, input.crmClientId);
  const conversationId = await assertOptionalConversation(
    supabase,
    organizationId,
    input.conversationId,
  );
  const status = deriveInstallationStatus({
    explicitStatus: input.status,
    currentStatus: current.status,
    employeeId: assignment.employee_id,
    windowStart: window.windowStart,
    windowEnd: window.windowEnd,
  });
  const phoneLast = last10Digits(input.contactPhone);

  const { error } = await supabase
    .from("crm_installation_orders")
    .update({
      contact_name: input.contactName,
      contact_phone: input.contactPhone || null,
      contact_phone_last10: phoneLast || null,
      contact_document: input.contactDocument || null,
      contact_email: input.contactEmail || null,
      crm_client_id: crmClientId,
      conversation_id: conversationId,
      address_text: input.addressText,
      maps_url: geo.mapsUrl,
      latitude: geo.latitude,
      longitude: geo.longitude,
      city: input.city || null,
      neighborhood: input.neighborhood || null,
      title: input.title,
      description: input.description || null,
      notes: input.notes || null,
      priority: input.priority,
      status,
      ...assignment,
      window_start: window.windowStart,
      window_end: window.windowEnd,
    })
    .eq("id", id)
    .eq("organization_id", organizationId);
  if (error) throw error;
  if (input.media) {
    await replaceMedia(supabase, organizationId, id, input.media);
  }
  return getInstallationOrder(supabase, organizationId, id);
};

export const reassignInstallationOrder = async (
  supabase: SupabaseClient,
  organizationId: string,
  id: string,
  employeeId: string,
) => {
  const current = await getInstallationOrder(supabase, organizationId, id);
  if (current.status === "done" || current.status === "cancelled") {
    throw new InstallationOrderError(
      "already_closed",
      "Esta orden ya está cerrada",
      409,
    );
  }
  const assignment = await assignmentColumns(supabase, organizationId, employeeId);
  const status =
    current.windowStart && current.windowEnd ? "scheduled" : current.status;
  const { error } = await supabase
    .from("crm_installation_orders")
    .update({ ...assignment, status })
    .eq("id", id)
    .eq("organization_id", organizationId);
  if (error) throw error;
  return getInstallationOrder(supabase, organizationId, id);
};

export const finalizeInstallationOrder = async (
  supabase: SupabaseClient,
  organizationId: string,
  id: string,
  input: {
    resolutionObservation: string;
    resolutionSolution?: string | null;
    source?: "crm" | "technician";
    technicianEmployeeId?: string | null;
    technicianPhone?: string | null;
  },
) => {
  const current = await getInstallationOrder(supabase, organizationId, id);
  if (current.status === "done" || current.status === "cancelled") {
    throw new InstallationOrderError(
      "already_closed",
      "Esta orden ya está cerrada",
      409,
    );
  }
  const observation = input.resolutionObservation.trim();
  if (observation.length < 3) {
    throw new InstallationOrderError(
      "observation_required",
      "La observación debe tener al menos 3 caracteres",
    );
  }
  if (input.source === "technician") {
    const phoneTail = last10Digits(input.technicianPhone);
    const ownsById =
      Boolean(current.employeeId) &&
      current.employeeId === input.technicianEmployeeId;
    const ownsByPhone =
      phoneTail.length >= 7 && current.employeePhoneLast10 === phoneTail;
    if (!ownsById && !ownsByPhone) {
      throw new InstallationOrderError(
        "forbidden",
        "Esta orden no está asignada a ti",
        403,
      );
    }
  }

  const { error } = await supabase
    .from("crm_installation_orders")
    .update({
      status: "done",
      closed_at: new Date().toISOString(),
      resolution_observation: observation,
      resolution_solution: input.resolutionSolution || null,
    })
    .eq("id", id)
    .eq("organization_id", organizationId);
  if (error) throw error;
  return getInstallationOrder(supabase, organizationId, id);
};

export const deleteInstallationOrder = async (
  supabase: SupabaseClient,
  organizationId: string,
  id: string,
) => {
  const { data, error } = await supabase
    .from("crm_installation_orders")
    .delete()
    .eq("id", id)
    .eq("organization_id", organizationId)
    .select("id");
  if (error) throw error;
  if (!data?.length) {
    throw new InstallationOrderError("not_found", "Orden no encontrada", 404);
  }
};

export const bulkReassignInstallationOrders = async (
  supabase: SupabaseClient,
  organizationId: string,
  ids: string[],
  employeeId: string,
) => {
  const { data: existing, error: existingError } = await supabase
    .from("crm_installation_orders")
    .select("id, status")
    .in("id", ids)
    .eq("organization_id", organizationId);
  if (existingError) throw existingError;
  if ((existing || []).some((row) => row.status === "done" || row.status === "cancelled")) {
    throw new InstallationOrderError(
      "already_closed",
      "Esta orden ya está cerrada",
      409,
    );
  }
  const results = [];
  for (const id of ids) {
    results.push(
      await reassignInstallationOrder(supabase, organizationId, id, employeeId),
    );
  }
  return results;
};

export const bulkDeleteInstallationOrders = async (
  supabase: SupabaseClient,
  organizationId: string,
  ids: string[],
) => {
  const { error } = await supabase
    .from("crm_installation_orders")
    .delete()
    .in("id", ids)
    .eq("organization_id", organizationId);
  if (error) throw error;
};

export const listInstallationOrdersForEmployee = async (
  supabase: SupabaseClient,
  organizationId: string,
  input: {
    employeeId: string;
    phone?: string | null;
    scope?: "pending" | "done";
  },
) => {
  const phoneTail = last10Digits(input.phone);
  let query = supabase
    .from("crm_installation_orders")
    .select(LIST_COLUMNS)
    .eq("organization_id", organizationId);

  if (input.scope === "done") {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    query = query.eq("status", "done").gte("closed_at", since);
  } else {
    query = query.in("status", ["open", "scheduled"]);
  }

  if (phoneTail.length >= 7) {
    query = query.or(
      `employee_id.eq.${input.employeeId},employee_phone_last10.eq.${phoneTail}`,
    );
  } else {
    query = query.eq("employee_id", input.employeeId);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map((row) => installationToWorkItem(mapInstallationOrderRow(row)));
};

export const loadInstallationWorkItem = async (
  supabase: SupabaseClient,
  organizationId: string,
  id: string,
) => {
  const order = await getInstallationOrder(supabase, organizationId, id);
  return installationToWorkItem(order);
};
