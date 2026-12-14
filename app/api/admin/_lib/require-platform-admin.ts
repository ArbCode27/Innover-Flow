import type { NextRequest } from "next/server";
import {
  CrmAuthError,
  getCrmAuthContext,
  type CrmAuthContext,
} from "@/app/api/crm/_lib/crm-auth-context";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";

const platformAdminEmails = () =>
  (process.env.PLATFORM_ADMIN_EMAILS || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

export const requirePlatformAdmin = async (
  request: NextRequest,
): Promise<CrmAuthContext> => {
  const context = await getCrmAuthContext(request);
  const supabase = getSupabaseAdmin();
  const { data: agent, error } = await supabase
    .from("agents")
    .select("email")
    .eq("id", context.agentId)
    .maybeSingle();

  if (error || !agent?.email) {
    throw new CrmAuthError("No se pudo verificar el acceso de plataforma", 403);
  }

  const { data: row, error: adminError } = await supabase
    .from("platform_admins")
    .select("agent_id")
    .eq("agent_id", context.agentId)
    .maybeSingle();

  if (adminError) throw adminError;

  const allowed = platformAdminEmails().includes(String(agent.email).toLowerCase());
  if (!row && !allowed) {
    throw new CrmAuthError("Esta consola es solo para el equipo de Innover", 403);
  }

  if (!row && allowed) {
    const { error: insertError } = await supabase
      .from("platform_admins")
      .upsert({ agent_id: context.agentId });
    if (insertError) throw insertError;
  }

  return context;
};
