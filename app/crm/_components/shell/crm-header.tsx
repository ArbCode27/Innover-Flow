"use client";

import { Bell, Search } from "lucide-react";
import { CRM_NAV_ITEMS } from "../../_lib/constants";
import { CRM_FOCUS_RING, CRM_PANEL, CRM_SURFACES } from "../../_lib/crm-theme";
import type { Agent, CrmView, Organization } from "../../_lib/types";
import { AvatarInitials } from "../shared/avatar-initials";
import { CrmButton } from "../shared/crm-button";
import { CrmThemeToggle } from "./crm-theme-toggle";

interface CrmHeaderProps {
  agent: Agent;
  organization: Organization | null;
  activeView: CrmView;
  unreadCount?: number;
  assignedCount?: number;
  hiddenOnMobile?: boolean;
  onOpenSearch: () => void;
  onOpenNotifications: () => void;
}

export const CrmHeader = ({
  agent,
  organization,
  activeView,
  unreadCount = 0,
  assignedCount = 0,
  hiddenOnMobile = false,
  onOpenSearch,
  onOpenNotifications,
}: CrmHeaderProps) => {
  const currentLabel =
    CRM_NAV_ITEMS.find((item) => item.id === activeView)?.label || "CRM";
  const alertCount = unreadCount + assignedCount;

  return (
    <header
      className={`mb-2 flex h-14 shrink-0 items-center gap-3 px-3 md:mb-3 md:px-4 ${CRM_PANEL} ${
        hiddenOnMobile ? "hidden md:flex" : "flex"
      }`}>
      <nav aria-label="Miga de pan" className="min-w-0 flex-1">
        <ol className="flex min-w-0 items-center gap-2 text-sm">
          <li className={`truncate ${CRM_SURFACES.textMuted}`}>
            {organization?.name || "Organización"}
          </li>
          <li className={CRM_SURFACES.textMuted} aria-hidden="true">
            /
          </li>
          <li className={`truncate font-semibold tracking-tight ${CRM_SURFACES.textPrimary}`}>
            {currentLabel}
          </li>
        </ol>
      </nav>

      <button
        type="button"
        onClick={onOpenSearch}
        className={`hidden h-9 min-w-56 items-center gap-2 rounded-2xl border px-3 text-sm md:flex ${CRM_SURFACES.border} ${CRM_SURFACES.input} ${CRM_SURFACES.textMuted} ${CRM_FOCUS_RING}`}>
        <Search className="size-4" aria-hidden="true" />
        <span className="flex-1 text-left">Buscar...</span>
        <kbd className="rounded-md border border-black/10 bg-white/70 px-1.5 py-0.5 text-[10px] font-medium dark:border-white/10 dark:bg-white/5">
          Ctrl K
        </kbd>
      </button>

      <CrmButton
        type="button"
        variant="ghost"
        size="icon"
        className="size-9 md:hidden"
        onClick={onOpenSearch}
        aria-label="Abrir búsqueda">
        <Search className="size-4" />
      </CrmButton>

      <CrmButton
        type="button"
        variant="ghost"
        size="icon"
        className="relative size-9"
        onClick={onOpenNotifications}
        aria-label={
          alertCount
            ? `Abrir monitoreo, ${alertCount} avisos pendientes`
            : "Abrir monitoreo"
        }>
        <Bell className="size-4" />
        {alertCount > 0 ? (
          <span className="crm-pulse-dot absolute right-1.5 top-1.5 size-2 rounded-full bg-crm-accent" />
        ) : null}
      </CrmButton>

      <CrmThemeToggle className="size-9" />

      <div className="hidden items-center gap-2 sm:flex">
        <AvatarInitials
          name={agent.name}
          initials={agent.initials}
          color={agent.avatar_color}
          bg={agent.avatar_bg}
          size="sm"
        />
        <div className="min-w-0">
          <p className={`truncate text-xs font-medium ${CRM_SURFACES.textPrimary}`}>
            {agent.name}
          </p>
          <p className={`truncate text-[11px] ${CRM_SURFACES.textMuted}`}>
            {agent.status === "online"
              ? "En línea"
              : agent.status === "busy"
                ? "Ocupado"
                : "Desconectado"}
          </p>
        </div>
      </div>
    </header>
  );
};
