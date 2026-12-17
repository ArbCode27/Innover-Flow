import type { NextRequest } from "next/server";
import {
  CrmAuthError,
  getCrmAuthContext,
  type CrmAuthContext,
} from "@/app/api/crm/_lib/crm-auth-context";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";

const SUPPORT_BLOCK =
  "Los asesores de Soporte Técnico no están autorizados para procesar pagos. La aprobación o rechazo financiero corresponde al departamento de Cobranzas y Administradores.";

export const assertCrmPaymentReviewer = async (request: NextRequest) => {
  const context = await getCrmAuthContext(request);
  const supabase = getSupabaseAdmin();
  const { data: agent, error } = await supabase
    .from("agents")
    .select("id, status, role, department")
    .eq("id", context.agentId)
    .eq("organization_id", context.organizationId)
    .maybeSingle<{
      id: number;
      status: string | null;
      role: string | null;
      department: string | null;
    }>();

  if (error || !agent) {
    throw new CrmAuthError("El agente no existe o no tiene permisos", 403);
  }
  if (agent.status === "inactive") {
    throw new CrmAuthError("El agente está inactivo y no puede procesar pagos", 403);
  }
  if (agent.role !== "admin" && agent.department === "soporte") {
    throw new CrmAuthError(SUPPORT_BLOCK, 403);
  }

  return { context: context satisfies CrmAuthContext, supabase, agent };
};
