"use client";

import { useCallback, useEffect, useState } from "react";
import { Building2, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { CRM_SURFACES } from "../../_lib/crm-theme";
import type { FranchiseOption, OrganizationRole } from "../../_lib/types";
import { CrmButton } from "../shared/crm-button";

type FranchiseDraft = {
  id: string | null;
  name: string;
  saeFranchiseName: string;
};

const emptyDraft = (): FranchiseDraft => ({
  id: null,
  name: "",
  saeFranchiseName: "",
});

export const FranchisesSettingsSection = ({
  organizationRole,
}: {
  organizationRole: OrganizationRole | null;
}) => {
  const canEdit = organizationRole === "owner" || organizationRole === "admin";
  const [visible, setVisible] = useState(false);
  const [franchises, setFranchises] = useState<FranchiseOption[]>([]);
  const [draft, setDraft] = useState<FranchiseDraft | null>(null);
  const [pendingDelete, setPendingDelete] = useState<FranchiseOption | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const loadFranchises = useCallback(async () => {
    const response = await fetch("/api/crm/franchises", { cache: "no-store" });
    const payload = (await response.json()) as {
      schemaReady?: boolean;
      isRoot?: boolean;
      franchises?: FranchiseOption[];
      error?: string;
    };
    if (!response.ok) {
      toast.error(payload.error || "No se pudieron cargar las franquicias");
      return;
    }
    setVisible(Boolean(payload.schemaReady && payload.isRoot));
    setFranchises(payload.franchises || []);
  }, []);

  useEffect(() => {
    void loadFranchises();
  }, [loadFranchises]);

  const handleSave = async () => {
    if (!draft) return;
    setIsSaving(true);
    try {
      const response = await fetch("/api/crm/franchises", {
        method: draft.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: draft.id || undefined,
          name: draft.name,
          saeFranchiseName: draft.saeFranchiseName,
        }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.error(payload.error || "No se pudo guardar la franquicia");
        return;
      }
      toast.success(draft.id ? "Franquicia actualizada" : "Franquicia creada");
      setDraft(null);
      await loadFranchises();
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (confirm: boolean) => {
    if (!pendingDelete) return;
    setIsSaving(true);
    try {
      const response = await fetch("/api/crm/franchises", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: pendingDelete.id, confirm }),
      });
      const payload = (await response.json()) as {
        error?: string;
        requiresConfirm?: boolean;
      };
      if (response.status === 409 && payload.requiresConfirm) {
        toast.warning(payload.error || "Confirma la eliminación");
        return;
      }
      if (!response.ok) {
        toast.error(payload.error || "No se pudo eliminar la franquicia");
        return;
      }
      toast.success("Franquicia eliminada");
      setPendingDelete(null);
      await loadFranchises();
    } finally {
      setIsSaving(false);
    }
  };

  if (!visible) return null;

  return (
    <Card className={`rounded-2xl border-0 ${CRM_SURFACES.elevated}`}>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Building2 className="size-4" aria-hidden="true" />
            Franquicias
          </CardTitle>
          <p className={`mt-1 text-sm ${CRM_SURFACES.textMuted}`}>
            Cada franquicia tiene sus credenciales, clientes, chats, tickets y pagos.
          </p>
        </div>
        {canEdit ? (
          <CrmButton type="button" size="sm" onClick={() => setDraft(emptyDraft())}>
            <Plus className="size-4" aria-hidden="true" />
            Nueva
          </CrmButton>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-2">
        {franchises.length ? (
          franchises.map((item) => (
            <div
              key={item.id}
              className={`flex items-center justify-between gap-3 rounded-2xl border px-3 py-2 ${CRM_SURFACES.border}`}
            >
              <div>
                <p className={`text-sm font-medium ${CRM_SURFACES.textPrimary}`}>{item.name}</p>
                <p className={`text-xs ${CRM_SURFACES.textMuted}`}>
                  SAE: {item.saeFranchiseName || "Sin nombre"}
                </p>
              </div>
              {canEdit ? (
                <div className="flex gap-1">
                  <CrmButton
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Editar ${item.name}`}
                    onClick={() =>
                      setDraft({
                        id: item.id,
                        name: item.name,
                        saeFranchiseName: item.saeFranchiseName || "",
                      })
                    }
                  >
                    <Pencil className="size-4" aria-hidden="true" />
                  </CrmButton>
                  <CrmButton
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Eliminar ${item.name}`}
                    onClick={() => setPendingDelete(item)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </CrmButton>
                </div>
              ) : null}
            </div>
          ))
        ) : (
          <p className={`text-sm ${CRM_SURFACES.textMuted}`}>Todavía no hay franquicias.</p>
        )}
      </CardContent>

      <Dialog open={Boolean(draft)} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Editar franquicia" : "Nueva franquicia"}</DialogTitle>
            <DialogDescription>
              El nombre SAE debe coincidir con franquiciaNombre para importar solo sus abonados.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="franchise-name">Nombre</Label>
              <Input
                id="franchise-name"
                value={draft?.name || ""}
                onChange={(event) =>
                  setDraft((current) => current && { ...current, name: event.target.value })
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="franchise-sae-name">Nombre en SAE</Label>
              <Input
                id="franchise-sae-name"
                value={draft?.saeFranchiseName || ""}
                onChange={(event) =>
                  setDraft((current) =>
                    current && { ...current, saeFranchiseName: event.target.value },
                  )
                }
                placeholder="Ej. LA VEGA"
              />
            </div>
          </div>
          <DialogFooter>
            <CrmButton type="button" variant="secondary" onClick={() => setDraft(null)}>
              Cancelar
            </CrmButton>
            <CrmButton type="button" disabled={isSaving} onClick={() => void handleSave()}>
              {isSaving ? "Guardando…" : "Guardar"}
            </CrmButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(pendingDelete)} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Eliminar {pendingDelete?.name}</DialogTitle>
            <DialogDescription>
              Se eliminan la organización y, si confirmas, sus clientes, chats, tickets y pagos.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <CrmButton type="button" variant="secondary" onClick={() => setPendingDelete(null)}>
              Cancelar
            </CrmButton>
            <CrmButton
              type="button"
              disabled={isSaving}
              onClick={() => void handleDelete(true)}
            >
              Eliminar
            </CrmButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};
