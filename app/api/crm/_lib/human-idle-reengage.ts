import type { SupabaseClient } from "@supabase/supabase-js";
import { replyToConversationWithAi } from "@/app/api/crm/ai/_lib/reply-to-conversation";
import { withOptionalOrganizationWispro } from "@/app/api/crm/_lib/wispro-api";
import { logMessageEvent } from "@/lib/message-event-log";
import { persistOutboundMessage } from "./channel-messages";

/** If handoff left the chat idle, re-open Nova so the client is not stranded. */
export const HUMAN_IDLE_REENGAGE_MS = 8 * 60 * 1000;
const DELIVERY_ACK_COOLDOWN_MS = 3 * 60 * 1000;

const DELIVERY_ACK_TEXT =
  "Tu mensaje ya llegó al equipo. Un asesor te responderá por este chat en breve 😊";

type ConversationIdleRow = {
  id: number;
  organization_id: string;
  human_mode: boolean | null;
  agent_id: number | null;
  status: string | null;
  label_ids: number[] | null;
};

const readMetadata = (value: unknown): Record<string, unknown> | null => {
  if (!value || typeof value !== "object") return null;
  return value as Record<string, unknown>;
};

const isAiErrorHandoff = (metadata: Record<string, unknown> | null) => {
  if (!metadata) return false;
  if (metadata.ai_fallback === true) return true;
  if (metadata.ai_recovery === "hard") return true;
  const reason = String(metadata.reason || "");
  return reason === "ai_guaranteed_fallback" || reason.includes("ai_");
};

/**
 * After an inbound message while human_mode is on:
 * - If the handoff was due to an AI failure, no agent claimed the chat, and it has
 *   been idle long enough → release human_mode and let Nova answer again.
 * - Otherwise send a one-shot delivery ack so the client knows the CRM received it.
 */
export const maybeReengageAfterHumanIdle = async (
  supabase: SupabaseClient,
  input: {
    organizationId: string;
    conversationId: number;
    triggerMessageId: number;
  },
): Promise<{
  action: "none" | "ack" | "reengage_bot";
  reason?: string;
}> => {
  const { data: conversation, error } = await supabase
    .from("conversations")
    .select("id, organization_id, human_mode, agent_id, status, label_ids")
    .eq("id", input.conversationId)
    .eq("organization_id", input.organizationId)
    .maybeSingle<ConversationIdleRow>();

  if (error || !conversation) {
    return { action: "none", reason: "conversation_lookup_failed" };
  }

  if (!conversation.human_mode) {
    return { action: "none", reason: "not_human_mode" };
  }

  if (conversation.status === "resuelto") {
    return { action: "none", reason: "resolved" };
  }

  const { data: recentOutbound, error: outboundError } = await supabase
    .from("messages")
    .select("id, created_at, sender_type, metadata")
    .eq("conversation_id", input.conversationId)
    .eq("type", "out")
    .order("created_at", { ascending: false })
    .limit(8);

  if (outboundError) {
    return { action: "none", reason: "outbound_lookup_failed" };
  }

  const rows = recentOutbound || [];
  const latest = rows[0] ?? null;
  const latestAt = latest?.created_at ? Date.parse(latest.created_at) : NaN;
  const idleMs = Number.isFinite(latestAt) ? Date.now() - latestAt : Infinity;

  const recentDeliveryAck = rows.some((row) => {
    const metadata = readMetadata(row.metadata);
    if (metadata?.delivery_ack !== true) return false;
    const at = row.created_at ? Date.parse(row.created_at) : NaN;
    return Number.isFinite(at) && Date.now() - at < DELIVERY_ACK_COOLDOWN_MS;
  });

  const lastWasAiErrorHandoff = isAiErrorHandoff(readMetadata(latest?.metadata));
  const unclaimed = conversation.agent_id == null;
  const canReengageBot =
    unclaimed && lastWasAiErrorHandoff && idleMs >= HUMAN_IDLE_REENGAGE_MS;

  if (canReengageBot) {
    await supabase
      .from("conversations")
      .update({
        human_mode: false,
        agent_control: null,
      })
      .eq("id", input.conversationId)
      .eq("organization_id", input.organizationId);

    logMessageEvent("human_idle_reengage", {
      organizationId: input.organizationId,
      conversationId: input.conversationId,
      triggerMessageId: input.triggerMessageId,
      idleMs,
      action: "reengage_bot",
    });

    try {
      await withOptionalOrganizationWispro(input.organizationId, () =>
        replyToConversationWithAi(supabase, {
          conversationId: input.conversationId,
          triggerMessageId: input.triggerMessageId,
        }),
      );
    } catch (reengageError) {
      logMessageEvent(
        "human_idle_reengage",
        {
          organizationId: input.organizationId,
          conversationId: input.conversationId,
          triggerMessageId: input.triggerMessageId,
          action: "reengage_bot_failed",
          error:
            reengageError instanceof Error
              ? reengageError.message
              : "unknown",
        },
        "error",
      );
    }

    return { action: "reengage_bot", reason: "ai_error_idle" };
  }

  if (recentDeliveryAck || idleMs < 45_000) {
    return { action: "none", reason: "ack_not_needed" };
  }

  try {
    await persistOutboundMessage(supabase, {
      organizationId: input.organizationId,
      conversationId: input.conversationId,
      content: DELIVERY_ACK_TEXT,
      senderType: "bot",
      sentBy: "Nova",
      metadata: {
        channel: "app",
        action: "delivery_ack",
        delivery_ack: true,
        trigger_message_id: input.triggerMessageId,
        human_mode: true,
      },
    });

    logMessageEvent("human_idle_reengage", {
      organizationId: input.organizationId,
      conversationId: input.conversationId,
      triggerMessageId: input.triggerMessageId,
      idleMs,
      action: "ack",
    });

    return { action: "ack", reason: "human_waiting" };
  } catch (ackError) {
    logMessageEvent(
      "human_idle_reengage",
      {
        organizationId: input.organizationId,
        conversationId: input.conversationId,
        triggerMessageId: input.triggerMessageId,
        action: "ack_failed",
        error: ackError instanceof Error ? ackError.message : "unknown",
      },
      "error",
    );
    return { action: "none", reason: "ack_failed" };
  }
};
