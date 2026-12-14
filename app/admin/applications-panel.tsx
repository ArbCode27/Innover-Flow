"use client";

import { useState } from "react";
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
import { subscriptionStatusLabel } from "@/lib/billing/plans";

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
    return <p className="text-sm text-muted-foreground">No hay solicitudes de registro.</p>;
  }

  return (
    <section className="space-y-4" aria-label="Solicitudes de registro">
      {applications.map((item) => (
        <article key={item.id} className="rounded-2xl border border-border p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-medium">{item.organizationName}</h2>
              <p className="text-sm text-muted-foreground">
                {item.legalName || "Sin razón social"} · {item.taxId || "Sin RIF"} · {item.planName}
              </p>
              <p className="mt-1 text-sm">{item.ownerName} · {item.ownerEmail}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {item.paymentMethodCode} · {item.paymentReference}
                {item.paymentNote ? ` · ${item.paymentNote}` : ""}
              </p>
              {item.emailError ? <p className="mt-2 text-sm text-destructive">{item.emailError}</p> : null}
              {item.rejectionReason ? <p className="mt-2 text-sm text-muted-foreground">{item.rejectionReason}</p> : null}
            </div>
            <Badge variant="outline">{subscriptionStatusLabel(item.status)}</Badge>
          </div>
          <img
            src={`/api/admin/applications/${item.id}/receipt`}
            alt={`Comprobante de ${item.organizationName}`}
            className="mt-4 max-h-64 rounded-xl border border-border object-contain"
          />
          <div className="mt-4 flex flex-wrap gap-2">
            {item.status === "submitted" ? (
              <>
                <Button type="button" size="sm" disabled={busyId === item.id} onClick={() => void handleDecision(item.id, "approved")}>
                  Aprobar y enviar acceso
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={busyId === item.id} onClick={() => { setRejectId(item.id); setReason(""); }}>
                  Rechazar
                </Button>
              </>
            ) : null}
            {item.status === "approved" ? (
              <Button type="button" size="sm" variant="outline" disabled={busyId === item.id} onClick={() => void handleResend(item.id)}>
                {item.emailSentAt ? "Reenviar correo" : "Enviar correo"}
              </Button>
            ) : null}
          </div>
        </article>
      ))}

      <Dialog open={Boolean(rejectId)} onOpenChange={(open) => !open && setRejectId("")}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rechazar solicitud</DialogTitle>
            <DialogDescription>No se crea la organización y se descarta la contraseña guardada.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="application-reject-reason">Motivo</Label>
            <textarea
              id="application-reject-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={4}
              maxLength={300}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRejectId("")}>Cancelar</Button>
            <Button type="button" disabled={reason.trim().length < 4 || busyId === rejectId} onClick={() => void handleDecision(rejectId, "rejected", reason.trim())}>
              Rechazar solicitud
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
};
