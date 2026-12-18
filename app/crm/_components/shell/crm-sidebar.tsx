"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  Building2,
  Check,
  ChevronsLeft,
  ChevronsRight,
  Layers,
  LogOut,
  Plus,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CrmButton } from "../shared/crm-button";
import { CRM_MENU, CRM_MENU_ITEM, CRM_PANEL, CRM_SURFACES } from "../../_lib/crm-theme";
import { CRM_NAV_ITEMS } from "../../_lib/constants";
import { CRM_NAV_GROUPS, CRM_NAV_ICONS } from "../../_lib/crm-nav";
import { PUBLIC_BILLING_PLANS } from "@/lib/billing/plans";
import {
  getFilteredNavItems,
  getMobilePrimaryNavItems,
} from "../../_lib/crm-permissions";
import type {
  Agent,
  CrmView,
  Organization,
  OrganizationAccess,
  OrganizationRole,
} from "../../_lib/types";
import { AvatarInitials } from "../shared/avatar-initials";
import { AvatarStack } from "../shared/avatar-stack";
import { StatusBadge } from "../shared/status-badge";
import { CrmNavItem } from "./crm-nav-item";
import { CrmThemeToggle } from "./crm-theme-toggle";

interface CrmSidebarProps {
  agent: Agent;
  organization: Organization | null;
  organizations: OrganizationAccess[];
  organizationRole?: OrganizationRole | null;
  agents?: Agent[];
  activeView: CrmView;
  myAssignedCount?: number;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onSelectView: (view: CrmView) => void;
  onToggleStatus: () => void;
  onLogout: () => void;
  onSwitchOrganization: (organizationId: string) => Promise<void>;
  onCreateOrganization?: (
    name: string,
    planCode: string,
    slug?: string,
  ) => Promise<Organization | unknown>;
}

