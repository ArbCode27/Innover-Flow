-- Faster app↔CRM chat delivery: open-conversation lookup, idempotent client sends,
-- atomic unread bump, and reliable realtime filters.

-- 1) Idempotency key from the mobile app (retries / "Reenviar" after timeout)
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS client_message_id text;

CREATE UNIQUE INDEX IF NOT EXISTS messages_org_client_message_id_uidx
  ON public.messages (organization_id, client_message_id)
  WHERE client_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS messages_org_conversation_id_idx
  ON public.messages (organization_id, conversation_id, id);

-- 2) findOrCreateOpenConversation hot path
CREATE INDEX IF NOT EXISTS conversations_org_client_open_updated_idx
  ON public.conversations (organization_id, client_id, updated_at DESC)
  WHERE status IN ('abierto', 'proceso');

CREATE INDEX IF NOT EXISTS conversations_org_technician_open_updated_idx
  ON public.conversations (organization_id, technician_id, updated_at DESC)
  WHERE channel = 'technician_app'
    AND status IN ('abierto', 'proceso');

-- 3) Atomic conversation bump (avoids SELECT unread + UPDATE race/latency)
CREATE OR REPLACE FUNCTION public.bump_conversation_on_inbound(
  p_conversation_id bigint,
  p_organization_id uuid,
  p_preview text,
  p_at timestamptz DEFAULT now()
)
RETURNS void
LANGUAGE sql
AS $$
  UPDATE public.conversations
  SET
    preview = left(COALESCE(p_preview, ''), 180),
    updated_at = p_at,
    last_message_at = p_at,
    unread = COALESCE(unread, 0) + 1,
    status = 'abierto'
  WHERE id = p_conversation_id
    AND organization_id = p_organization_id;
$$;

GRANT EXECUTE ON FUNCTION public.bump_conversation_on_inbound(bigint, uuid, text, timestamptz)
  TO authenticated, service_role;

-- 4) Ensure replica identity for filtered realtime (idempotent)
ALTER TABLE public.messages REPLICA IDENTITY FULL;
ALTER TABLE public.conversations REPLICA IDENTITY FULL;
