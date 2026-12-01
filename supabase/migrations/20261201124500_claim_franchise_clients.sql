-- Pasa a la franquicia los clientes que ya estaban en la principal
-- con el mismo nombre SAE, junto con su historial.
-- Si la hija ya tiene la misma persona, el historial se une a esa ficha.

CREATE OR REPLACE FUNCTION public.franchise_name_key(value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT lower(btrim(coalesce(value, '')));
$$;

COMMENT ON FUNCTION public.franchise_name_key(text) IS
  'Clave de franquicia: ignora espacios y mayúsculas, conserva los acentos.';

CREATE OR REPLACE FUNCTION public.claim_franchise_clients(
  parent_id uuid,
  child_id uuid,
  franchise_name text
)
RETURNS TABLE (moved integer, merged integer, skipped integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  wanted text := public.franchise_name_key(franchise_name);
  canonical text := btrim(coalesce(franchise_name, ''));
  parent_ids bigint[] := '{}';
  child_ids bigint[] := '{}';
  actions text[] := '{}';
BEGIN
  IF parent_id IS NULL OR child_id IS NULL OR wanted = '' THEN
    moved := 0;
    merged := 0;
    skipped := 0;
    RETURN NEXT;
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.organizations
    WHERE id = child_id
      AND parent_organization_id = parent_id
  ) THEN
    RAISE EXCEPTION 'La franquicia no pertenece a esta organización';
  END IF;

  PERFORM 1
  FROM public.organizations
  WHERE id = child_id
  FOR UPDATE;

  PERFORM 1
  FROM public.clients
  WHERE organization_id = parent_id
    AND public.franchise_name_key(franquicia) = wanted
  FOR UPDATE;

  PERFORM 1
  FROM public.clients
  WHERE organization_id = child_id
  FOR UPDATE;

  SELECT
    coalesce(array_agg(grouped.parent_client_id ORDER BY grouped.parent_client_id), '{}'::bigint[]),
    coalesce(array_agg(grouped.child_client_id ORDER BY grouped.parent_client_id), '{}'::bigint[]),
    coalesce(array_agg(grouped.action ORDER BY grouped.parent_client_id), '{}'::text[])
  INTO parent_ids, child_ids, actions
  FROM (
    SELECT
      parent_client.id AS parent_client_id,
      CASE
        WHEN count(DISTINCT child_client.id) = 1 THEN min(child_client.id)
        ELSE NULL
      END AS child_client_id,
      CASE
        WHEN count(DISTINCT child_client.id) > 1 THEN 'skip'
        WHEN count(DISTINCT child_client.id) = 1 THEN 'merge'
        ELSE 'move'
      END AS action
    FROM public.clients AS parent_client
    LEFT JOIN public.clients AS child_client
      ON child_client.organization_id = child_id
     AND (
       (parent_client.cedula IS NOT NULL AND child_client.cedula = parent_client.cedula)
       OR (parent_client.wispro_id IS NOT NULL AND child_client.wispro_id = parent_client.wispro_id)
       OR (
         parent_client.sae_abonado_id IS NOT NULL
         AND child_client.sae_abonado_id = parent_client.sae_abonado_id
       )
     )
    WHERE parent_client.organization_id = parent_id
      AND public.franchise_name_key(parent_client.franquicia) = wanted
    GROUP BY parent_client.id
  ) AS grouped;

  IF parent_ids = '{}'::bigint[] THEN
    moved := 0;
    merged := 0;
    skipped := 0;
    RETURN NEXT;
    RETURN;
  END IF;

  IF to_regclass('public.messages') IS NOT NULL THEN
    UPDATE public.messages AS message
    SET organization_id = child_id
    FROM public.conversations AS conversation
    JOIN unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
      ON mapped.parent_client_id = conversation.client_id
    WHERE message.conversation_id = conversation.id
      AND mapped.action <> 'skip';
  END IF;

  IF to_regclass('public.conversation_assignments') IS NOT NULL THEN
    UPDATE public.conversation_assignments AS assignment
    SET organization_id = child_id
    FROM public.conversations AS conversation
    JOIN unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
      ON mapped.parent_client_id = conversation.client_id
    WHERE assignment.conversation_id = conversation.id
      AND mapped.action <> 'skip';
  END IF;

  IF to_regclass('public.conversation_events') IS NOT NULL THEN
    UPDATE public.conversation_events AS event
    SET organization_id = child_id
    FROM public.conversations AS conversation
    JOIN unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
      ON mapped.parent_client_id = conversation.client_id
    WHERE event.conversation_id = conversation.id
      AND mapped.action <> 'skip';
  END IF;

  IF to_regclass('public.ai_runs') IS NOT NULL THEN
    UPDATE public.ai_runs AS run
    SET organization_id = child_id
    FROM public.conversations AS conversation
    JOIN unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
      ON mapped.parent_client_id = conversation.client_id
    WHERE run.conversation_id = conversation.id
      AND mapped.action <> 'skip';
  END IF;

  IF to_regclass('public.ai_tool_invocations') IS NOT NULL THEN
    UPDATE public.ai_tool_invocations AS invocation
    SET organization_id = child_id
    FROM public.conversations AS conversation
    JOIN unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
      ON mapped.parent_client_id = conversation.client_id
    WHERE invocation.conversation_id = conversation.id
      AND mapped.action <> 'skip';
  END IF;

  UPDATE public.conversations AS conversation
  SET
    technician_id = CASE
      WHEN conversation.status IN ('abierto', 'proceso')
       AND conversation.technician_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1
         FROM public.technicians AS technician
         WHERE technician.id = conversation.technician_id
           AND technician.organization_id = child_id
       )
      THEN NULL
      ELSE conversation.technician_id
    END,
    label_ids = '{}'::integer[],
    organization_id = child_id,
    client_id = COALESCE(mapped.child_client_id, conversation.client_id)
  FROM unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
  WHERE conversation.client_id = mapped.parent_client_id
    AND mapped.action <> 'skip';

  IF to_regclass('public.history_messages') IS NOT NULL
     AND to_regclass('public.conversation_history') IS NOT NULL THEN
    UPDATE public.history_messages AS message
    SET organization_id = child_id
    FROM public.conversation_history AS history
    JOIN unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
      ON mapped.parent_client_id = history.client_id
    WHERE message.history_id = history.id
      AND mapped.action <> 'skip';
  END IF;

  IF to_regclass('public.conversation_history') IS NOT NULL THEN
    UPDATE public.conversation_history AS history
    SET
      organization_id = child_id,
      client_id = COALESCE(mapped.child_client_id, history.client_id)
    FROM unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
    WHERE history.client_id = mapped.parent_client_id
      AND mapped.action <> 'skip';
  END IF;

  UPDATE public.tickets AS ticket
  SET
    organization_id = child_id,
    client_id = COALESCE(mapped.child_client_id, ticket.client_id)
  FROM unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
  WHERE ticket.client_id = mapped.parent_client_id
    AND mapped.action <> 'skip';

  UPDATE public.crm_payments AS payment
  SET
    organization_id = child_id,
    client_id = COALESCE(mapped.child_client_id, payment.client_id)
  FROM unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
  WHERE payment.client_id = mapped.parent_client_id
    AND mapped.action <> 'skip';

  UPDATE public.field_tickets AS ticket
  SET
    organization_id = child_id,
    crm_client_id = COALESCE(mapped.child_client_id, ticket.crm_client_id),
    employee_id = CASE
      WHEN ticket.status IN ('open', 'scheduled') AND NOT EXISTS (
        SELECT 1
        FROM public.technicians AS technician
        WHERE technician.organization_id = child_id
          AND technician.source_employee_id = ticket.employee_id
      ) THEN NULL
      ELSE ticket.employee_id
    END,
    employee_name = CASE
      WHEN ticket.status IN ('open', 'scheduled') AND NOT EXISTS (
        SELECT 1
        FROM public.technicians AS technician
        WHERE technician.organization_id = child_id
          AND technician.source_employee_id = ticket.employee_id
      ) THEN NULL
      ELSE ticket.employee_name
    END,
    employee_phone = CASE
      WHEN ticket.status IN ('open', 'scheduled') AND NOT EXISTS (
        SELECT 1
        FROM public.technicians AS technician
        WHERE technician.organization_id = child_id
          AND technician.source_employee_id = ticket.employee_id
      ) THEN NULL
      ELSE ticket.employee_phone
    END,
    employee_document = CASE
      WHEN ticket.status IN ('open', 'scheduled') AND NOT EXISTS (
        SELECT 1
        FROM public.technicians AS technician
        WHERE technician.organization_id = child_id
          AND technician.source_employee_id = ticket.employee_id
      ) THEN NULL
      ELSE ticket.employee_document
    END,
    category_id = (
      SELECT child_category.id
      FROM public.ticket_categories AS parent_category
      JOIN public.ticket_categories AS child_category
        ON child_category.organization_id = child_id
       AND child_category.slug = parent_category.slug
      WHERE parent_category.id = ticket.category_id
      LIMIT 1
    )
  FROM unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
  WHERE ticket.crm_client_id = mapped.parent_client_id
    AND mapped.action <> 'skip';

  IF to_regclass('public.app_devices') IS NOT NULL THEN
    DELETE FROM public.app_devices AS device
    WHERE EXISTS (
      SELECT 1
      FROM unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
      JOIN unnest(parent_ids, child_ids, actions) AS other_map(parent_client_id, child_client_id, action)
        ON COALESCE(mapped.child_client_id, mapped.parent_client_id)
         = COALESCE(other_map.child_client_id, other_map.parent_client_id)
      JOIN public.app_devices AS other
        ON other.client_id = other_map.parent_client_id
      WHERE device.client_id = mapped.parent_client_id
        AND mapped.action <> 'skip'
        AND other_map.action <> 'skip'
        AND other.id < device.id
        AND other.push_token = device.push_token
    );

    DELETE FROM public.app_devices AS device
    WHERE EXISTS (
      SELECT 1
      FROM unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
      JOIN public.app_devices AS existing
        ON existing.id <> device.id
       AND existing.push_token = device.push_token
       AND (
         existing.organization_id = child_id
         OR existing.client_id = mapped.child_client_id
       )
      WHERE device.client_id = mapped.parent_client_id
        AND mapped.action <> 'skip'
    );

    UPDATE public.app_devices AS device
    SET
      organization_id = child_id,
      client_id = COALESCE(mapped.child_client_id, device.client_id)
    FROM unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
    WHERE device.client_id = mapped.parent_client_id
      AND mapped.action <> 'skip';
  END IF;

  IF to_regclass('public.client_onus') IS NOT NULL THEN
    DELETE FROM public.client_onus AS onu
    WHERE EXISTS (
      SELECT 1
      FROM unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
      JOIN unnest(parent_ids, child_ids, actions) AS other_map(parent_client_id, child_client_id, action)
        ON COALESCE(mapped.child_client_id, mapped.parent_client_id)
         = COALESCE(other_map.child_client_id, other_map.parent_client_id)
      JOIN public.client_onus AS other
        ON other.client_id = other_map.parent_client_id
      WHERE onu.client_id = mapped.parent_client_id
        AND mapped.action <> 'skip'
        AND other_map.action <> 'skip'
        AND other.id < onu.id
        AND other.onu_external_id = onu.onu_external_id
    );

    DELETE FROM public.client_onus AS onu
    WHERE EXISTS (
      SELECT 1
      FROM unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
      JOIN public.client_onus AS existing
        ON existing.id <> onu.id
       AND existing.onu_external_id = onu.onu_external_id
       AND (
         existing.organization_id = child_id
         OR existing.client_id = mapped.child_client_id
       )
      WHERE onu.client_id = mapped.parent_client_id
        AND mapped.action <> 'skip'
    );

    UPDATE public.client_onus AS onu
    SET
      organization_id = child_id,
      client_id = COALESCE(mapped.child_client_id, onu.client_id)
    FROM unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
    WHERE onu.client_id = mapped.parent_client_id
      AND mapped.action <> 'skip';
  END IF;

  UPDATE public.clients AS client
  SET
    organization_id = child_id,
    franquicia = canonical
  FROM unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
  WHERE client.id = mapped.parent_client_id
    AND mapped.action = 'move';

  UPDATE public.clients AS client
  SET franquicia = canonical
  WHERE client.organization_id = child_id
    AND client.id IN (
      SELECT DISTINCT mapped.child_client_id
      FROM unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
      WHERE mapped.action = 'merge'
        AND mapped.child_client_id IS NOT NULL
    );

  DELETE FROM public.clients AS client
  USING unnest(parent_ids, child_ids, actions) AS mapped(parent_client_id, child_client_id, action)
  WHERE client.id = mapped.parent_client_id
    AND mapped.action = 'merge';

  moved := (SELECT count(*)::integer FROM unnest(actions) AS item WHERE item = 'move');
  merged := (SELECT count(*)::integer FROM unnest(actions) AS item WHERE item = 'merge');
  skipped := (SELECT count(*)::integer FROM unnest(actions) AS item WHERE item = 'skip');
  RETURN NEXT;
  RETURN;
END;
$$;

COMMENT ON FUNCTION public.claim_franchise_clients(uuid, uuid, text) IS
  'Mueve a la franquicia los clientes de la principal con ese nombre SAE, o une el historial si la ficha ya existe.';

REVOKE ALL ON FUNCTION public.franchise_name_key(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_franchise_clients(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_franchise_clients(uuid, uuid, text) TO service_role;

-- Reclama el padrón que quedó en la principal después de crear las franquicias.
DO $$
DECLARE
  franchise_row record;
BEGIN
  IF to_regclass('public.clients') IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'clients'
      AND column_name = 'franquicia'
  ) THEN
    RETURN;
  END IF;

  FOR franchise_row IN
    SELECT id, parent_organization_id, sae_franchise_name
    FROM public.organizations
    WHERE parent_organization_id IS NOT NULL
      AND btrim(coalesce(sae_franchise_name, '')) <> ''
  LOOP
    PERFORM public.claim_franchise_clients(
      franchise_row.parent_organization_id,
      franchise_row.id,
      franchise_row.sae_franchise_name
    );
  END LOOP;
END;
$$;
