"use client";

import type { LucideIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { CrmView } from "../../_lib/types";
import { CRM_FOCUS_RING } from "../../_lib/crm-theme";
import { CRM_EASE } from "../shared/crm-motion";

interface CrmNavItemProps {
  icon: LucideIcon;
  label: string;
  view: CrmView;
  isActive: boolean;
  collapsed?: boolean;
  badgeCount?: number;
  onSelect: (view: CrmView) => void;
}

export const CrmNavItem = ({
  icon: Icon,
  label,
  view,
  isActive,
  collapsed = false,
  badgeCount = 0,
  onSelect,
}: CrmNavItemProps) => {
  const reduceMotion = useReducedMotion();

  const button = (
    <button
      type="button"
      onClick={() => onSelect(view)}
      aria-label={label}
      aria-current={isActive ? "page" : undefined}
      className={`relative flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-sm transition-colors duration-200 ${CRM_FOCUS_RING} ${
        collapsed ? "justify-center px-0" : ""
      } ${
        isActive
          ? "text-crm-accent-muted-foreground"
          : "text-slate-500 hover:bg-white/55 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-slate-200"
      }`}>
      {isActive ? (
        reduceMotion ? (
          <span className="absolute inset-0 rounded-2xl bg-crm-accent-muted" />
        ) : (
          <motion.span
            layoutId="crm-nav-active"
            className="absolute inset-0 rounded-2xl bg-crm-accent-muted"
            transition={{ duration: 0.28, ease: CRM_EASE }}
          />
        )
      ) : null}
      <span className="relative z-10 flex size-8 items-center justify-center">
        <Icon className="size-4" aria-hidden="true" />
        {badgeCount > 0 ? (
          <span
            className="crm-pulse-dot absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-crm-accent px-1 text-[10px] font-semibold leading-4 text-crm-accent-foreground"
            aria-hidden="true">
            {badgeCount > 99 ? "99+" : badgeCount}
          </span>
        ) : null}
      </span>
      {collapsed ? null : (
        <span className="relative z-10 min-w-0 flex-1 truncate text-left font-medium">
          {label}
        </span>
      )}
      {badgeCount > 0 && !collapsed ? (
        <span className="sr-only">{badgeCount} pendientes</span>
      ) : null}
    </button>
  );

  if (!collapsed) return button;

  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
};
