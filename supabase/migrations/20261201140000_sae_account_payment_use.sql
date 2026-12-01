-- Cómo se publica cada cuenta importada de SAE en los datos de pago de la app.

ALTER TABLE public.organization_sae_accounts
  ADD COLUMN IF NOT EXISTS app_method text,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS document text,
  ADD COLUMN IF NOT EXISTS holder_name text,
  ADD COLUMN IF NOT EXISTS notes text;

ALTER TABLE public.organization_sae_accounts
  DROP CONSTRAINT IF EXISTS organization_sae_accounts_app_method_check;

ALTER TABLE public.organization_sae_accounts
  ADD CONSTRAINT organization_sae_accounts_app_method_check
  CHECK (app_method IS NULL OR app_method IN ('pago_movil', 'transferencia'));

COMMENT ON COLUMN public.organization_sae_accounts.app_method IS
  'Uso en la app: pago_movil o transferencia. NULL = importada, pero no publicada.';
COMMENT ON COLUMN public.organization_sae_accounts.phone IS
  'Teléfono de pago móvil. SAE no lo trae; lo completa el administrador.';
COMMENT ON COLUMN public.organization_sae_accounts.document IS
  'Cédula o RIF que ve el cliente al pagar.';
COMMENT ON COLUMN public.organization_sae_accounts.holder_name IS
  'Titular que ve el cliente al pagar.';
