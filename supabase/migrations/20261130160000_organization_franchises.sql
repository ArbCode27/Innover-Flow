-- Organización principal y franquicias.
-- Cada franquicia es una organización con sus propios datos.
-- La principal se reconoce porque parent_organization_id es nulo.

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS parent_organization_id uuid REFERENCES public.organizations(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS sae_franchise_name text;

COMMENT ON COLUMN public.organizations.parent_organization_id IS
  'Organización principal de esta franquicia. Nulo en la organización principal.';
COMMENT ON COLUMN public.organizations.sae_franchise_name IS
  'Nombre SAE (franquiciaNombre) de esta franquicia. La importación queda fija a este valor.';

CREATE INDEX IF NOT EXISTS organizations_parent_idx
  ON public.organizations (parent_organization_id)
  WHERE parent_organization_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS organizations_parent_franchise_unique
  ON public.organizations (parent_organization_id, lower(btrim(sae_franchise_name)))
  WHERE parent_organization_id IS NOT NULL
    AND btrim(coalesce(sae_franchise_name, '')) <> '';

CREATE OR REPLACE FUNCTION public.organizations_guard_franchise_parent()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  parent_is_franchise boolean;
BEGIN
  IF NEW.parent_organization_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.id IS NOT NULL AND NEW.parent_organization_id = NEW.id THEN
    RAISE EXCEPTION 'Una organización no puede ser su propia franquicia';
  END IF;
  SELECT parent_organization_id IS NOT NULL
    INTO parent_is_franchise
  FROM public.organizations
  WHERE id = NEW.parent_organization_id;
  IF parent_is_franchise IS NULL THEN
    RAISE EXCEPTION 'La organización principal no existe';
  END IF;
  IF parent_is_franchise THEN
    RAISE EXCEPTION 'Una franquicia no puede tener franquicias hijas';
  END IF;
  IF btrim(coalesce(NEW.sae_franchise_name, '')) = '' THEN
    RAISE EXCEPTION 'La franquicia necesita el nombre que usa SAE';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS organizations_guard_franchise_parent ON public.organizations;
CREATE TRIGGER organizations_guard_franchise_parent
  BEFORE INSERT OR UPDATE OF parent_organization_id, sae_franchise_name
  ON public.organizations
  FOR EACH ROW
  EXECUTE FUNCTION public.organizations_guard_franchise_parent();

-- Reparte los clientes que ya tienen franquicia a una organización hija.
DO $$
DECLARE
  parent_row record;
  franchise_name text;
  child_id uuid;
  child_slug text;
  client_ids bigint[];
  conversation_ids bigint[];
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'clients'
      AND column_name = 'franquicia'
  ) THEN
    RETURN;
  END IF;

  FOR parent_row IN
    SELECT id, slug, timezone, currency
    FROM public.organizations
    WHERE parent_organization_id IS NULL
  LOOP
    FOR franchise_name IN
      SELECT DISTINCT btrim(franquicia)
      FROM public.clients
      WHERE organization_id = parent_row.id
        AND btrim(coalesce(franquicia, '')) <> ''
    LOOP
      SELECT id INTO child_id
      FROM public.organizations
      WHERE parent_organization_id = parent_row.id
        AND lower(btrim(sae_franchise_name)) = lower(franchise_name)
      LIMIT 1;

      IF child_id IS NULL THEN
        child_slug := left(
          regexp_replace(lower(parent_row.slug || '-' || franchise_name), '[^a-z0-9]+', '-', 'g'),
          70
        );
        child_slug := trim(both '-' FROM child_slug);
        IF child_slug = '' THEN
          child_slug := 'franquicia';
        END IF;
        WHILE EXISTS (SELECT 1 FROM public.organizations WHERE slug = child_slug) LOOP
          child_slug := left(child_slug, 60) || '-' || substr(md5(random()::text), 1, 4);
        END LOOP;

        INSERT INTO public.organizations (
          name,
          slug,
          timezone,
          currency,
          status,
          parent_organization_id,
          sae_franchise_name
        )
        VALUES (
          franchise_name,
          child_slug,
          parent_row.timezone,
          parent_row.currency,
          'active',
          parent_row.id,
          franchise_name
        )
        RETURNING id INTO child_id;

        INSERT INTO public.organization_members (organization_id, agent_id, role, status)
        SELECT child_id, agent_id, role, status
        FROM public.organization_members
        WHERE organization_id = parent_row.id
          AND role IN ('owner', 'admin')
          AND status = 'active'
        ON CONFLICT (organization_id, agent_id) DO NOTHING;
      END IF;

      SELECT array_agg(id) INTO client_ids
      FROM public.clients
      WHERE organization_id = parent_row.id
        AND lower(btrim(franquicia)) = lower(franchise_name);

      IF client_ids IS NULL THEN
        CONTINUE;
      END IF;

      SELECT array_agg(id) INTO conversation_ids
      FROM public.conversations
      WHERE client_id = ANY(client_ids);

      IF conversation_ids IS NOT NULL THEN
        UPDATE public.messages
        SET organization_id = child_id
        WHERE conversation_id = ANY(conversation_ids);

        IF to_regclass('public.conversation_assignments') IS NOT NULL THEN
          UPDATE public.conversation_assignments
          SET organization_id = child_id
          WHERE conversation_id = ANY(conversation_ids);
        END IF;

        UPDATE public.conversations
        SET organization_id = child_id
        WHERE id = ANY(conversation_ids);
      END IF;

      UPDATE public.tickets
      SET organization_id = child_id
      WHERE client_id = ANY(client_ids);

      UPDATE public.crm_payments
      SET organization_id = child_id
      WHERE client_id = ANY(client_ids);

      UPDATE public.field_tickets
      SET organization_id = child_id
      WHERE crm_client_id = ANY(client_ids);

      UPDATE public.clients
      SET organization_id = child_id,
          franquicia = franchise_name
      WHERE id = ANY(client_ids);
    END LOOP;
  END LOOP;
END;
$$;
