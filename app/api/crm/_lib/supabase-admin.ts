import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const STATELESS_AUTH_OPTIONS = {
  auth: { persistSession: false, autoRefreshToken: false },
} as const;

export const getSupabaseAdmin = (): SupabaseClient => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error("Supabase admin credentials are not configured");
  }

  return createClient(url, serviceRoleKey, STATELESS_AUTH_OPTIONS);
};

/**
 * Cliente aislado solo para verificar credenciales con signInWithPassword.
 * signInWithPassword guarda la sesión del usuario en el cliente y las siguientes
 * consultas dejan de usar el service role (quedan sujetas a RLS). Por eso nunca
 * debe reutilizarse para leer o escribir datos.
 */
export const getSupabaseAuthVerifier = (): SupabaseClient => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error("Supabase auth credentials are not configured");
  }

  return createClient(url, key, STATELESS_AUTH_OPTIONS);
};
