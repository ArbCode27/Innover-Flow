import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { DEFAULT_AI_MODEL } from "@/app/crm/_lib/ai-models";
import { DEFAULT_BOT_ENGINE, normalizeBotEngine } from "@/app/crm/_lib/bot-engine";
import {
  findClientByWisproId,
  insertClientRow,
  isUniqueViolation,
  normalizeClientPhone,
} from "@/app/crm/_lib/client-identity";
import { createTicketId, getInitials } from "@/app/crm/_lib/formatters";
import { parseCrmAccentId } from "@/app/crm/_lib/crm-accents";
import {
  DEFAULT_AFTER_HOURS_PAYMENTS,
  DEFAULT_OFFICE_HOURS,
  parseAfterHoursPaymentsConfig,
  parseOfficeHoursConfig,
} from "@/app/crm/_lib/office-hours";
import { parseAiRecoveryMessages } from "@/app/crm/_lib/ai-recovery-messages";
import { mapWisproToClientFields } from "@/app/crm/_lib/wispro-client-fields";
import {
  canManageOrganization,
  CrmAuthError,
  getCrmAuthContext,
} from "../_lib/crm-auth-context";
import {
  OrganizationScopeError,
  resolveOrganizationScope,
} from "../_lib/organization-scope";
import { getSupabaseAdmin } from "../_lib/supabase-admin";
import {
  fetchInvoicingForWisproClientId,
  getWisproClientById,
  withOrganizationWispro,
  WisproApiError,
} from "../_lib/wispro-api";
import { selectAllPages, selectClientOnus } from "../_lib/paged-select";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("updateAgentStatus"),
    id: z.number().int().positive(),
    status: z.enum(["online", "busy", "offline", "inactive"]),
  }),
  z.object({
    action: z.literal("clearUnread"),
    conversationId: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("addNote"),
    conversationId: z.number().int().positive(),
    content: z.string().trim().min(1).max(4096),
  }),
  z.object({
    action: z.literal("updateConversation"),
    conversationId: z.number().int().positive(),
    payload: z
      .object({
        human_mode: z.boolean().optional(),
        status: z.enum(["abierto", "proceso", "resuelto"]).optional(),
        label_ids: z.array(z.number().int().positive()).optional(),
        agent_id: z.number().int().positive().nullable().optional(),
        agent_control: z.string().max(120).nullable().optional(),
      })
      .strict(),
  }),
  z.object({
    action: z.literal("takeControl"),
    conversationId: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("createClient"),
    wispro_id: z.string().trim().min(1).max(80),
    app_enabled: z.boolean().optional(),
    phone: z.string().trim().max(30).optional().nullable(),
    onu: z
      .object({
        unique_external_id: z.string().trim().min(1),
        sn: z.string().trim().min(1),
        board: z.coerce.number().int().nullable().optional(),
        port: z.coerce.number().int().nullable().optional(),
        rx_signal: z.coerce.number().nullable().optional(),
        status: z.string().nullable().optional(),
      })
      .optional()
      .nullable(),
  }),
  z.object({
    action: z.literal("updateClient"),
    id: z.number().int().positive(),
    name: z.string().trim().min(2).max(160),
    phone: z.string().trim().min(8).max(30),
    cedula: z.string().trim().max(30).optional().nullable(),
    plan: z.string().trim().max(120).optional().nullable(),
    zone: z.string().trim().max(120).optional().nullable(),
    account: z.enum(["Al día", "Con deuda", "Suspendido", "Prospecto"]),
    app_enabled: z.boolean(),
  }),
  z.object({
    action: z.literal("deleteClient"),
    id: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("associateClientOnu"),
    clientId: z.number().int().positive(),
    onu: z.object({
      unique_external_id: z.string().trim().min(1),
      sn: z.string().trim().min(1),
      board: z.coerce.number().int().nullable().optional(),
      port: z.coerce.number().int().nullable().optional(),
      rx_signal: z.coerce.number().nullable().optional(),
      status: z.string().nullable().optional(),
    }),
  }),
  z.object({
    action: z.literal("createTicket"),
    clientId: z.number().int().positive(),
    type: z.string().trim().min(1).max(120),
    agent: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000),
  }),
  z.object({
    action: z.literal("createLabel"),
    name: z.string().trim().min(1).max(80),
    color: z.string().trim().min(1).max(40),
    bg: z.string().trim().min(1).max(80),
  }),
  z.object({
    action: z.literal("deleteLabel"),
    id: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("createQuickReply"),
    title: z.string().trim().min(1).max(120),
    shortcut: z.string().trim().max(80).nullable(),
    content: z.string().trim().min(1).max(4096),
    category: z.string().trim().max(80).nullable(),
  }),
  z.object({
    action: z.literal("updateQuickReply"),
    id: z.number().int().positive(),
    title: z.string().trim().min(1).max(120),
    shortcut: z.string().trim().max(80).nullable(),
    content: z.string().trim().min(1).max(4096),
    category: z.string().trim().max(80).nullable(),
    is_active: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("toggleQuickReply"),
    id: z.number().int().positive(),
    isActive: z.boolean(),
  }),
  z.object({
    action: z.literal("deleteQuickReply"),
    id: z.number().int().positive(),
  }),
]);

