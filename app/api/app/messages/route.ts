import { after } from "next/server";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { uploadChannelMedia } from "@/app/api/crm/_lib/channel-media";
import {
  findOrCreateOpenConversation,
  persistInboundMessage,
  type ChannelMediaType,
} from "@/app/api/crm/_lib/channel-messages";
import { maybeReengageAfterHumanIdle } from "@/app/api/crm/_lib/human-idle-reengage";
import {
  findMessageByClientMessageId,
  isUniqueClientMessageViolation,
  normalizeClientMessageId,
} from "@/app/api/crm/_lib/message-idempotency";
import { withOptionalOrganizationWispro } from "@/app/api/crm/_lib/wispro-api";
import { replyToConversationWithAi } from "@/app/api/crm/ai/_lib/reply-to-conversation";
import { logMessageEvent } from "@/lib/message-event-log";
import { getAppCustomerAuthContext } from "../_lib/app-auth";
import {
  APP_ERROR_CODES,
  AppApiError,
  parseAppJsonBody,
  parseAppSchema,
  toAppErrorResponse,
} from "../_lib/app-errors";
import { buildAppRealtimePayload } from "../_lib/realtime-payload";

const textSchema = z.object({
  content: z
    .string({ invalid_type_error: "El mensaje no es válido" })
    .trim()
    .min(1, "El mensaje no puede estar vacío")
    .max(4096, "El mensaje es demasiado largo (máximo 4096 caracteres)"),
  client_message_id: z.string().trim().min(8).max(80).optional(),
});

const scheduleAi = (
  organizationId: string,
  conversationId: number,
  messageId: number,
  humanMode: boolean,
  mediaType: ChannelMediaType | null,
) => {
  const eligible = !mediaType || mediaType === "image" || mediaType === "audio";
  const skipReason = humanMode
    ? "human_mode"
    : !eligible
      ? "media_not_eligible"
      : null;
  const willRun = skipReason === null;

  logMessageEvent("ai_schedule", {
    organizationId,
    conversationId,
    messageId,
    humanMode,
    mediaType,
    willRun,
    skipReason,
  });

  if (humanMode) {
    after(async () => {
      try {
        await maybeReengageAfterHumanIdle(getSupabaseAdmin(), {
          organizationId,
          conversationId,
          triggerMessageId: messageId,
        });
      } catch (error) {
        logMessageEvent(
          "human_idle_reengage",
          {
            organizationId,
            conversationId,
            messageId,
            error: error instanceof Error ? error.message : "unknown",
          },
          "error",
        );
      }
    });
    return;
  }

  if (!willRun) return;

  after(async () => {
    logMessageEvent("ai_after_started", {
      organizationId,
      conversationId,
      messageId,
    });
    const supabase = getSupabaseAdmin();
    try {
      const result = await withOptionalOrganizationWispro(organizationId, () =>
        replyToConversationWithAi(supabase, {
          conversationId,
          triggerMessageId: messageId,
        }),
      );
      logMessageEvent("ai_after_finished", {
        organizationId,
        conversationId,
        messageId,
        ok: result.ok,
        skipped: Boolean(result.skipped),
        reason: result.reason,
        action: result.action ?? null,
        replyMessageId: result.messageId ?? null,
      });
    } catch (error) {
      logMessageEvent(
        "ai_after_finished",
        {
          organizationId,
          conversationId,
          messageId,
          ok: false,
          error: error instanceof Error ? error.message : "unknown",
        },
        "error",
      );
    }
  });
};

export const GET = async (request: NextRequest) => {
  try {
    const session = await getAppCustomerAuthContext(request);
    const supabase = getSupabaseAdmin();
    const conversation = await findOrCreateOpenConversation(
      supabase,
      session.organizationId,
      session.clientId,
      session.phone,
    );
    const afterId = Number(request.nextUrl.searchParams.get("after_id") || 0);
    let query = supabase
      .from("messages")
      .select("*")
      .eq("organization_id", session.organizationId)
      .eq("conversation_id", conversation.id)
      .neq("type", "note")
      .order("created_at", { ascending: true })
      .limit(200);
    if (Number.isInteger(afterId) && afterId > 0) {
      query = query.gt("id", afterId);
    }
    const { data: messages, error } = await query;
    if (error) throw error;

    const realtime = await buildAppRealtimePayload({
      clientId: session.clientId,
      organizationId: session.organizationId,
      conversationId: Number(conversation.id),
    });

    return NextResponse.json({
      conversation: {
        id: conversation.id,
        status: conversation.status,
        human_mode: conversation.human_mode,
        channel: "client_app",
      },
      messages: messages || [],
      realtime,
    });
  } catch (error) {
    return toAppErrorResponse(error, {
      code: APP_ERROR_CODES.MESSAGE_LOAD_FAILED,
      error: "No se pudieron cargar los mensajes. Intenta de nuevo.",
    });
  }
};

