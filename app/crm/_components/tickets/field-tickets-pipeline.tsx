"use client";

import type { FieldTicket } from "@/lib/field-tickets";
import { CRM_SURFACES } from "../../_lib/crm-theme";

const COLUMNS: Array<{
  id: FieldTicket["status"];
  label: string;
  tone: string;
}> = [
  { id: "open", label: "Abiertos", tone: "bg-blue-500" },
  { id: "scheduled", label: "Agendados", tone: "bg-amber-500" },
  { id: "done", label: "Cerrados", tone: "bg-emerald-500" },
  { id: "cancelled", label: "Cancelados", tone: "bg-slate-400" },
];

export const FieldTicketsPipeline = ({ tickets }: { tickets: FieldTicket[] }) => {
  const total = Math.max(tickets.length, 1);

  return (
    <section
      className="crm-page-body mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
      aria-label="Pipeline de tickets de campo">
      {COLUMNS.map((column) => {
        const count = tickets.filter((ticket) => ticket.status === column.id).length;
        const width = Math.round((count / total) * 100);
        return (
          <article
            key={column.id}
            className={`crm-card-lift rounded-2xl p-4 ${CRM_SURFACES.elevated}`}>
            <p className={`text-xs ${CRM_SURFACES.textMuted}`}>{column.label}</p>
            <p className={`mt-1 text-2xl font-semibold tracking-tight ${CRM_SURFACES.textPrimary}`}>
              {count.toLocaleString("es-VE")}
            </p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
              <div className={`crm-bar-fill h-full rounded-full ${column.tone}`} style={{ width: `${width}%` }} />
            </div>
          </article>
        );
      })}
    </section>
  );
};
