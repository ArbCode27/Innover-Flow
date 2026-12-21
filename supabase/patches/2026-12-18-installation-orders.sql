-- Crea las tablas de órdenes de instalación si aún no existen en el proyecto.
-- Ejecutar en el SQL Editor de Supabase del CRM.

CREATE SEQUENCE IF NOT EXISTS public.crm_installation_orders_public_id_seq
  START WITH 5000 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS public.crm_installation_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  public_id integer NOT NULL UNIQUE,
  contact_name text NOT NULL,
  contact_phone text,
  contact_phone_last10 text,
  contact_document text,
  contact_email text,
  crm_client_id bigint REFERENCES public.clients(id) ON DELETE SET NULL,
  conversation_id bigint REFERENCES public.conversations(id) ON DELETE SET NULL,
  address_text text NOT NULL,
  maps_url text,
  latitude numeric,
  longitude numeric,
  city text,
  neighborhood text,
  title text NOT NULL DEFAULT 'Instalación nueva',
  description text,
  notes text,
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'scheduled', 'done', 'cancelled')),
  employee_id text,
  employee_name text,
  employee_phone text,
  employee_phone_last10 text,
  employee_document text,
  employee_document_digits text,
  window_start timestamptz,
  window_end timestamptz,
  closed_at timestamptz,
  resolution_notes text,
  resolution_observation text,
  resolution_solution text,
  created_by integer REFERENCES public.agents(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_installation_orders_title_len CHECK (char_length(title) <= 100)
);

CREATE INDEX IF NOT EXISTS crm_installation_orders_org_status_created_idx
  ON public.crm_installation_orders (organization_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS crm_installation_orders_employee_open_idx
  ON public.crm_installation_orders (organization_id, employee_id, status)
  WHERE employee_id IS NOT NULL AND status IN ('open', 'scheduled');
CREATE INDEX IF NOT EXISTS crm_installation_orders_employee_phone_open_idx
  ON public.crm_installation_orders (organization_id, employee_phone_last10)
  WHERE employee_phone_last10 IS NOT NULL
    AND employee_id IS NOT NULL
    AND status IN ('open', 'scheduled');
CREATE INDEX IF NOT EXISTS crm_installation_orders_contact_phone_idx
  ON public.crm_installation_orders (organization_id, contact_phone_last10)
  WHERE contact_phone_last10 IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_installation_orders_client_idx
  ON public.crm_installation_orders (organization_id, crm_client_id)
  WHERE crm_client_id IS NOT NULL;
ALTER TABLE public.crm_installation_orders REPLICA IDENTITY FULL;

CREATE TABLE IF NOT EXISTS public.crm_installation_order_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  installation_order_id uuid NOT NULL REFERENCES public.crm_installation_orders(id) ON DELETE CASCADE,
  media_url text NOT NULL,
  media_kind text NOT NULL DEFAULT 'facade' CHECK (media_kind IN ('facade', 'other')),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_installation_order_media_order_idx
  ON public.crm_installation_order_media (installation_order_id, sort_order);

CREATE OR REPLACE FUNCTION public.crm_installation_orders_before_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.public_id IS NULL OR NEW.public_id <= 0 THEN
    NEW.public_id := nextval('public.crm_installation_orders_public_id_seq');
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS crm_installation_orders_before_insert ON public.crm_installation_orders;
CREATE TRIGGER crm_installation_orders_before_insert
BEFORE INSERT ON public.crm_installation_orders
FOR EACH ROW EXECUTE FUNCTION public.crm_installation_orders_before_insert();

CREATE OR REPLACE FUNCTION public.crm_installation_orders_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS crm_installation_orders_touch_updated_at ON public.crm_installation_orders;
CREATE TRIGGER crm_installation_orders_touch_updated_at
BEFORE UPDATE ON public.crm_installation_orders
FOR EACH ROW EXECUTE FUNCTION public.crm_installation_orders_touch_updated_at();

CREATE OR REPLACE FUNCTION public.crm_installation_orders_next_public_id()
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT nextval('public.crm_installation_orders_public_id_seq')::integer;
$$;

REVOKE ALL ON FUNCTION public.crm_installation_orders_next_public_id() FROM public;
GRANT EXECUTE ON FUNCTION public.crm_installation_orders_next_public_id() TO service_role;

CREATE OR REPLACE FUNCTION public.replace_installation_order_media(
  p_order_id uuid,
  p_organization_id uuid,
  p_items jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.crm_installation_orders
    WHERE id = p_order_id
      AND organization_id = p_organization_id
  ) THEN
    RAISE EXCEPTION 'order_not_found';
  END IF;

  DELETE FROM public.crm_installation_order_media
  WHERE installation_order_id = p_order_id;

  INSERT INTO public.crm_installation_order_media (
    installation_order_id,
    media_url,
    media_kind,
    sort_order
  )
  SELECT
    p_order_id,
    item->>'mediaUrl',
    CASE
      WHEN item->>'mediaKind' = 'other' THEN 'other'
      ELSE 'facade'
    END,
    COALESCE((item->>'sortOrder')::integer, 0)
  FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) AS item
  WHERE COALESCE(item->>'mediaUrl', '') <> '';
END;
$$;

REVOKE ALL ON FUNCTION public.replace_installation_order_media(uuid, uuid, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.replace_installation_order_media(uuid, uuid, jsonb) TO service_role;

DO $$
DECLARE
  t text;
  installation_tables text[] := ARRAY[
    'crm_installation_orders',
    'crm_installation_order_media'
  ];
BEGIN
  FOREACH t IN ARRAY installation_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS service_role_all ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY service_role_all ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
      t
    );
  END LOOP;
END $$;

DROP POLICY IF EXISTS realtime_select_installation_orders ON public.crm_installation_orders;
CREATE POLICY realtime_select_installation_orders ON public.crm_installation_orders
FOR SELECT TO authenticated
USING (
  coalesce(auth.jwt() ->> 'app_role', '') = 'agent'
  AND organization_id::text = auth.jwt() ->> 'organization_id'
);

GRANT ALL ON TABLE public.crm_installation_orders TO service_role;
GRANT ALL ON TABLE public.crm_installation_order_media TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.crm_installation_orders_public_id_seq TO service_role;

DO $$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.crm_installation_orders;
  EXCEPTION
    WHEN duplicate_object THEN NULL;
  END;
END $$;

NOTIFY pgrst, 'reload schema';
