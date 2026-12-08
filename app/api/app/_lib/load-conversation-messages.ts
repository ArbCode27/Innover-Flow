import type { SupabaseClient } from "@supabase/supabase-js";

export const APP_MESSAGE_PAGE_SIZE = 50;
export const APP_MESSAGE_DELTA_LIMIT = 100;

/**
 * Load conversation messages for the mobile app.
 * - Initial: latest N (newest first query, then chronological).
 * - Delta (`afterId`): only newer rows, capped.
 */
export const loadConversationMessages = async (
  supabase: SupabaseClient,
  input: {
    organizationId: string;
    conversationId: number;
    afterId?: number;
    limit?: number;
  },
) => {
  const afterId =
    typeof input.afterId === "number" &&
    Number.isInteger(input.afterId) &&
    input.afterId > 0
      ? input.afterId
      : 0;

  if (afterId > 0) {
    const { data, error } = await supabase
      .from("messages")
      .select("*")
      .eq("organization_id", input.organizationId)
      .eq("conversation_id", input.conversationId)
      .neq("type", "note")
      .gt("id", afterId)
      .order("id", { ascending: true })
      .limit(input.limit ?? APP_MESSAGE_DELTA_LIMIT);
    if (error) throw error;
    return data || [];
  }

  const pageSize = input.limit ?? APP_MESSAGE_PAGE_SIZE;
  const { data, error } = await supabase
    .from("messages")
    .select("*")
    .eq("organization_id", input.organizationId)
    .eq("conversation_id", input.conversationId)
    .neq("type", "note")
    .order("id", { ascending: false })
    .limit(pageSize);
  if (error) throw error;
  return [...(data || [])].reverse();
};
