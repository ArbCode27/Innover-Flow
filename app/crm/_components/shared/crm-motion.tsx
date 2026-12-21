"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const CRM_EASE = [0.22, 1, 0.36, 1] as const;

interface CrmPageProps {
  children: ReactNode;
  className?: string;
}

export const CrmPage = ({ children, className }: CrmPageProps) => (
  <div className={cn("crm-page-enter flex min-h-0 min-w-0 flex-1 flex-col", className)}>
    {children}
  </div>
);

interface CrmFadeInProps {
  children: ReactNode;
  className?: string;
  delay?: number;
}

export const CrmFadeIn = ({ children, className }: CrmFadeInProps) => (
  <div className={cn("crm-page-enter", className)}>{children}</div>
);

export const CrmStagger = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => <div className={cn("crm-page-body", className)}>{children}</div>;

export const CrmStaggerItem = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => <div className={className}>{children}</div>;

export const CrmCrossfade = ({
  loading,
  skeleton,
  children,
  className,
}: {
  loading: boolean;
  skeleton: ReactNode;
  children: ReactNode;
  className?: string;
}) => (
  <div className={cn("grid", className)}>
    <div
      className={`col-start-1 row-start-1 transition-opacity duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        loading ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
      aria-hidden={!loading}>
      {skeleton}
    </div>
    <div
      className={`col-start-1 row-start-1 transition-opacity duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        loading ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
      aria-hidden={loading}>
      {children}
    </div>
  </div>
);