export const POST = async (request: NextRequest) => {
  const startedAt = Date.now();
  let organizationId: string | null = null;
  let conversationId: number | null = null;

  try {
    const session = await getAppCustomerAuthContext(request);
    organizationId = session.organizationId;
    const supabase = getSupabaseAdmin();
    const conversation = await findOrCreateOpenConversation(
      supabase,
      session.organizationId,
      session.clientId,
      session.phone,
    );
    conversationId = Number(conversation.id);

    const contentType = request.headers.get("content-type") || "";
    const isMultipart = contentType.includes("multipart/form-data");
    logMessageEvent("app_post_received", {
      organizationId: session.organizationId,
      clientId: session.clientId,
      conversationId,
      humanMode: Boolean(conversation.human_mode),
      conversationStatus: conversation.status ?? null,
      contentType: isMultipart ? "multipart" : "json",
    });

    let content = "";
    let mediaUrl: string | null = null;
    let mediaType: ChannelMediaType | null = null;
    let mimeType: string | null = null;
    let caption: string | null = null;
    let clientMessageId: string | null = null;

    if (isMultipart) {
      const form = await request.formData();
      clientMessageId = normalizeClientMessageId(form.get("client_message_id"));
      const file = form.get("file");
      const kindRaw = String(form.get("media_type") || "image");
      const kind: ChannelMediaType =
        kindRaw === "audio" || kindRaw === "image" || kindRaw === "video" || kindRaw === "document"
          ? kindRaw
          : "image";
      caption = String(form.get("caption") || "").trim() || null;
      if (file instanceof File) {
        let uploaded;
        try {
          uploaded = await uploadChannelMedia(supabase, {
            organizationId: session.organizationId,
            conversationId,
            file,
            kind,
          });
        } catch (uploadError) {
          logMessageEvent(
            "app_media_upload_failed",
            {
              organizationId: session.organizationId,
              clientId: session.clientId,
              conversationId,
              mediaType: kind,
              mimeType: file.type || null,
              fileName: file.name || null,
              size: file.size,
              error:
                uploadError instanceof Error
                  ? uploadError.message.slice(0, 200)
                  : "unknown_error",
            },
            "error",
          );
          throw new AppApiError(
            APP_ERROR_CODES.MEDIA_UPLOAD_FAILED,
            "No se pudo subir el archivo. Intenta con otro o más tarde.",
            400,
          );
        }
        mediaUrl = uploaded.publicUrl;
        mimeType = uploaded.mimeType;
        mediaType = kind;
        content =
          caption ||
          (kind === "audio"
            ? "Nota de voz"
            : kind === "image"
              ? "Imagen"
              : kind === "video"
                ? "Video"
                : "Archivo");
      } else {
        content = caption || String(form.get("content") || "").trim();
      }
    } else {
      const parsed = parseAppSchema(
        textSchema,
        await parseAppJsonBody(request),
        "El mensaje no es válido",
      );
      content = parsed.content;
      clientMessageId = normalizeClientMessageId(parsed.client_message_id);
    }

    if (!content.trim()) {
      throw new AppApiError(
        APP_ERROR_CODES.MESSAGE_EMPTY,
        "El mensaje no puede estar vacío",
        400,
      );
    }

    if (clientMessageId) {
      const existing = await findMessageByClientMessageId(supabase, {
        organizationId: session.organizationId,
        conversationId,
        clientMessageId,
      });
      if (existing) {
        logMessageEvent("app_post_timing", {
          organizationId: session.organizationId,
          conversationId,
          messageId: existing.id,
          durationMs: Date.now() - startedAt,
          duplicate: true,
          clientMessageId,
        });
        return NextResponse.json({
          success: true,
          duplicate: true,
          message: existing,
        });
      }
    }

    let saved;
    try {
      saved = await persistInboundMessage(supabase, {
        organizationId: session.organizationId,
        conversationId,
        content,
        mediaUrl,
        mediaType,
        mimeType,
        caption,
        clientMessageId,
      });
    } catch (persistError) {
      if (clientMessageId && isUniqueClientMessageViolation(persistError)) {
        const existing = await findMessageByClientMessageId(supabase, {
          organizationId: session.organizationId,
          conversationId,
          clientMessageId,
        });
        if (existing) {
          logMessageEvent("app_post_timing", {
            organizationId: session.organizationId,
            conversationId,
            messageId: existing.id,
            durationMs: Date.now() - startedAt,
            duplicate: true,
            raced: true,
            clientMessageId,
          });
          return NextResponse.json({
            success: true,
            duplicate: true,
            message: existing,
          });
        }
      }
      throw persistError;
    }

    scheduleAi(
      session.organizationId,
      conversationId,
      Number(saved.id),
      Boolean(conversation.human_mode),
      mediaType,
    );

    logMessageEvent("app_post_timing", {
      organizationId: session.organizationId,
      conversationId,
      messageId: saved.id,
      durationMs: Date.now() - startedAt,
      duplicate: false,
      humanMode: Boolean(conversation.human_mode),
      mediaType,
      clientMessageId,
    });

    return NextResponse.json({ success: true, duplicate: false, message: saved });
  } catch (error) {
    logMessageEvent(
      "app_post_failed",
      {
        organizationId,
        conversationId,
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : "unknown",
        code: error instanceof AppApiError ? error.code : null,
      },
      "error",
    );
    return toAppErrorResponse(error, {
      code: APP_ERROR_CODES.MESSAGE_SEND_FAILED,
      error: "No se pudo enviar el mensaje. Intenta de nuevo.",
    });
  }
};
