"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Building2, Gauge, Landmark, RefreshCw, ScrollText, Wallet } from "lucide-react";
import { toast } from "sonner";
import { BrandLogo } from "@/components/brand-logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  platformPaymentMethodLabel,
  subscriptionStatusLabel,
} from "@/lib/billing/plans";
import { cn } from "@/lib/utils";
import { ApplicationsPanel, type OrganizationApplicationRow } from "./applications-panel";
import { PaymentMethodsPanel, type PlatformPaymentMethodRow } from "./payment-methods-panel";

type ConsoleTab = "applications" | "methods" | "organizations" | "payments" | "requests";

type OrganizationRow = {
  id: string;
  name: string;
  parentName: string | null;
  planName: string | null;
  subscriptionStatus: string | null;
  paymentExempt: boolean;
  includedCredits: number;
  usedCredits: number;
  alerted100: boolean;
  createdAt: string;
};

type PaymentRow = {
  id: string;
  organizationName: string;
  kind: string;
  sedeName: string | null;
  planName: string;
  amountUsd: number;
  method: string;
  reference: string;
  note: string | null;
  status: string;
  rejectionReason: string | null;
  createdAt: string;
};

type SedeRequestRow = {
  id: string;
  parentName: string;
  name: string;
  saeFranchiseName: string;
  planName: string;
  status: string;
  rejectionReason: string | null;
  createdAt: string;
  paymentStatus: string | null;
  paymentReference: string | null;
};

type Overview = {
  usageAvailable: boolean;
  totals: {
    organizations: number;
    pendingPayments: number;
    pendingApplications: number;
    pendingSedes: number;
    creditsUsed: number;
  };
  organizations: OrganizationRow[];
  payments: PaymentRow[];
  sedeRequests: SedeRequestRow[];
  applications: OrganizationApplicationRow[];
  paymentMethods: PlatformPaymentMethodRow[];
};

const formatCount = (value: number) => value.toLocaleString("es-VE");

const formatUsd = (value: number) =>
  new Intl.NumberFormat("es-VE", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
  }).format(value);

const formatWhen = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("es-VE", { dateStyle: "medium", timeStyle: "short" });
};

const statusTone = (status: string | null | undefined) => {
  if (status === "active" || status === "approved") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }
  if (status === "in_review" || status === "submitted" || status === "pending_payment" || status === "processing") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200";
  }
  if (status === "rejected" || status === "suspended") {
    return "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300";
  }
  return "border-slate-200 bg-slate-50 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300";
};

const StatusBadge = ({ status }: { status: string | null | undefined }) => (
  <Badge variant="outline" className={cn("rounded-full", statusTone(status))}>
    {subscriptionStatusLabel(status)}
  </Badge>
);

const panelClassName = "overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-white/10 dark:bg-[#16141f]";

const primaryButtonClassName = "rounded-xl bg-blue-600 text-white hover:bg-blue-700";