export const CrmSidebar = ({
  agent,
  organization,
  organizations,
  organizationRole,
  agents = [],
  activeView,
  myAssignedCount = 0,
  collapsed = false,
  onToggleCollapsed,
  onSelectView,
  onToggleStatus,
  onLogout,
  onSwitchOrganization,
  onCreateOrganization,
}: CrmSidebarProps) => {
  const visibleNavItems = useMemo(() => {
    const items = getFilteredNavItems(agent, organizationRole);
    const canManageFranchises =
      !organization?.parent_organization_id &&
      (organizationRole === "owner" || organizationRole === "admin");
    return canManageFranchises
      ? items
      : items.filter((item) => item.id !== "franchises");
  }, [agent, organization?.parent_organization_id, organizationRole]);
  const visibleIds = useMemo(
    () => new Set(visibleNavItems.map((item) => item.id)),
    [visibleNavItems],
  );
  const groupedNav = useMemo(
    () =>
      CRM_NAV_GROUPS.map((group) => ({
        ...group,
        items: group.views
          .filter((view) => visibleIds.has(view))
          .map((view) => visibleNavItems.find((item) => item.id === view))
          .filter((item): item is (typeof visibleNavItems)[number] => Boolean(item)),
      })).filter((group) => group.items.length),
    [visibleIds, visibleNavItems],
  );
  const [isCreateOrgOpen, setIsCreateOrgOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");
  const [newOrgPlan, setNewOrgPlan] = useState("profesional");
  const [isCreatingOrg, setIsCreatingOrg] = useState(false);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [createError, setCreateError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/admin/session", { cache: "no-store" })
      .then((response) => {
        if (!cancelled) setIsPlatformAdmin(response.ok);
      })
      .catch(() => {
        if (!cancelled) setIsPlatformAdmin(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleOpenCreateOrg = () => {
    setNewOrgName("");
    setCreateError("");
    setIsCreateOrgOpen(true);
  };

  const handleCreateOrgSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!newOrgName.trim()) return;

    if (!onCreateOrganization) {
      setCreateError("Función no disponible");
      return;
    }

    setIsCreatingOrg(true);
    setCreateError("");
    try {
      await onCreateOrganization(newOrgName.trim(), newOrgPlan);
      setIsCreateOrgOpen(false);
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : "Error creando la organización",
      );
    } finally {
      setIsCreatingOrg(false);
    }
  };

  return (
    <>
      <aside
        className={`hidden h-full min-h-0 shrink-0 flex-col py-3 md:flex ${CRM_PANEL} ${
          collapsed ? "w-[4.5rem] items-center px-2" : "w-64 px-3"
        }`}>
        <div className={`mb-4 flex items-center gap-2 ${collapsed ? "flex-col" : ""}`}>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex size-10 items-center justify-center overflow-hidden rounded-2xl bg-crm-accent text-crm-accent-foreground shadow-sm outline-none ring-offset-2 focus-visible:ring-2 focus-visible:ring-crm-accent"
                aria-label={`Organización actual: ${organization?.name || "sin seleccionar"}`}
                title={organization?.name || "Organización"}>
                {organization?.logo_url ? (
                  <img
                    src={organization.logo_url}
                    alt={organization.name}
                    className="size-full object-cover"
                  />
                ) : (
                  <Layers className="size-5" aria-hidden="true" />
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="right" align="start" className={`w-64 ${CRM_MENU}`}>
              <DropdownMenuLabel>Organizaciones</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {organizations.map((item) => (
                <DropdownMenuItem
                  key={item.id}
                  className={CRM_MENU_ITEM}
                  onClick={() => void onSwitchOrganization(item.id)}>
                  {item.logo_url ? (
                    <img
                      src={item.logo_url}
                      alt=""
                      className="size-4 rounded-full object-cover"
                    />
                  ) : (
                    <Building2 className="size-4" aria-hidden="true" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  {item.id === organization?.id ? (
                    <Check className="size-4 text-crm-accent" aria-hidden="true" />
                  ) : null}
                </DropdownMenuItem>
              ))}

              {onCreateOrganization ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className={`${CRM_MENU_ITEM} font-medium text-crm-accent hover:text-crm-accent`}
                    onClick={handleOpenCreateOrg}>
                    <Plus className="size-4" aria-hidden="true" />
                    <span>Crear nueva organización</span>
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
          {collapsed ? null : (
            <div className="min-w-0 flex-1">
              <p className={`truncate text-sm font-semibold tracking-tight ${CRM_SURFACES.textPrimary}`}>
                {organization?.name || "CRM"}
              </p>
              <p className={`truncate text-[11px] ${CRM_SURFACES.textMuted}`}>
                Espacio de trabajo
              </p>
            </div>
          )}
        </div>

        <nav
          className="crm-scrollbar flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto"
          aria-label="Navegación CRM">
          {groupedNav.map((group) => (
            <div key={group.id} className="space-y-1">
              {collapsed ? null : (
                <p className={`px-2 text-[10px] font-semibold uppercase tracking-[0.16em] ${CRM_SURFACES.textLabel}`}>
                  {group.label}
                </p>
              )}
              {group.items.map((item) => (
                <CrmNavItem
                  key={item.id}
                  icon={CRM_NAV_ICONS[item.id]}
                  label={item.label}
                  view={item.id}
                  isActive={activeView === item.id}
                  collapsed={collapsed}
                  badgeCount={item.id === "my-conversations" ? myAssignedCount : 0}
                  onSelect={onSelectView}
                />
              ))}
            </div>
          ))}
        </nav>

        <div className={`mt-3 flex flex-col gap-2 ${collapsed ? "items-center" : ""}`}>
          {collapsed ? null : (
            <div className="rounded-2xl bg-white/40 px-2.5 py-2 dark:bg-white/[0.04]">
              <p className={`mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] ${CRM_SURFACES.textLabel}`}>
                Equipo
              </p>
              <AvatarStack
                people={agents
                  .filter((item) => item.status !== "inactive")
                  .map((item) => ({
                    name: item.name,
                    initials: item.initials,
                    color: item.avatar_color,
                    bg: item.avatar_bg,
                  }))}
              />
            </div>
          )}
          <div className={`flex items-center ${collapsed ? "flex-col gap-2" : "justify-between"}`}>
            <CrmThemeToggle />
            {onToggleCollapsed ? (
              <CrmButton
                type="button"
                variant="ghost"
                size="icon"
                className="size-10"
                onClick={onToggleCollapsed}
                aria-label={collapsed ? "Expandir barra lateral" : "Contraer barra lateral"}>
                {collapsed ? (
                  <ChevronsRight className="size-4" />
                ) : (
                  <ChevronsLeft className="size-4" />
                )}
              </CrmButton>
            ) : null}
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className={`flex items-center gap-2 rounded-2xl p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crm-accent ${
                  collapsed ? "justify-center" : ""
                }`}
                title="Abrir menú de agente"
                aria-label="Abrir menú de agente">
                <AvatarInitials
                  name={agent.name}
                  initials={agent.initials}
                  color={agent.avatar_color}
                  bg={agent.avatar_bg}
                  size="md"
                />
                {collapsed ? null : (
                  <span className="min-w-0 text-left">
                    <span className={`block truncate text-xs font-medium ${CRM_SURFACES.textPrimary}`}>
                      {agent.name}
                    </span>
                    <span className={`block truncate text-[11px] ${CRM_SURFACES.textMuted}`}>
                      {agent.status === "online" ? "En línea" : "Cambiar estado"}
                    </span>
                  </span>
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="right" align="end" className={`w-60 ${CRM_MENU}`}>
              <DropdownMenuLabel>
                <span className={`block truncate text-sm font-medium ${CRM_SURFACES.textPrimary}`}>
                  {agent.name}
                </span>
                <span className="mt-1 flex items-center">
                  <StatusBadge status={agent.status} />
                </span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator className="bg-slate-200 dark:bg-white/10" />
              <DropdownMenuItem onClick={onToggleStatus} className={CRM_MENU_ITEM}>
                Cambiar mi estado
              </DropdownMenuItem>
              {isPlatformAdmin ? (
                <DropdownMenuItem asChild className={CRM_MENU_ITEM}>
                  <a href="/admin">Consola Innover</a>
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                onClick={onLogout}
                className="cursor-pointer text-red-700 focus:bg-red-50 focus:text-red-900 dark:text-red-100 dark:focus:bg-red-950/60 dark:focus:text-white">
                <LogOut className="size-4" aria-hidden="true" />
                Salir
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>

      <Dialog open={isCreateOrgOpen} onOpenChange={setIsCreateOrgOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Building2 className="size-5 text-crm-accent" aria-hidden="true" />
              Crear nueva organización
            </DialogTitle>
            <DialogDescription>
              Crea un espacio de trabajo aislado para otra empresa o sucursal. Los clientes,
              mensajes y ajustes serán completamente independientes.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateOrgSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-org-name" className="text-xs font-medium">
                Nombre de la organización o empresa
              </Label>
              <Input
                id="new-org-name"
                value={newOrgName}
                onChange={(event) => setNewOrgName(event.target.value)}
                placeholder="Ej. Distribuidora Central C.A."
                required
                autoFocus
                disabled={isCreatingOrg}
                className={`${CRM_SURFACES.border} ${CRM_SURFACES.input} ${CRM_SURFACES.textPrimary}`}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="new-org-plan" className="text-xs font-medium">
                Plan de créditos
              </Label>
              <select
                id="new-org-plan"
                value={newOrgPlan}
                onChange={(event) => setNewOrgPlan(event.target.value)}
                disabled={isCreatingOrg}
                className={`h-10 w-full rounded-md border px-3 text-sm ${CRM_SURFACES.border} ${CRM_SURFACES.input} ${CRM_SURFACES.textPrimary}`}
              >
                {PUBLIC_BILLING_PLANS.map((plan) => (
                  <option key={plan.code} value={plan.code}>
                    {plan.name} · USD {plan.priceUsd} · {plan.credits.toLocaleString("es-VE")} créditos
                  </option>
                ))}
              </select>
              <p className={`text-xs ${CRM_SURFACES.textMuted}`}>
                Queda pendiente de pago. El agente se activa cuando Innover aprueba el comprobante en Consumo.
              </p>
            </div>

            {createError ? (
              <p
                className="rounded-lg bg-red-500/10 p-2 text-xs text-red-600 dark:text-red-300"
                aria-live="polite">
                {createError}
              </p>
            ) : null}

            <DialogFooter className="gap-2 sm:gap-0">
              <CrmButton
                type="button"
                variant="secondary"
                onClick={() => setIsCreateOrgOpen(false)}
                disabled={isCreatingOrg}>
                Cancelar
              </CrmButton>
              <CrmButton
                type="submit"
                disabled={isCreatingOrg || !newOrgName.trim()}>
                {isCreatingOrg ? "Creando..." : "Crear y Acceder"}
              </CrmButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
};

interface CrmMobileNavProps {
  agent?: Agent | null;
  organizationRole?: OrganizationRole | null;
  activeView: CrmView;
  myAssignedCount?: number;
  onSelectView: (view: CrmView) => void;
}

export const CrmMobileNav = ({
  agent,
  organizationRole,
  activeView,
  myAssignedCount = 0,
  onSelectView,
}: CrmMobileNavProps) => {
  const primaryViews = useMemo(
    () => getMobilePrimaryNavItems(agent, organizationRole),
    [agent, organizationRole],
  );

  return (
    <nav
      className={`fixed inset-x-2 bottom-2 z-40 rounded-3xl px-2 pb-[calc(env(safe-area-inset-bottom)+0.4rem)] pt-2 md:hidden ${CRM_PANEL}`}
      aria-label="Navegación móvil CRM">
      <div className="mx-auto flex max-w-screen-sm items-center justify-between gap-1">
        {primaryViews.map((view) => {
          const Icon = CRM_NAV_ICONS[view];
          const label = CRM_NAV_ITEMS.find((item) => item.id === view)?.label || view;
          const isActive = activeView === view;
          const badgeCount = view === "my-conversations" ? myAssignedCount : 0;

          return (
            <button
              key={view}
              type="button"
              onClick={() => onSelectView(view)}
              aria-current={isActive ? "page" : undefined}
              className={`relative flex min-w-0 flex-1 flex-col items-center gap-1 rounded-2xl px-2 py-2 text-[11px] transition ${
                isActive
                  ? "bg-crm-accent-muted text-crm-accent-muted-foreground"
                  : "text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-slate-200"
              }`}>
              <Icon className="size-4" aria-hidden="true" />
              <span className="truncate">{label}</span>
              {badgeCount > 0 ? (
                <span
                  className="absolute right-3 top-1 flex min-w-4 items-center justify-center rounded-full bg-crm-accent px-1 text-[10px] font-semibold leading-4 text-crm-accent-foreground"
                  aria-hidden="true">
                  {badgeCount > 99 ? "99+" : badgeCount}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
};
