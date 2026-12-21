"use client";

import { CRM_SURFACES } from "../../_lib/crm-theme";
import type { DashboardMetrics } from "../../_lib/types";

const PipelineBar = ({
  label,
  value,
  total,
  tone,
}: {
  label: string;
  value: number;
  total: number;
  tone: string;
}) => {
  const width = total > 0 ? Math.max(6, Math.round((value / total) * 100)) : 0;
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <span className={CRM_SURFACES.textMuted}>{label}</span>
        <span className={`font-semibold ${CRM_SURFACES.textPrimary}`}>
          {value.toLocaleString("es-VE")}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
        <div className={`crm-bar-fill h-full rounded-full ${tone}`} style={{ width: `${width}%` }} />
      </div>
    </div>
  );
};

export const OpsPipeline = ({ metrics }: { metrics: DashboardMetrics | null }) => {
  const received = metrics?.received_conversations ?? 0;
  const resolved = metrics?.resolved_conversations ?? 0;
  const active = metrics?.active_conversations ?? 0;
  const tickets = metrics?.open_tickets ?? 0;
  const payments = metrics?.approved_payments ?? 0;
  const human = metrics?.human_conversations ?? 0;
  const bot = metrics?.bot_conversations ?? 0;
  const attentionTotal = Math.max(1, human + bot);

  return (
    <div className="space-y-4">
      <PipelineBar
        label="Conversaciones activas"
        value={active}
        total={Math.max(received, 1)}
        tone="bg-crm-accent"
      />
      <PipelineBar
        label="Conversaciones resueltas"
        value={resolved}
        total={Math.max(received, 1)}
        tone="bg-emerald-500"
      />
      <PipelineBar
        label="Tickets abiertos"
        value={tickets}
        total={Math.max(tickets + resolved, 1)}
        tone="bg-amber-500"
      />
      <PipelineBar
        label="Pagos aprobados"
        value={payments}
        total={Math.max(payments, received, 1)}
        tone="bg-violet-500"
      />
      <div className="grid grid-cols-2 gap-2 pt-1">
        <div className="rounded-xl bg-black/[0.03] p-3 dark:bg-white/[0.04]">
          <p className={`text-[11px] ${CRM_SURFACES.textMuted}`}>Atención humana</p>
          <p className={`mt-1 text-lg font-semibold tracking-tight ${CRM_SURFACES.textPrimary}`}>
            {Math.round((human / attentionTotal) * 100)}%
          </p>
        </div>
        <div className="rounded-xl bg-black/[0.03] p-3 dark:bg-white/[0.04]">
          <p className={`text-[11px] ${CRM_SURFACES.textMuted}`}>Atención IA</p>
          <p className={`mt-1 text-lg font-semibold tracking-tight ${CRM_SURFACES.textPrimary}`}>
            {Math.round((bot / attentionTotal) * 100)}%
          </p>
        </div>
      </div>
    </div>
  );
};