const mapSettings = (row: Record<string, unknown> | null) => ({
  id: Number(row?.id) || 1,
  bot_engine: normalizeBotEngine(row?.bot_engine),
  ai_model: String(row?.ai_model || DEFAULT_AI_MODEL),
  ai_system_prompt:
    typeof row?.ai_system_prompt === "string" ? row.ai_system_prompt : null,
  payment_success_message:
    typeof row?.payment_success_message === "string"
      ? row.payment_success_message
      : null,
  ai_recovery_messages: parseAiRecoveryMessages(row?.ai_recovery_messages),
  office_hours: row?.office_hours
    ? parseOfficeHoursConfig(row.office_hours)
    : DEFAULT_OFFICE_HOURS,
  after_hours_payments: row?.after_hours_payments
    ? parseAfterHoursPaymentsConfig(row.after_hours_payments)
    : DEFAULT_AFTER_HOURS_PAYMENTS,
  ui_accent: parseCrmAccentId(row?.ui_accent),
  updated_at: typeof row?.updated_at === "string" ? row.updated_at : null,
  updated_by: row?.updated_by ? Number(row.updated_by) : null,
});

export const GET = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    const supabase = getSupabaseAdmin();
    const resource = request.nextUrl.searchParams.get("resource") || "bootstrap";
    const scope = await resolveOrganizationScope(supabase, context.organizationId);
    const readOrganizationIds = scope.readOrganizationIds;

    if (resource === "messages") {
      const conversationId = Number(
        request.nextUrl.searchParams.get("conversationId"),
      );
      if (!Number.isInteger(conversationId) || conversationId <= 0) {
        return NextResponse.json({ error: "Conversación inválida" }, { status: 400 });
      }
      const { data: conversation } = await supabase
        .from("conversations")
        .select("agent_id")
        .in("organization_id", readOrganizationIds)
        .eq("id", conversationId)
        .maybeSingle();
      if (
        !conversation ||
        (context.organizationRole === "advisor" &&
          conversation.agent_id &&
          conversation.agent_id !== context.agentId)
      ) {
        return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
      }
      const afterId = Number(request.nextUrl.searchParams.get("afterId") || 0);
      const rawLimit = Number(request.nextUrl.searchParams.get("limit") || 80);
      const limit =
        Number.isInteger(rawLimit) && rawLimit > 0
          ? Math.min(rawLimit, 200)
          : 80;

      if (Number.isInteger(afterId) && afterId > 0) {
        const { data, error } = await supabase
          .from("messages")
          .select("*")
          .in("organization_id", readOrganizationIds)
          .eq("conversation_id", conversationId)
          .gt("id", afterId)
          .order("id", { ascending: true })
          .limit(limit);
        if (error) throw error;
        return NextResponse.json({ data: data || [] });
      }

      const { data, error } = await supabase
        .from("messages")
        .select("*")
        .in("organization_id", readOrganizationIds)
        .eq("conversation_id", conversationId)
        .order("id", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return NextResponse.json({ data: [...(data || [])].reverse() });
    }

    if (resource === "inbox") {
      const { data, error } = await supabase
        .from("conversations")
        .select(
          "id, organization_id, client_id, technician_id, channel, status, human_mode, unread, preview, label_ids, agent_id, agent_control, customer_phone, last_message_at, updated_at, created_at",
        )
        .in("organization_id", readOrganizationIds)
        .order("updated_at", { ascending: false })
        .limit(300);
      if (error) throw error;
      return NextResponse.json({ data: data || [] });
    }

    if (resource === "conversation") {
      const conversationId = Number(
        request.nextUrl.searchParams.get("conversationId"),
      );
      if (!Number.isInteger(conversationId) || conversationId <= 0) {
        return NextResponse.json({ error: "Conversación inválida" }, { status: 400 });
      }
      const { data, error } = await supabase
        .from("conversations")
        .select("*")
        .in("organization_id", readOrganizationIds)
        .eq("id", conversationId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return NextResponse.json({ data: null });
      if (
        context.organizationRole === "advisor" &&
        data.agent_id &&
        data.agent_id !== context.agentId
      ) {
        return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
      }
      return NextResponse.json({ data });
    }

    if (resource === "client") {
      const clientId = Number(request.nextUrl.searchParams.get("clientId"));
      const { data, error } = await supabase
        .from("clients")
        .select("*")
        .in("organization_id", readOrganizationIds)
        .eq("id", clientId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return NextResponse.json({ data: null });

      const { data: onu } = await supabase
        .from("client_onus")
        .select("*")
        .eq("client_id", clientId)
        .maybeSingle();

      return NextResponse.json({
        data: {
          ...data,
          onu: onu ?? null,
        },
      });
    }

    const { data: memberships, error: membershipsError } = await supabase
      .from("organization_members")
      .select("agent_id")
      .eq("organization_id", context.organizationId)
      .eq("status", "active");
    if (membershipsError) throw membershipsError;
    const memberIds = (memberships || []).map((row) => row.agent_id);

    const [
      labels,
      clients,
      tickets,
      conversations,
      agents,
      quickReplies,
      settings,
    ] = await Promise.all([
      supabase.from("labels").select("*").eq("organization_id", context.organizationId).order("created_at"),
      selectAllPages<Record<string, unknown>>(async (from, to) => {
        const result = await supabase
          .from("clients")
          .select("*")
          .in("organization_id", readOrganizationIds)
          .order("id", { ascending: true })
          .range(from, to);
        return {
          data: (result.data || []) as Record<string, unknown>[],
          error: result.error,
        };
      }),
      selectAllPages<Record<string, unknown>>(async (from, to) => {
        const result = await supabase
          .from("tickets")
          .select("*")
          .in("organization_id", readOrganizationIds)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to);
        return {
          data: (result.data || []) as Record<string, unknown>[],
          error: result.error,
        };
      }),
      supabase.from("conversations").select("*").in("organization_id", readOrganizationIds).order("updated_at", { ascending: false }),
      supabase
        .from("agents")
        .select("id, organization_id, name, email, role, department, status, initials, avatar_color, avatar_bg, max_conversations, ui_accent, ui_mode, created_at, updated_at")
        .in("id", memberIds.length ? memberIds : [-1])
        .order("created_at"),
      supabase.from("quick_replies").select("*").eq("organization_id", context.organizationId).order("title"),
      supabase.from("crm_settings").select("*").eq("organization_id", context.organizationId).maybeSingle(),
    ]);
    const failed = [labels, conversations, agents, quickReplies].find(
      (result) => result.error,
    );
    if (failed?.error) throw failed.error;

    const clientIds = clients.map((row) => Number(row.id)).filter((id) => Number.isInteger(id) && id > 0);
    const onusByClientId = new Map<number, unknown>();
    try {
      const onusData = await selectClientOnus(supabase, clientIds);
      for (const item of onusData) {
        const clientId = Number(item.client_id);
        if (Number.isInteger(clientId) && clientId > 0 && !onusByClientId.has(clientId)) {
          onusByClientId.set(clientId, item);
        }
      }
    } catch (onuLookupErr) {
      console.warn("[CRM_DATA] Error cargando client_onus:", onuLookupErr);
    }

    const clientRows = clients.map((row) => ({
      ...row,
      onu: onusByClientId.get(Number(row.id)) ?? null,
    }));

    const conversationRows = (conversations.data || []).map((row) => ({
      ...row,
      label_ids: row.label_ids || [],
      human_mode: Boolean(row.human_mode),
      bot_engine: row.bot_engine ? normalizeBotEngine(row.bot_engine) : null,
    }));
    const visibleConversations =
      context.organizationRole === "advisor"
        ? conversationRows.filter(
            (row) => !row.agent_id || row.agent_id === context.agentId,
          )
        : conversationRows;

    return NextResponse.json({
      data: {
        labels: labels.data || [],
        clients: clientRows,
        tickets,
        conversations: visibleConversations,
        agents: (agents.data || []).map((row) => ({
          ...row,
          department: row.department || "soporte",
        })),
        quickReplies: quickReplies.data || [],
        scope: {
          schemaReady: scope.schemaReady,
          isRoot: scope.isRoot,
          isFranchise: scope.isFranchise,
          saeFranchiseName: scope.saeFranchiseName,
          franchises: scope.franchises,
        },
        settings: mapSettings(
          (settings.data as Record<string, unknown> | null) || null,
        ),
      },
    });
  } catch (error) {
    if (error instanceof CrmAuthError || error instanceof OrganizationScopeError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[CRM_DATA] load_failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "No se pudo cargar" },
      { status: 500 },
    );
  }
};