export const AdminConsole = () => {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [forbidden, setForbidden] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [tab, setTab] = useState<ConsoleTab>("applications");
  const [busyId, setBusyId] = useState("");
  const [rejectId, setRejectId] = useState("");
  const [rejectReason, setRejectReason] = useState("");

  const loadOverview = useCallback(async () => {
    setIsLoading(true);
    setError("");
    setForbidden(false);
    try {
      const response = await fetch("/api/admin/overview", { cache: "no-store" });
      const payload = (await response.json()) as Overview & { error?: string };
      if (response.status === 401 || response.status === 403) {
        setForbidden(true);
        setError(payload.error || "No tienes acceso a esta consola");
        return;
      }
      if (!response.ok) {
        setError(payload.error || "No se pudo cargar la consola");
        return;
      }
      setOverview(payload);
    } catch {
      setError("No se pudo cargar la consola");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleReview = async (paymentId: string, decision: "approved" | "rejected", reason?: string) => {
    setBusyId(paymentId);
    try {
      const response = await fetch(`/api/admin/payments/${paymentId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, reason }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.error(payload.error || "No se pudo revisar el pago");
        return;
      }
      toast.success(decision === "approved" ? "Pago aprobado" : "Pago rechazado");
      setRejectId("");
      setRejectReason("");
      await loadOverview();
    } finally {
      setBusyId("");
    }
  };

  const handleSubscription = async (organizationId: string, status: "active" | "suspended") => {
    setBusyId(organizationId);
    try {
      const response = await fetch("/api/admin/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId, status }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.error(payload.error || "No se pudo actualizar la suscripción");
        return;
      }
      toast.success(status === "active" ? "Suscripción activada" : "Suscripción suspendida");
      await loadOverview();
    } finally {
      setBusyId("");
    }
  };

  const handlePaymentExempt = async (organizationId: string, paymentExempt: boolean) => {
    setBusyId(organizationId);
    try {
      const response = await fetch("/api/admin/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId, paymentExempt }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.error(payload.error || "No se pudo actualizar la exoneración");
        return;
      }
      toast.success(paymentExempt ? "Pago exonerado" : "Exoneración retirada");
      await loadOverview();
    } finally {
      setBusyId("");
    }
  };

  const tabs: { id: ConsoleTab; label: string; count?: number }[] = [
    { id: "applications", label: "Registros", count: overview?.totals.pendingApplications },
    { id: "payments", label: "Pagos", count: overview?.totals.pendingPayments },
    { id: "organizations", label: "Organizaciones", count: overview?.totals.organizations },
    { id: "requests", label: "Sedes", count: overview?.totals.pendingSedes },
    { id: "methods", label: "Métodos de pago", count: overview?.paymentMethods.length },
  ];

  const stats: { id: ConsoleTab; label: string; value: string; hint: string; icon: typeof Building2 }[] = overview
    ? [
        { id: "organizations", label: "Organizaciones", value: formatCount(overview.totals.organizations), hint: "Cuentas de la plataforma", icon: Building2 },
        { id: "applications", label: "Registros por aprobar", value: formatCount(overview.totals.pendingApplications), hint: "Solicitudes nuevas", icon: ScrollText },
        { id: "payments", label: "Pagos por revisar", value: formatCount(overview.totals.pendingPayments), hint: "Comprobantes en cola", icon: Wallet },
        { id: "requests", label: "Sedes por aprobar", value: formatCount(overview.totals.pendingSedes), hint: "Altas de franquicia", icon: Landmark },
        { id: "organizations", label: "Créditos del mes", value: formatCount(overview.totals.creditsUsed), hint: "Suma de todas las organizaciones", icon: Gauge },
      ]
    : [];

  return (
    <main className="min-h-svh bg-[#eef0f4] px-3 py-3 text-foreground sm:px-6 sm:py-6 dark:bg-[#09080d]">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <header className="flex flex-col gap-4 rounded-[28px] border border-slate-200/80 bg-white px-4 py-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:px-6 dark:border-white/10 dark:bg-[#120f18]">
          <div className="flex min-w-0 items-center gap-4">
            <BrandLogo className="h-9 shrink-0" />
            <div className="min-w-0 border-l border-slate-200 pl-4 dark:border-white/10">
              <h1 className="text-lg font-semibold tracking-tight text-slate-900 sm:text-xl dark:text-white">Consola de la plataforma</h1>
              <p className="mt-0.5 max-w-xl text-sm text-slate-500 dark:text-slate-400">
                Organizaciones, créditos y pagos del plan. Los pagos de los abonados siguen en el CRM de cada empresa.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" className="rounded-xl" onClick={() => void loadOverview()} disabled={isLoading}>
              <RefreshCw className={cn("size-4", isLoading && "animate-spin")} />
              Actualizar
            </Button>
            <Button variant="outline" size="sm" className="rounded-xl" asChild>
              <Link href="/crm">Volver al CRM</Link>
            </Button>
          </div>
        </header>

        {isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" aria-busy="true" aria-label="Cargando consola">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="h-28 animate-pulse rounded-2xl bg-white dark:bg-[#16141f]" />
            ))}
          </div>
        ) : null}

        {!isLoading && forbidden ? (
          <section className={cn(panelClassName, "p-6")} role="alert">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Sin acceso</h2>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{error}</p>
            <Button variant="outline" size="sm" className="mt-4 rounded-xl" asChild>
              <Link href="/crm">Ir al CRM</Link>
            </Button>
          </section>
        ) : null}

        {!isLoading && !forbidden && error ? (
          <section className={cn(panelClassName, "p-6")} role="alert">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">No se pudo cargar</h2>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{error}</p>
            <Button type="button" className={cn("mt-4", primaryButtonClassName)} onClick={() => void loadOverview()}>
              Reintentar
            </Button>
          </section>
        ) : null}

        {overview ? (
          <>
            <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" aria-label="Resumen">
              {stats.map((item) => {
                const Icon = item.icon;
                const interactive = item.label !== "Créditos del mes";
                const selected = interactive && tab === item.id;
                const cardClassName = cn(
                  "rounded-2xl border bg-white p-4 text-left shadow-sm dark:bg-[#16141f]",
                  interactive && "transition hover:-translate-y-0.5 hover:shadow-md",
                  selected ? "border-blue-600 ring-2 ring-blue-600/20" : "border-slate-200/80 dark:border-white/10",
                );
                const cardBody = (
                  <>
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{item.label}</span>
                      <span className="flex size-8 items-center justify-center rounded-xl bg-blue-600/10 text-blue-700 dark:text-blue-300">
                        <Icon className="size-4" />
                      </span>
                    </span>
                    <span className="mt-3 block text-2xl font-bold tracking-tight text-slate-950 dark:text-white">{item.value}</span>
                    <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{item.hint}</span>
                  </>
                );
                if (!interactive) {
                  return (
                    <article key={item.label} className={cardClassName}>
                      {cardBody}
                    </article>
                  );
                }
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={cardClassName}
                  >
                    {cardBody}
                  </button>
                );
              })}
            </section>

            {overview.usageAvailable ? null : (
              <p className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-100" role="status">
                El consumo no está disponible. Aplica las migraciones de planes antes de leer los créditos.
              </p>
            )}

            <div className="flex gap-2 overflow-x-auto rounded-2xl border border-slate-200/80 bg-white p-2 shadow-sm dark:border-white/10 dark:bg-[#16141f]" role="tablist" aria-label="Secciones">
              {tabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  onClick={() => setTab(item.id)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition",
                    tab === item.id
                      ? "bg-blue-600 text-white shadow-md shadow-blue-600/25"
                      : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/5",
                  )}
                >
                  {item.label}
                  {typeof item.count === "number" ? (
                    <span className={cn("rounded-full px-1.5 text-[11px]", tab === item.id ? "bg-white/20" : "bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300")}>
                      {formatCount(item.count)}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>

            {tab === "applications" ? (
              <ApplicationsPanel applications={overview.applications} onChanged={loadOverview} />
            ) : null}

            {tab === "methods" ? (
              <PaymentMethodsPanel methods={overview.paymentMethods} onSaved={loadOverview} />
            ) : null}

            {tab === "payments" ? (
              <section className={panelClassName} aria-label="Pagos del plan">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Fecha</TableHead>
                      <TableHead>Cliente</TableHead>
                      <TableHead>Plan</TableHead>
                      <TableHead>Monto</TableHead>
                      <TableHead>Referencia</TableHead>
                      <TableHead>Estado</TableHead>
                      <TableHead>Acción</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {overview.payments.length ? overview.payments.map((payment) => (
                      <TableRow key={payment.id}>
                        <TableCell>{formatWhen(payment.createdAt)}</TableCell>
                        <TableCell>
                          <span className="block font-medium">{payment.organizationName}</span>
                          <span className="text-xs text-muted-foreground">
                            {payment.kind === "sede" ? `Sede ${payment.sedeName || ""}` : "Plan de la organización"}
                          </span>
                        </TableCell>
                        <TableCell>{payment.planName}</TableCell>
                        <TableCell>{formatUsd(payment.amountUsd)}</TableCell>
                        <TableCell>
                          <span className="block">{platformPaymentMethodLabel(payment.method)}</span>
                          <span className="text-xs text-muted-foreground">{payment.reference}</span>
                          {payment.note ? <span className="mt-1 block text-xs text-muted-foreground">{payment.note}</span> : null}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={payment.status} />
                          {payment.rejectionReason ? (
                            <span className="mt-1 block text-xs text-muted-foreground">{payment.rejectionReason}</span>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          {payment.status === "in_review" ? (
                            <div className="flex flex-wrap gap-2">
                              <Button
                                type="button"
                                size="sm"
                                className={primaryButtonClassName}
                                disabled={busyId === payment.id}
                                onClick={() => void handleReview(payment.id, "approved")}
                              >
                                Aprobar
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="rounded-xl"
                                disabled={busyId === payment.id}
                                onClick={() => {
                                  setRejectId(payment.id);
                                  setRejectReason("");
                                }}
                              >
                                Rechazar
                              </Button>
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">Sin acción</span>
                          )}
                        </TableCell>
                      </TableRow>
                    )) : (
                      <TableRow>
                        <TableCell colSpan={7} className="text-muted-foreground">No hay pagos del plan.</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </section>
            ) : null}

            {tab === "organizations" ? (
              <section className={panelClassName} aria-label="Organizaciones">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Organización</TableHead>
                      <TableHead>Plan</TableHead>
                      <TableHead>Suscripción</TableHead>
                      <TableHead>Consumo del mes</TableHead>
                      <TableHead>Alta</TableHead>
                      <TableHead>Acción</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {overview.organizations.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell>
                          <span className="block font-medium">{item.name}</span>
                          <span className="text-xs text-muted-foreground">
                            {item.parentName ? `Sede de ${item.parentName}` : "Principal"}
                          </span>
                        </TableCell>
                        <TableCell>{item.planName || "Sin plan"}</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            <StatusBadge status={item.subscriptionStatus} />
                            {item.paymentExempt ? <Badge variant="secondary" className="rounded-full">Exonerada</Badge> : null}
                          </div>
                        </TableCell>
                        <TableCell className={!item.paymentExempt && item.alerted100 ? "text-red-600 dark:text-red-300" : undefined}>
                          {item.paymentExempt
                            ? `${formatCount(item.usedCredits)} · sin límite`
                            : `${formatCount(item.usedCredits)} / ${formatCount(item.includedCredits)}`}
                        </TableCell>
                        <TableCell>{formatWhen(item.createdAt)}</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-2">
                            {item.subscriptionStatus === "active" ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busyId === item.id}
                                onClick={() => void handleSubscription(item.id, "suspended")}
                              >
                                Suspender
                              </Button>
                            ) : null}
                            {item.subscriptionStatus === "suspended" ? (
                              <Button
                                type="button"
                                size="sm"
                                className={primaryButtonClassName}
                                disabled={busyId === item.id}
                                onClick={() => void handleSubscription(item.id, "active")}
                              >
                                Activar
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              size="sm"
                              variant={item.paymentExempt ? "outline" : "secondary"}
                              disabled={busyId === item.id}
                              onClick={() => void handlePaymentExempt(item.id, !item.paymentExempt)}
                            >
                              {item.paymentExempt ? "Quitar exoneración" : "Exonerar pago"}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </section>
            ) : null}

            {tab === "requests" ? (
              <section className={panelClassName} aria-label="Solicitudes de sede">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Principal</TableHead>
                      <TableHead>Sede</TableHead>
                      <TableHead>Plan</TableHead>
                      <TableHead>Pago</TableHead>
                      <TableHead>Estado</TableHead>
                      <TableHead>Fecha</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {overview.sedeRequests.length ? overview.sedeRequests.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell>{item.parentName}</TableCell>
                        <TableCell>
                          <span className="block font-medium">{item.name}</span>
                          <span className="text-xs text-muted-foreground">SAE {item.saeFranchiseName}</span>
                        </TableCell>
                        <TableCell>{item.planName}</TableCell>
                        <TableCell>
                          {item.paymentReference || "Sin referencia"}
                          {item.paymentStatus ? (
                            <span className="mt-1 block text-xs text-muted-foreground">
                              {subscriptionStatusLabel(item.paymentStatus)}
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={item.status} />
                          {item.rejectionReason ? (
                            <span className="mt-1 block text-xs text-muted-foreground">{item.rejectionReason}</span>
                          ) : null}
                        </TableCell>
                        <TableCell>{formatWhen(item.createdAt)}</TableCell>
                      </TableRow>
                    )) : (
                      <TableRow>
                        <TableCell colSpan={6} className="text-muted-foreground">No hay solicitudes de sede.</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </section>
            ) : null}
          </>
        ) : null}
      </div>

      <Dialog open={Boolean(rejectId)} onOpenChange={(open) => !open && setRejectId("")}>
        <DialogContent className="rounded-2xl">
          <DialogHeader>
            <DialogTitle>Rechazar pago</DialogTitle>
            <DialogDescription>
              El plan no se activa y, si es una sede, no se crea la organización. Las credenciales de esa solicitud se borran.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="reject-reason">Motivo</Label>
            <Textarea
              id="reject-reason"
              value={rejectReason}
              onChange={(event) => setRejectReason(event.target.value)}
              maxLength={300}
              rows={4}
              placeholder="Qué debe corregir la empresa"
              className="rounded-xl"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className="rounded-xl" onClick={() => setRejectId("")}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="rounded-xl"
              disabled={rejectReason.trim().length < 4 || busyId === rejectId}
              onClick={() => void handleReview(rejectId, "rejected", rejectReason.trim())}
            >
              Rechazar pago
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
};
