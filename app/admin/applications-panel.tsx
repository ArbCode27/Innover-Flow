"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { subscriptionStatusLabel } from "@/lib/billing/plans";
import { cn } from "@/lib/utils";

const statusTone = (status: string) => {
  if (status === "approved") return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (status === "submitted" || status === "in_review") return "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200";
  if (status === "rejected") return "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300";
  return "";
};

export type OrganizationApplicationRow = {
  id: string;
  status: string;
  organizationName: string;
  legalName: string | null;
  taxId: string | null;
  ownerName: string;
  ownerEmail: string;
  planName: string;
  paymentMethodCode: string;
  paymentReference: string;
  paymentNote: string | null;
  rejectionReason: string | null;
  emailSentAt: string | null;
  emailError: string | null;
  createdAt: string;
};

export const ApplicationsPanel = ({
  applications,
  onChanged,
}: {
  applications: OrganizationApplicationRow[];
  onChanged: () => Promise<void>;
}) => {
  const [busyId, setBusyId] = useState("");
  const [rejectId, setRejectId] = useState("");
  const [reason, setReason] = useState("");

  const handleDecision = async (id: string, decision: "approved" | "rejected", rejectionReason?: string) => {
    setBusyId(id);
    try {
      const response = await fetch(`/api/admin/applications/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, reason: rejectionReason }),
      });
      const payload = (await response.json()) as { error?: string; emailSent?: boolean; emailError?: string | null };
      if (!response.ok) {
        toast.error(payload.error || "No se pudo revisar la solicitud");
        return;
      }
      if (decision === "approved" && payload.emailSent === false) {
        toast.error(payload.emailError || "La empresa quedó activa, pero el correo no salió");
      } else {
        toast.success(decision === "approved" ? "Solicitud aprobada" : "Solicitud rechazada");
      }
      setRejectId("");
      setReason("");
      await onChanged();
    } finally {
      setBusyId("");
    }
  };

  const handleResend = async (id: string) => {
    setBusyId(id);
    try {
      const response = await fetch(`/api/admin/applications/${id}/email`, { method: "POST" });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.error(payload.error || "No se pudo reenviar el correo");
        return;
      }
      toast.success("Correo de acceso reenviado");
      await onChanged();
    } finally {
      setBusyId("");
    }
  };

  if (!applications.length) {
    return (
      <section className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center dark:border-white/15 dark:bg-[#16141f]">
        <p className="text-sm font-medium text-slate-900 dark:text-white">No hay solicitudes de registro</p>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Cuando una empresa envíe el comprobante, aparecerá aquí.</p>
      </section>
    );
  }

  return (
    <section className="space-y-4" aria-label="Solicitudes de registro">
      {applications.map((item) => (
        <article key={item.id} className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-white/10 dark:bg-[#16141f]">
          <div className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">{item.organizationName}</h2>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    {item.legalName || "Sin razón social"} · {item.taxId || "Sin RIF"}
                  </p>
                </div>
                <Badge variant="outline" className={cn("rounded-full", statusTone(item.status))}>
                  {subscriptionStatusLabel(item.status)}
                </Badge>
              </div>
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-medium text-slate-500">Responsable</dt>
                  <dd className="mt-0.5 font-medium text-slate-900 dark:text-white">{item.ownerName}</dd>
                  <dd className="text-slate-500 dark:text-slate-400">{item.ownerEmail}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-slate-500">Plan y pago</dt>
                  <dd className="mt-0.5 font-medium text-slate-900 dark:text-white">{item.planName}</dd>
                  <dd className="text-slate-500 dark:text-slate-400">{item.paymentMethodCode} · {item.paymentReference}</dd>
                </div>
              </dl>
              {item.paymentNote ? <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">{item.paymentNote}</p> : null}
              {item.emailError ? <p className="mt-3 text-sm text-destructive">{item.emailError}</p> : null}
              {item.rejectionReason ? <p className="mt-3 text-sm text-slate-500">{item.rejectionReason}</p> : null}
              <div className="mt-4 flex flex-wrap gap-2">
                {item.status === "submitted" ? (
                  <>
                    <Button type="button" size="sm" className="rounded-xl bg-blue-600 text-white hover:bg-blue-700" disabled={busyId === item.id} onClick={() => void handleDecision(item.id, "approved")}>
                      Aprobar y enviar acceso
                    </Button>
                    <Button type="button" size="sm" variant="outline" className="rounded-xl" disabled={busyId === item.id} onClick={() => { setRejectId(item.id); setReason(""); }}>
                      Rechazar
                    </Button>
                  </>
                ) : null}
                {item.status === "approved" ? (
                  <Button type="button" size="sm" variant="outline" className="rounded-xl" disabled={busyId === item.id} onClick={() => void handleResend(item.id)}>
                    {item.emailSentAt ? "Reenviar correo" : "Enviar correo"}
                  </Button>
                ) : null}
              </div>
            </div>
            <a href={`/api/admin/applications/${item.id}/receipt`} target="_blank" rel="noreferrer" className="block shrink-0">
              <img
                src={`/api/admin/applications/${item.id}/receipt`}
                alt={`Comprobante de ${item.organizationName}`}
                className="h-48 w-full rounded-xl border border-slate-200 bg-slate-50 object-contain lg:h-56 lg:w-64 dark:border-white/10 dark:bg-black/20"
              />
            </a>
          </div>
        </article>
      ))}

      <Dialog open={Boolean(rejectId)} onOpenChange={(open) => !open && setRejectId("")}>
        <DialogContent className="rounded-2xl">
          <DialogHeader>
            <DialogTitle>Rechazar solicitud</DialogTitle>
            <DialogDescription>No se crea la organización y se descarta la contraseña guardada.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="application-reject-reason">Motivo</Label>
            <Textarea
              id="application-reject-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={4}
              maxLength={300}
              placeholder="Qué debe corregir la empresa"
              className="rounded-xl"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className="rounded-xl" onClick={() => setRejectId("")}>Cancelar</Button>
            <Button type="button" variant="destructive" className="rounded-xl" disabled={reason.trim().length < 4 || busyId === rejectId} onClick={() => void handleDecision(rejectId, "rejected", reason.trim())}>
              Rechazar solicitud
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
};
