"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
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

  return (
    <main className="min-h-svh bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 md:px-6">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm text-muted-foreground">Innover</p>
            <h1 className="text-2xl font-semibold tracking-tight">Consola de la plataforma</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Organizaciones, consumo de créditos y pagos del plan. Los pagos de los abonados del ISP siguen en el CRM de cada empresa.
            </p>
          </div>
          <Button variant="outline" asChild>
            <Link href="/crm">Volver al CRM</Link>
          </Button>
        </header>

        {isLoading ? <p className="text-sm text-muted-foreground">Cargando consola…</p> : null}

        {!isLoading && forbidden ? (
          <section className="rounded-2xl border border-border p-6" role="alert">
            <h2 className="text-lg font-semibold">Sin acceso</h2>
            <p className="mt-2 text-sm text-muted-foreground">{error}</p>
          </section>
        ) : null}

        {!isLoading && !forbidden && error ? (
          <section className="rounded-2xl border border-border p-6" role="alert">
            <h2 className="text-lg font-semibold">No se pudo cargar</h2>
            <p className="mt-2 text-sm text-muted-foreground">{error}</p>
            <Button type="button" className="mt-4" variant="outline" onClick={() => void loadOverview()}>
              Reintentar
            </Button>
          </section>
        ) : null}

        {overview ? (
          <>
            <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Resumen">
              <article className="rounded-2xl border border-border p-4">
                <p className="text-sm text-muted-foreground">Organizaciones</p>
                <p className="mt-2 text-2xl font-semibold">{formatCount(overview.totals.organizations)}</p>
              </article>
              <article className="rounded-2xl border border-border p-4">
                <p className="text-sm text-muted-foreground">Registros por aprobar</p>
                <p className="mt-2 text-2xl font-semibold">{formatCount(overview.totals.pendingApplications)}</p>
              </article>
              <article className="rounded-2xl border border-border p-4">
                <p className="text-sm text-muted-foreground">Sedes por aprobar</p>
                <p className="mt-2 text-2xl font-semibold">{formatCount(overview.totals.pendingSedes)}</p>
              </article>
              <article className="rounded-2xl border border-border p-4">
                <p className="text-sm text-muted-foreground">Créditos usados este mes</p>
                <p className="mt-2 text-2xl font-semibold">{formatCount(overview.totals.creditsUsed)}</p>
                <p className="mt-1 text-xs text-muted-foreground">Suma por organización. Cada cupo sigue siendo independiente.</p>
              </article>
            </section>

            {overview.usageAvailable ? null : (
              <p className="rounded-2xl bg-amber-500/10 px-4 py-3 text-sm" role="status">
                El consumo no está disponible. Aplica las migraciones de planes antes de leer los créditos.
              </p>
            )}

            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Secciones">
              {([
                ["applications", "Registros"],
                ["methods", "Métodos de pago"],
                ["payments", "Pagos"],
                ["organizations", "Organizaciones"],
                ["requests", "Solicitudes de sede"],
              ] as const).map(([id, label]) => (
                <Button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  variant={tab === id ? "default" : "outline"}
                  onClick={() => setTab(id)}
                >
                  {label}
                </Button>
              ))}
            </div>

            {tab === "applications" ? (
              <ApplicationsPanel applications={overview.applications} onChanged={loadOverview} />
            ) : null}

            {tab === "methods" ? (
              <PaymentMethodsPanel methods={overview.paymentMethods} onSaved={loadOverview} />
            ) : null}

            {tab === "payments" ? (
              <section aria-label="Pagos del plan">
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
                          <Badge variant="outline">{subscriptionStatusLabel(payment.status)}</Badge>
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
                                disabled={busyId === payment.id}
                                onClick={() => void handleReview(payment.id, "approved")}
                              >
                                Aprobar
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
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
              <section aria-label="Organizaciones">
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
                            <Badge variant="outline">{subscriptionStatusLabel(item.subscriptionStatus)}</Badge>
                            {item.paymentExempt ? <Badge variant="secondary">Exonerada</Badge> : null}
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
              <section aria-label="Solicitudes de sede">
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
                          <Badge variant="outline">{subscriptionStatusLabel(item.status)}</Badge>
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
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rechazar pago</DialogTitle>
            <DialogDescription>
              El plan no se activa y, si es una sede, no se crea la organización. Las credenciales de esa solicitud se borran.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="reject-reason">Motivo</Label>
            <textarea
              id="reject-reason"
              value={rejectReason}
              onChange={(event) => setRejectReason(event.target.value)}
              maxLength={300}
              rows={4}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRejectId("")}>
              Cancelar
            </Button>
            <Button
              type="button"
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
