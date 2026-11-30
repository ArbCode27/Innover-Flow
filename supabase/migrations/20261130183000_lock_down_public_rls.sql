-- Cierra el acceso directo de anon y authenticated a las tablas del CRM.
-- El servidor sigue usando service_role. El navegador solo conserva SELECT
-- en las tablas de tiempo real, limitado a la organización del JWT.

DO $$
DECLARE
  tables text[];
  policies text[];
  i integer;
BEGIN
  SELECT
    array_agg(table_name ORDER BY table_name, policy_name),
    array_agg(policy_name ORDER BY table_name, policy_name)
  INTO tables, policies
  FROM (
    SELECT DISTINCT c.relname AS table_name, p.polname AS policy_name
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_roles r ON r.oid = ANY (p.polroles)
    WHERE n.nspname = 'public'
      AND r.rolname IN ('anon', 'authenticated')
      AND pg_get_expr(p.polqual, p.polrelid) IN ('true', '(true)')
  ) open_policies;

  IF tables IS NULL THEN
    RETURN;
  END IF;

  FOR i IN 1..array_length(tables, 1) LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policies[i], tables[i]);
  END LOOP;
END $$;

DROP POLICY IF EXISTS anon_read_messages ON public.messages;
DROP POLICY IF EXISTS anon_read_conversations ON public.conversations;
DROP POLICY IF EXISTS anon_read_clients ON public.clients;
DROP POLICY IF EXISTS auth_users_all ON public.messages;
DROP POLICY IF EXISTS auth_users_all ON public.conversations;
DROP POLICY IF EXISTS auth_users_all ON public.clients;
DROP POLICY IF EXISTS auth_users_all ON public.field_tickets;

DO $$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', rec.tablename);
    EXECUTE format('DROP POLICY IF EXISTS service_role_all ON public.%I', rec.tablename);
    EXECUTE format(
      'CREATE POLICY service_role_all ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
      rec.tablename
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', rec.tablename);
  END LOOP;
END $$;

GRANT SELECT ON TABLE public.messages TO authenticated;
GRANT SELECT ON TABLE public.conversations TO authenticated;
GRANT SELECT ON TABLE public.clients TO authenticated;
GRANT SELECT ON TABLE public.field_tickets TO authenticated;

DROP POLICY IF EXISTS realtime_select_messages ON public.messages;
CREATE POLICY realtime_select_messages ON public.messages
FOR SELECT TO authenticated
USING (
  CASE
    WHEN coalesce(auth.jwt() ->> 'app_role', '') = 'agent'
      THEN organization_id::text = auth.jwt() ->> 'organization_id'
    WHEN coalesce(auth.jwt() ->> 'app_role', '') = 'client'
      THEN organization_id::text = auth.jwt() ->> 'organization_id'
       AND (
         conversation_id::text = auth.jwt() ->> 'conversation_id'
         OR EXISTS (
           SELECT 1
           FROM public.conversations c
           WHERE c.id = messages.conversation_id
             AND c.organization_id = messages.organization_id
             AND c.client_id = (auth.jwt() ->> 'client_id')::bigint
         )
       )
    ELSE false
  END
);

DROP POLICY IF EXISTS realtime_select_conversations ON public.conversations;
CREATE POLICY realtime_select_conversations ON public.conversations
FOR SELECT TO authenticated
USING (
  CASE
    WHEN coalesce(auth.jwt() ->> 'app_role', '') = 'agent'
      THEN organization_id::text = auth.jwt() ->> 'organization_id'
    WHEN coalesce(auth.jwt() ->> 'app_role', '') = 'client'
      THEN organization_id::text = auth.jwt() ->> 'organization_id'
       AND (
         id::text = auth.jwt() ->> 'conversation_id'
         OR client_id = (auth.jwt() ->> 'client_id')::bigint
       )
    ELSE false
  END
);

DROP POLICY IF EXISTS realtime_select_clients ON public.clients;
CREATE POLICY realtime_select_clients ON public.clients
FOR SELECT TO authenticated
USING (
  CASE
    WHEN coalesce(auth.jwt() ->> 'app_role', '') = 'agent'
      THEN organization_id::text = auth.jwt() ->> 'organization_id'
    WHEN coalesce(auth.jwt() ->> 'app_role', '') = 'client'
      THEN organization_id::text = auth.jwt() ->> 'organization_id'
       AND id = (auth.jwt() ->> 'client_id')::bigint
    ELSE false
  END
);

DROP POLICY IF EXISTS realtime_select_field_tickets ON public.field_tickets;
CREATE POLICY realtime_select_field_tickets ON public.field_tickets
FOR SELECT TO authenticated
USING (
  CASE
    WHEN coalesce(auth.jwt() ->> 'app_role', '') = 'agent'
      THEN organization_id::text = auth.jwt() ->> 'organization_id'
    WHEN coalesce(auth.jwt() ->> 'app_role', '') = 'client'
      THEN organization_id::text = auth.jwt() ->> 'organization_id'
       AND (
         crm_client_id = (auth.jwt() ->> 'client_id')::bigint
         OR conversation_id::text = auth.jwt() ->> 'conversation_id'
       )
    ELSE false
  END
);

DO $$
BEGIN
  IF to_regclass('public.client_onus') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON TABLE public.client_onus TO authenticated';
    EXECUTE 'DROP POLICY IF EXISTS realtime_select_client_onus ON public.client_onus';
    EXECUTE $policy$
      CREATE POLICY realtime_select_client_onus ON public.client_onus
      FOR SELECT TO authenticated
      USING (
        coalesce(auth.jwt() ->> 'app_role', '') = 'agent'
        AND EXISTS (
          SELECT 1
          FROM public.clients c
          WHERE c.id = client_onus.client_id
            AND c.organization_id::text = auth.jwt() ->> 'organization_id'
        )
      )
    $policy$;
  END IF;

  IF to_regclass('public.pon_incident_alerts') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT ON TABLE public.pon_incident_alerts TO authenticated';
    EXECUTE 'DROP POLICY IF EXISTS realtime_select_pon_incident_alerts ON public.pon_incident_alerts';
    EXECUTE $policy$
      CREATE POLICY realtime_select_pon_incident_alerts ON public.pon_incident_alerts
      FOR SELECT TO authenticated
      USING (
        coalesce(auth.jwt() ->> 'app_role', '') = 'agent'
        AND organization_id::text = auth.jwt() ->> 'organization_id'
      )
    $policy$;
  END IF;
END $$;
