-- Hot-path indexes for customer app home / tickets / chat.

CREATE INDEX IF NOT EXISTS field_tickets_org_client_created_idx
  ON public.field_tickets (organization_id, crm_client_id, created_at DESC)
  WHERE crm_client_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS field_tickets_org_status_employee_idx
  ON public.field_tickets (organization_id, employee_id, status, window_start)
  WHERE employee_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS field_tickets_org_conversation_idx
  ON public.field_tickets (organization_id, conversation_id, created_at DESC)
  WHERE conversation_id IS NOT NULL;
