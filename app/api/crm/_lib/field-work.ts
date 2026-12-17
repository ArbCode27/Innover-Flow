import type { SupabaseClient } from "@supabase/supabase-js";
import { mapFieldTicketRow, type FieldTicket } from "@/lib/field-tickets";
import {
  compareWorkItems,
  fieldTicketToWorkItem,
  type FieldWorkItem,
  type WorkScope,
} from "@/lib/installation-orders";
import { listPendingTicketsForEmployee } from "./field-tickets";
import { listInstallationOrdersForEmployee } from "./installation-orders";

const DONE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const listDoneTicketsForEmployee = async (
  supabase: SupabaseClient,
  organizationId: string,
  employeeId: string,
): Promise<FieldTicket[]> => {
  const since = new Date(Date.now() - DONE_WINDOW_MS).toISOString();
  const { data, error } = await supabase
    .from("field_tickets")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("employee_id", employeeId)
    .eq("status", "done")
    .gte("closed_at", since);
  if (error) throw error;
  return (data || []).map((row) => mapFieldTicketRow(row));
};

export const listWorkForEmployee = async (
  supabase: SupabaseClient,
  organizationId: string,
  input: {
    employeeId: string;
    phone?: string | null;
    scope?: WorkScope;
  },
): Promise<{ tickets: FieldTicket[]; items: FieldWorkItem[] }> => {
  const scope = input.scope || "pending";
  const [tickets, installations] = await Promise.all([
    scope === "done"
      ? listDoneTicketsForEmployee(supabase, organizationId, input.employeeId)
      : listPendingTicketsForEmployee(supabase, organizationId, input.employeeId),
    listInstallationOrdersForEmployee(supabase, organizationId, {
      employeeId: input.employeeId,
      phone: input.phone,
      scope,
    }),
  ]);
  return {
    tickets,
    items: [...tickets.map(fieldTicketToWorkItem), ...installations].sort(compareWorkItems),
  };
};
