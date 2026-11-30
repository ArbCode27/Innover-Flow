"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, LogIn, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CRM_MENU, CRM_MENU_ITEM, CRM_SURFACES, CRM_TABLE } from "../../_lib/crm-theme";
import type { FranchiseOption, OrganizationRole } from "../../_lib/types";
import { CrmButton } from "../shared/crm-button";
import { EmptyState } from "../shared/empty-state";
import { LoadingState } from "../shared/loading-state";

type FranchiseDraft = {
  id: string | null;
  name: string;
  saeFranchiseName: string;
  status: "active" | "suspended";
};

const emptyDraft = (): FranchiseDraft => ({
  id: null,
  name: "",
  saeFranchiseName: "",
  status: "active",
});

const statusLabel = (status: FranchiseOption["status"]) =>
  status === "suspended" ? "Suspendida" : "Activa";

export const FranchisesView = ({
  organizationRole,
  onEnter,
}: {
  organizationRole: OrganizationRole | null;
  onEnter: (organizationId: string) => Promise<void>;
}) => {
  const canEdit = organizationRole === "owner" || organizationRole === "admin";
  const [franchises, setFranchises] = useState<FranchiseOption[]>([]);
  const [schemaReady, setSchemaReady] = useState(true);
  const [isRoot, setIsRoot] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<FranchiseDraft | null>(null);
  const [detail, setDetail] = useState<FranchiseOption | null>(null);
  const [pendingDelete, setPendingDelete] = useState<FranchiseOption | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const loadFranchises = useCallback(async () => {
    setIsLoading(true);
    try {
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
      setSchemaReady(payload.schemaReady !== false);
      setIsRoot(Boolean(payload.isRoot));
      setFranchises(payload.franchises || []);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFranchises();
  }, [loadFranchises]);

  const visibleFranchises = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("es");
    if (!term) return franchises;
    return franchises.filter((item) =>
      `${item.name} ${item.saeFranchiseName || ""}`.toLocaleLowerCase("es").includes(term),
    );
  }, [franchises, search]);

  const clientTotal = franchises.reduce((sum, item) => sum + (item.clientCount || 0), 0);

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
          status: draft.id ? draft.status : undefined,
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

  const handleDelete = async () => {
    if (!pendingDelete) return;
    setIsSaving(true);
    try {
      const response = await fetch("/api/crm/franchises", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: pendingDelete.id, confirm: true }),
      });
      const payload = (await response.json()) as { error?: string };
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

  const handleEnter = async (franchise: FranchiseOption) => {
    try {
      await onEnter(franchise.id);
      toast.success(`Entraste a ${franchise.name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo entrar a la franquicia");
    }
  };

  if (isLoading) return <LoadingState label="Cargando franquicias..." />;

  if (!schemaReady) {
    return (
      <EmptyState
        icon={Building2}
        title="Falta activar las franquicias"
        description="Aplica la migración de franquicias en la base de datos para crear y administrar las organizaciones hijas."
      />
    );
  }

  if (!isRoot) {
    return (
      <EmptyState
        icon={Building2}
        title="Esta pantalla es de la organización principal"
        description="Entra a la organización padre para crear y administrar las franquicias."
      />
    );
  }

  return (
    <div className="crm-scrollbar min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className={`flex items-center gap-2 text-xl font-semibold md:text-2xl ${CRM_SURFACES.textPrimary}`}>
            <Building2 className="size-5" aria-hidden="true" />
            Franquicias
          </h2>
          <p className={`mt-1 text-sm ${CRM_SURFACES.textMuted}`}>
            {franchises.length} franquicias · {clientTotal} clientes
          </p>
        </div>
        {canEdit ? (
          <CrmButton type="button" onClick={() => setDraft(emptyDraft())}>
            <Plus className="size-4" aria-hidden="true" />
            Nueva
          </CrmButton>
        ) : null}
      </div>

      <div className="relative mb-4 max-w-md">
        <Search className={`pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 ${CRM_SURFACES.textMuted}`} aria-hidden="true" />
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Buscar por nombre o SAE"
          aria-label="Buscar franquicias"
          className={`pl-9 ${CRM_SURFACES.border} ${CRM_SURFACES.input} ${CRM_SURFACES.textPrimary}`}
        />
      </div>

      <div className={CRM_TABLE}>
        <div className="overflow-x-auto">
          <Table className="min-w-[1080px]">
            <TableHeader>
              <TableRow className={`${CRM_SURFACES.border} hover:bg-transparent`}>
                <TableHead className={CRM_SURFACES.textMuted}>Nombre</TableHead>
                <TableHead className={CRM_SURFACES.textMuted}>Nombre SAE</TableHead>
                <TableHead className={CRM_SURFACES.textMuted}>Clientes</TableHead>
                <TableHead className={CRM_SURFACES.textMuted}>Chats abiertos</TableHead>
                <TableHead className={CRM_SURFACES.textMuted}>Pagos en proceso</TableHead>
                <TableHead className={CRM_SURFACES.textMuted}>SAE</TableHead>
                <TableHead className={CRM_SURFACES.textMuted}>Estado</TableHead>
                <TableHead className={`text-right ${CRM_SURFACES.textMuted}`}>Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleFranchises.length ? (
                visibleFranchises.map((item) => (
                  <TableRow key={item.id} className={`${CRM_SURFACES.border} ${CRM_SURFACES.hover}`}>
                    <TableCell className={`font-medium ${CRM_SURFACES.textPrimary}`}>{item.name}</TableCell>
                    <TableCell className={CRM_SURFACES.textSecondary}>{item.saeFranchiseName || "—"}</TableCell>
                    <TableCell className="tabular-nums">{item.clientCount || 0}</TableCell>
                    <TableCell className="tabular-nums">{item.openConversationCount || 0}</TableCell>
                    <TableCell className="tabular-nums">{item.pendingPaymentCount || 0}</TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {item.saeConnected ? "Conectado" : "Sin credenciales"}
                      </Badge>
                    </TableCell>
                    <TableCell>{statusLabel(item.status)}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <CrmButton type="button" size="sm" variant="ghost" aria-label={`Ver ${item.name}`} onClick={() => setDetail(item)}>
                          Ver
                        </CrmButton>
                        {canEdit ? (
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
                                status: item.status === "suspended" ? "suspended" : "active",
                              })
                            }
                          >
                            <Pencil className="size-4" aria-hidden="true" />
                          </CrmButton>
                        ) : null}
                        <CrmButton type="button" size="sm" variant="ghost" aria-label={`Entrar a ${item.name}`} onClick={() => void handleEnter(item)}>
                          <LogIn className="size-4" aria-hidden="true" />
                        </CrmButton>
                        {canEdit ? (
                          <CrmButton type="button" size="sm" variant="ghost" aria-label={`Eliminar ${item.name}`} onClick={() => setPendingDelete(item)}>
                            <Trash2 className="size-4" aria-hidden="true" />
                          </CrmButton>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={8} className={`py-8 text-center ${CRM_SURFACES.textMuted}`}>
                    {franchises.length ? "Ninguna franquicia coincide con la búsqueda." : "Todavía no hay franquicias."}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <Dialog open={Boolean(draft)} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Editar franquicia" : "Nueva franquicia"}</DialogTitle>
            <DialogDescription>
              El nombre SAE debe coincidir con franquiciaNombre. Cada franquicia opera con sus propias credenciales.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="franchise-name">Nombre</Label>
              <Input
                id="franchise-name"
                value={draft?.name || ""}
                onChange={(event) => setDraft((current) => current && { ...current, name: event.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="franchise-sae-name">Nombre en SAE</Label>
              <Input
                id="franchise-sae-name"
                value={draft?.saeFranchiseName || ""}
                placeholder="Ej. LA VEGA"
                onChange={(event) =>
                  setDraft((current) => current && { ...current, saeFranchiseName: event.target.value })
                }
              />
            </div>
            {draft?.id ? (
              <div className="space-y-2">
                <Label htmlFor="franchise-status">Estado</Label>
                <Select
                  value={draft.status}
                  onValueChange={(status) =>
                    setDraft((current) =>
                      current && { ...current, status: status as FranchiseDraft["status"] },
                    )
                  }
                >
                  <SelectTrigger id="franchise-status" aria-label="Estado de la franquicia">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className={CRM_MENU}>
                    <SelectItem value="active" className={CRM_MENU_ITEM}>Activa</SelectItem>
                    <SelectItem value="suspended" className={CRM_MENU_ITEM}>Suspendida</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : null}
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

      <Dialog open={Boolean(detail)} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{detail?.name}</DialogTitle>
            <DialogDescription>SAE: {detail?.saeFranchiseName || "Sin nombre"}</DialogDescription>
          </DialogHeader>
          <dl className={`grid grid-cols-2 gap-3 text-sm ${CRM_SURFACES.textSecondary}`}>
            <div>
              <dt className={CRM_SURFACES.textMuted}>Clientes</dt>
              <dd className={`font-medium ${CRM_SURFACES.textPrimary}`}>{detail?.clientCount || 0}</dd>
            </div>
            <div>
              <dt className={CRM_SURFACES.textMuted}>Chats abiertos</dt>
              <dd className={`font-medium ${CRM_SURFACES.textPrimary}`}>{detail?.openConversationCount || 0}</dd>
            </div>
            <div>
              <dt className={CRM_SURFACES.textMuted}>Pagos en proceso</dt>
              <dd className={`font-medium ${CRM_SURFACES.textPrimary}`}>{detail?.pendingPaymentCount || 0}</dd>
            </div>
            <div>
              <dt className={CRM_SURFACES.textMuted}>Credenciales SAE</dt>
              <dd className={`font-medium ${CRM_SURFACES.textPrimary}`}>
                {detail?.saeConnected ? "Conectadas" : "Sin conectar"}
              </dd>
            </div>
          </dl>
          <DialogFooter>
            <CrmButton type="button" variant="secondary" onClick={() => setDetail(null)}>
              Cerrar
            </CrmButton>
            {detail ? (
              <CrmButton type="button" onClick={() => void handleEnter(detail)}>
                Entrar
              </CrmButton>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(pendingDelete)} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Eliminar {pendingDelete?.name}</DialogTitle>
            <DialogDescription>
              Esta franquicia tiene {pendingDelete?.clientCount || 0} clientes. Al confirmar se eliminan también sus chats, tickets y pagos.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <CrmButton type="button" variant="secondary" onClick={() => setPendingDelete(null)}>
              Cancelar
            </CrmButton>
            <CrmButton type="button" disabled={isSaving} onClick={() => void handleDelete()}>
              Eliminar
            </CrmButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
