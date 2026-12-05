import type { SupabaseClient } from "@supabase/supabase-js";

const CLIENT_MESSAGE_ID_MAX = 80;
const CLIENT_MESSAGE_ID_RE = /^[A-Za-z0-9._:-]{8,80}$/;

export const normalizeClientMessageId = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > CLIENT_MESSAGE_ID_MAX) return null;
  if (!CLIENT_MESSAGE_ID_RE.test(trimmed)) return null;
  return trimmed;
};

export const findMessageByClientMessageId = async (
  supabase: SupabaseClient,
  input: {
    organizationId: string;
    conversationId: number;
    clientMessageId: string;
  },
) => {
  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .eq("organization_id", input.organizationId)
    .eq("conversation_id", input.conversationId)
    .eq("client_message_id", input.clientMessageId)
    .maybeSingle();

  if (error) {
    // Column may not exist until migration is applied — treat as miss.
    if (
      /client_message_id|schema cache|does not exist|42703/i.test(error.message)
    ) {
      return null;
    }
    throw error;
  }

  return data;
};

export const isUniqueClientMessageViolation = (error: unknown) => {
  const code =
    typeof error === "object" && error && "code" in error
      ? String((error as { code?: string }).code || "")
      : "";
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error && "message" in error
        ? String((error as { message?: string }).message || "")
        : "";
  return (
    code === "23505" &&
    /client_message_id|messages_org_client_message_id/i.test(message)
  );
};