export const POST = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    const parsed = actionSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }
    const input = parsed.data;
    const supabase = getSupabaseAdmin();
    const organizationId = context.organizationId;
    const canAccessConversation = async (conversationId: number) => {
      const { data } = await supabase
        .from("conversations")
        .select("agent_id")
        .eq("id", conversationId)
        .eq("organization_id", organizationId)
        .maybeSingle();
      if (!data) return false;
      return (
        context.organizationRole !== "advisor" ||
        !data.agent_id ||
        data.agent_id === context.agentId
      );
    };

    if (input.action === "updateAgentStatus") {
      if (input.id !== context.agentId && !canManageOrganization(context)) {
        return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
      }
      const { data: membership } = await supabase
        .from("organization_members")
        .select("agent_id")
        .eq("organization_id", organizationId)
        .eq("agent_id", input.id)
        .eq("status", "active")
        .maybeSingle();
      if (!membership) {
        return NextResponse.json({ error: "Asesor no encontrado" }, { status: 404 });
      }
      const { error } = await supabase
        .from("agents")
        .update({ status: input.status, updated_at: new Date().toISOString() })
        .eq("id", input.id);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (input.action === "clearUnread") {
      if (!(await canAccessConversation(input.conversationId))) {
        return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
      }
      const { error } = await supabase
        .from("conversations")
        .update({ unread: 0 })
        .eq("id", input.conversationId)
        .eq("organization_id", organizationId);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (input.action === "addNote") {
      if (!(await canAccessConversation(input.conversationId))) {
        return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
      }
      const { data, error } = await supabase
        .from("messages")
        .insert({
          organization_id: organizationId,
          conversation_id: input.conversationId,
          type: "note",
          content: input.content,
          sender_type: "agent",
          sent_by: String(context.agentId),
        })
        .select("*")
        .single();
      if (error) throw error;
      return NextResponse.json({ data });
    }

    if (input.action === "updateConversation") {
      if (!(await canAccessConversation(input.conversationId))) {
        return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
      }
      if (
        input.payload.agent_id &&
        input.payload.agent_id !== context.agentId &&
        !canManageOrganization(context)
      ) {
        return NextResponse.json(
          { error: "No puedes asignar conversaciones a otros asesores" },
          { status: 403 },
        );
      }
      if (input.payload.agent_id) {
        const { data: targetAgent } = await supabase
          .from("organization_members")
          .select("agent_id")
          .eq("agent_id", input.payload.agent_id)
          .eq("organization_id", organizationId)
          .maybeSingle();
        if (!targetAgent) {
          return NextResponse.json(
            { error: "El asesor no pertenece a la organización" },
            { status: 400 },
          );
        }
      }
      const { error } = await supabase
        .from("conversations")
        .update({ ...input.payload, updated_at: new Date().toISOString() })
        .eq("id", input.conversationId)
        .eq("organization_id", organizationId);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    if (input.action === "takeControl") {
      if (!(await canAccessConversation(input.conversationId))) {
        return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
      }
      const { data: agent } = await supabase
        .from("agents")
        .select("name")
        .eq("id", context.agentId)
        .eq("organization_id", organizationId)
        .single();
      const { data, error } = await supabase
        .from("conversations")
        .update({
          human_mode: true,
          agent_id: context.agentId,
          agent_control: agent?.name || "Asesor",
          updated_at: new Date().toISOString(),
        })
        .eq("id", input.conversationId)
        .eq("organization_id", organizationId)
        .or(`agent_id.is.null,agent_id.eq.${context.agentId}`)
        .select("*")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        return NextResponse.json(
          { error: "La conversación ya está asignada" },
          { status: 409 },
        );
      }
      return NextResponse.json({ data });
    }

    if (input.action === "createClient") {
      try {
        const existingByWispro = await findClientByWisproId(supabase, {
          organizationId,
          wisproId: input.wispro_id,
        });
        if (existingByWispro) {
          return NextResponse.json(
            {
              error: `Ya existe un cliente vinculado a este registro (${existingByWispro.name})`,
            },
            { status: 409 },
          );
        }

        const { customer, invoicing } = await withOrganizationWispro(
          organizationId,
          async () => {
            const customer = await getWisproClientById(input.wispro_id);
            const { invoicing } = await fetchInvoicingForWisproClientId(customer.id);
            return { customer, invoicing };
          },
        );

        const fields = mapWisproToClientFields(customer, invoicing);
        const phone =
          normalizeClientPhone(input.phone) || fields.phone;
        if (!phone) {
          return NextResponse.json(
            {
              error:
                "No hay un teléfono válido. Ingresa el número móvil del cliente.",
            },
            { status: 400 },
          );
        }

        if (fields.cedula) {
          const { data: existingByCedula } = await supabase
            .from("clients")
            .select("id, name")
            .eq("organization_id", organizationId)
            .eq("cedula", fields.cedula)
            .maybeSingle();

          if (existingByCedula) {
            return NextResponse.json(
              {
                error: `Ya existe un cliente registrado con la cédula ${fields.cedula} (${existingByCedula.name})`,
              },
              { status: 409 },
            );
          }
        }

        const data = await insertClientRow(supabase, {
          organizationId,
          name: fields.name,
          phone,
          cedula: fields.cedula,
          appEnabled: input.app_enabled ?? true,
          plan: fields.plan,
          zone: fields.zone,
          account: fields.account,
          wisproId: fields.wisproId,
          envoicing: fields.envoicing,
        });

        if (input.onu && data?.id) {
          try {
            await supabase.from("client_onus").insert({
              organization_id: organizationId,
              client_id: data.id,
              onu_external_id: input.onu.unique_external_id,
              sn: input.onu.sn.trim().toUpperCase(),
              board: input.onu.board ?? null,
              port: input.onu.port ?? null,
              rx_signal: input.onu.rx_signal ?? null,
              status: input.onu.status ?? null,
            });
          } catch (onuErr) {
            console.warn("[CRM_DATA] createClient: Error al vincular ONU en client_onus:", onuErr);
          }
        }

        return NextResponse.json({ data });
      } catch (error) {
        if (error instanceof WisproApiError) {
          return NextResponse.json(
            { error: error.message },
            { status: error.status },
          );
        }
        if (
          error &&
          typeof error === "object" &&
          isUniqueViolation(error as { code?: string; message?: string })
        ) {
          return NextResponse.json(
            { error: "Ya existe un cliente con este teléfono o cédula" },
            { status: 409 },
          );
        }
        throw error;
      }
    }

    if (input.action === "updateClient") {
      const { data: existing, error: existingError } = await supabase
        .from("clients")
        .select("id, cedula")
        .eq("id", input.id)
        .eq("organization_id", organizationId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) {
        return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });
      }

      const phone = normalizeClientPhone(input.phone);
      if (!phone) {
        return NextResponse.json(
          { error: "Ingresa un teléfono válido (mínimo 8 dígitos)" },
          { status: 400 },
        );
      }

      const rawCedula = input.cedula?.trim() || "";
      const cedula =
        rawCedula.replace(/^[VEJGP]-/i, "").replace(/\D/g, "") || null;

      if (cedula && cedula !== existing.cedula) {
        const { data: duplicate } = await supabase
          .from("clients")
          .select("id, name")
          .eq("organization_id", organizationId)
          .eq("cedula", cedula)
          .neq("id", input.id)
          .maybeSingle();
        if (duplicate) {
          return NextResponse.json(
            {
              error: `Ya existe un cliente con la cédula ${cedula} (${duplicate.name})`,
            },
            { status: 409 },
          );
        }
      }

      const name = input.name.trim();
      const { data, error } = await supabase
        .from("clients")
        .update({
          name,
          phone,
          cedula,
          plan: input.plan?.trim() || null,
          zone: input.zone?.trim() || null,
          account: input.account,
          app_enabled: input.app_enabled,
          initials: getInitials(name),
        })
        .eq("id", input.id)
        .eq("organization_id", organizationId)
        .select("*")
        .single();

      if (error) {
        if (isUniqueViolation(error)) {
          return NextResponse.json(
            { error: "Ya existe un cliente con este teléfono o cédula" },
            { status: 409 },
          );
        }
        throw error;
      }

      const { data: onu } = await supabase
        .from("client_onus")
        .select("*")
        .eq("client_id", input.id)
        .maybeSingle();

      return NextResponse.json({ data: { ...data, onu: onu ?? null } });
    }

    if (input.action === "deleteClient") {
      const { data: existing, error: existingError } = await supabase
        .from("clients")
        .select("id, name")
        .eq("id", input.id)
        .eq("organization_id", organizationId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) {
        return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });
      }

      const { error } = await supabase
        .from("clients")
        .delete()
        .eq("id", input.id)
        .eq("organization_id", organizationId);
      if (error) throw error;
      return NextResponse.json({ success: true, data: { id: input.id } });
    }

    if (input.action === "associateClientOnu") {
      const parsedSignal =
        input.onu.rx_signal != null ? Number(input.onu.rx_signal) : null;

      const { data: savedOnu, error: onuErr } = await supabase
        .from("client_onus")
        .upsert(
          {
            organization_id: organizationId,
            client_id: input.clientId,
            onu_external_id: input.onu.unique_external_id,
            sn: input.onu.sn.trim().toUpperCase(),
            board: input.onu.board ?? null,
            port: input.onu.port ?? null,
            rx_signal: Number.isNaN(parsedSignal) ? null : parsedSignal,
            status: input.onu.status ?? null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "organization_id,onu_external_id" },
        )
        .select()
        .single();

      if (onuErr) {
        return NextResponse.json({ error: onuErr.message }, { status: 500 });
      }

      return NextResponse.json({ data: savedOnu });
    }

    if (input.action === "createTicket") {
      const { data, error } = await supabase
        .from("tickets")
        .insert({
          organization_id: organizationId,
          id: createTicketId(),
          client_id: input.clientId,
          type: input.type,
          status: "Abierto",
          agent: input.agent,
          description: input.description,
        })
        .select("*")
        .single();
      if (error) throw error;
      return NextResponse.json({ data });
    }

    if (!canManageOrganization(context)) {
      return NextResponse.json(
        { error: "Solo administradores pueden realizar esta acción" },
        { status: 403 },
      );
    }

    if (input.action === "createLabel") {
      const { action: _, ...values } = input;
      const { data, error } = await supabase
        .from("labels")
        .insert({ ...values, organization_id: organizationId })
        .select("*")
        .single();
      if (error) throw error;
      return NextResponse.json({ data });
    }
    if (input.action === "deleteLabel") {
      const { error } = await supabase
        .from("labels")
        .delete()
        .eq("id", input.id)
        .eq("organization_id", organizationId);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }
    if (input.action === "createQuickReply") {
      const { action: _, ...values } = input;
      const { data, error } = await supabase
        .from("quick_replies")
        .insert({
          ...values,
          organization_id: organizationId,
          created_by: context.agentId,
          is_active: true,
        })
        .select("*")
        .single();
      if (error) throw error;
      return NextResponse.json({ data });
    }
    if (input.action === "updateQuickReply") {
      const { action: _, id, ...values } = input;
      const { data, error } = await supabase
        .from("quick_replies")
        .update({ ...values, updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("organization_id", organizationId)
        .select("*")
        .single();
      if (error) throw error;
      return NextResponse.json({ data });
    }
    if (input.action === "toggleQuickReply") {
      const { data, error } = await supabase
        .from("quick_replies")
        .update({
          is_active: input.isActive,
          updated_at: new Date().toISOString(),
        })
        .eq("id", input.id)
        .eq("organization_id", organizationId)
        .select("*")
        .single();
      if (error) throw error;
      return NextResponse.json({ data });
    }
    if (input.action === "deleteQuickReply") {
      const { error } = await supabase
        .from("quick_replies")
        .delete()
        .eq("id", input.id)
        .eq("organization_id", organizationId);
      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Acción no soportada" }, { status: 400 });
  } catch (error) {
    console.error("[CRM_DATA] mutation_failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "No se pudo guardar" },
      { status: 500 },
    );
  }
};
