"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, KeyRound, LogIn, Pencil, Plus, Search, Trash2 } from "lucide-react";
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
import { CRM_BADGE_TONES, CRM_MENU, CRM_MENU_ITEM, CRM_SURFACES, CRM_TABLE } from "../../_lib/crm-theme";
import {
  formatFranchiseClaimMessage,
  type FranchiseClaimCounts,
} from "../../_lib/franchise-claim";
import {
  BILLING_PLANS,
  PLATFORM_PAYMENT_METHODS,
  subscriptionStatusLabel,
  type PlatformPaymentMethod,
} from "@/lib/billing/plans";
import type { FranchiseOption, OrganizationRole } from "../../_lib/types";
import { CrmButton } from "../shared/crm-button";
import { EmptyState } from "../shared/empty-state";
import { LoadingState } from "../shared/loading-state";
import { bulkResultMessage, runBulkSequential } from "../../_lib/bulk-actions";
import { useTableSelection } from "../../_hooks/use-table-selection";
import { BulkActionsBar } from "../shared/bulk-actions-bar";
import {
  headerSelectState,
  TableSelectCheckbox,
} from "../shared/table-select-checkbox";

const SAE_DEFAULT_URL = "https://apiservice.saeplus.com";

type FranchiseDraft = {
  id: string | null;
  name: string;
  saeFranchiseName: string;
  status: "active" | "suspended";
  saeConnected: boolean;
  apiToken: string;
  apiConnect: string;
  baseUrl: string;
  loginEmail: string;
  loginPassword: string;
  planCode: string;
  paymentMethod: PlatformPaymentMethod;
  paymentReference: string;
};

type SedeRequestItem = {
  id: string;
  name: string;
  saeFranchiseName: string;
  planName: string;
  status: string;
  rejectionReason: string | null;
  payment: { reference: string; status: string } | null;
};

type AccessDraft = {
  id: string;
  name: string;
  saeFranchiseName: string;
  status: "active" | "suspended";
  email: string;
  password: string;
  hasLogin: boolean;
};

const emptyDraft = (): FranchiseDraft => ({
  id: null,
  name: "",
  saeFranchiseName: "",
  status: "active",
  saeConnected: false,
  apiToken: "",
  apiConnect: "",
  baseUrl: SAE_DEFAULT_URL,
  loginEmail: "",
  loginPassword: "",
  planCode: "profesional",
  paymentMethod: "zelle",
  paymentReference: "",
});

const statusLabel = (status: FranchiseOption["status"]) =>
  status === "suspended" ? "Suspendida" : "Activa";

const formatCount = (value: number | undefined) =>
  (value || 0).toLocaleString("es-VE");

export const FranchisesView = ({
  organizationRole,
  onEnter,
}: {
  organizationRole: OrganizationRole | null;
  onEnter: (organizationId: string) => Promise<void>;
}) => {
  const canEdit = organizationRole === "owner" || organizationRole === "admin";
  const [franchises, setFranchises] = useState<FranchiseOption[]>([]);
  const [sedeRequests, setSedeRequests] = useState<SedeRequestItem[]>([]);
  const [schemaReady, setSchemaReady] = useState(true);
  const [isRoot, setIsRoot] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<FranchiseDraft | null>(null);
  const [detail, setDetail] = useState<FranchiseOption | null>(null);
  const [pendingDelete, setPendingDelete] = useState<FranchiseOption | FranchiseOption[] | null>(null);
  const [access, setAccess] = useState<AccessDraft | null>(null);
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
      const requestsResponse = await fetch("/api/crm/sede-requests", { cache: "no-store" });
      if (requestsResponse.ok) {
        const requestsPayload = (await requestsResponse.json()) as { requests?: SedeRequestItem[] };
        setSedeRequests(requestsPayload.requests || []);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFranchises();
  }, [loadFranchises]);

  const visibleFranchises = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("es");
    const filtered = term
      ? franchises.filter((item) =>
          `${item.name} ${item.saeFranchiseName || ""} ${item.loginEmail || ""}`.toLocaleLowerCase("es").includes(term),
        )
      : franchises;
    return [...filtered].sort(
      (left, right) =>
        (right.clientCount || 0) - (left.clientCount || 0)
        || left.name.localeCompare(right.name, "es"),
    );
  }, [franchises, search]);
  const visibleFranchiseIds = useMemo(
    () => visibleFranchises.map((item) => item.id),
    [visibleFranchises],
  );
  const selection = useTableSelection(visibleFranchiseIds);
  const selectedFranchises = franchises.filter((item) =>
    selection.selectedIds.includes(item.id),
  );

  const clientTotal = franchises.reduce((sum, item) => sum + (item.clientCount || 0), 0);

  const handleSave = async () => {
    if (!draft) return;
    const apiToken = draft.apiToken.trim();
    const apiConnect = draft.apiConnect.trim();
    const needsCredentials = !draft.id || !draft.saeConnected;
    if (!draft.id && (!draft.loginEmail.trim() || draft.loginPassword.trim().length < 6)) {
      toast.error("Indica el correo y una contraseña de al menos 6 caracteres");
      return;
    }
    if (!draft.id && draft.paymentReference.trim().length < 4) {
      toast.error("Indica la referencia del pago del plan");
      return;
    }
    if (needsCredentials && (!apiToken || !apiConnect)) {
      toast.error("Indica el Api-Token y el Api-Connect de SAE");
      return;
    }
    if ((apiToken || apiConnect) && (!apiToken || !apiConnect)) {
      toast.error("Indica el Api-Token y el Api-Connect juntos");
      return;
    }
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
          planCode: draft.planCode,
          sae: apiToken && apiConnect
            ? { apiToken, apiConnect, baseUrl: draft.baseUrl.trim() || SAE_DEFAULT_URL }
            : undefined,
          login: draft.id
            ? undefined
            : { email: draft.loginEmail.trim(), password: draft.loginPassword },
          payment: draft.id
            ? undefined
            : { method: draft.paymentMethod, reference: draft.paymentReference.trim() },
        }),
      });
      const payload = (await response.json()) as {
        error?: string;
        claim?: FranchiseClaimCounts;
        claimError?: string | null;
      };
      if (!response.ok) {
        toast.error(payload.error || "No se pudo guardar la franquicia");
        return;
      }
      if (!draft.id) {
        toast.success("Solicitud enviada. La sede se crea cuando Innover aprueba el pago.");
        setDraft(null);
        await loadFranchises();
        return;
      }
      const base = "Franquicia actualizada";
      toast.success(formatFranchiseClaimMessage(base, payload.claim));
      if (payload.claimError) toast.error(payload.claimError);
      setDraft(null);
      await loadFranchises();
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!pendingDelete) return;
    const targets = Array.isArray(pendingDelete) ? pendingDelete : [pendingDelete];
    setIsSaving(true);
    try {
      const result = await runBulkSequential(targets, async (franchise) => {
        const response = await fetch("/api/crm/franchises", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: franchise.id, confirm: true }),
        });
        const payload = (await response.json()) as { error?: string };
        if (!response.ok) {
          throw new Error(payload.error || "No se pudo eliminar la franquicia");
        }
      });
      if (result.failed) {
        toast.error(
          bulkResultMessage(result, {
            singular: "franquicia",
            plural: "franquicias",
            verb: "eliminadas",
          }),
        );
      } else {
        toast.success(
          targets.length > 1
            ? `${targets.length} franquicias eliminadas`
            : "Franquicia eliminada",
        );
      }
      setPendingDelete(null);
      selection.clear();
      await loadFranchises();
    } finally {
      setIsSaving(false);
    }
  };

  const handleBulkStatus = async (status: "active" | "suspended") => {
    if (!canEdit || !selectedFranchises.length || isSaving) return;
    setIsSaving(true);
    try {
      const result = await runBulkSequential(selectedFranchises, async (franchise) => {
        const saeFranchiseName = (franchise.saeFranchiseName || franchise.name).trim();
        if (franchise.name.trim().length < 2 || saeFranchiseName.length < 2) {
          throw new Error(`${franchise.name} no tiene un nombre SAE válido`);
        }
        const response = await fetch("/api/crm/franchises", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: franchise.id,
            name: franchise.name,
            saeFranchiseName,
            status,
          }),
        });
        const payload = (await response.json()) as { error?: string };
        if (!response.ok) {
          throw new Error(payload.error || "No se pudo actualizar la franquicia");
        }
      });
      const message = bulkResultMessage(result, {
        singular: "franquicia",
        plural: "franquicias",
        verb: status === "active" ? "activadas" : "suspendidas",
      });
      if (result.failed) toast.error(message);
      else {
        toast.success(message);
        selection.clear();
      }
      await loadFranchises();
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveAccess = async () => {
    if (!access) return;
    const email = access.email.trim();
    const password = access.password.trim();
    if (!email) {
      toast.error("Indica el correo de acceso");
      return;
    }
    if (!access.hasLogin && password.length < 6) {
      toast.error("Indica una contraseña de al menos 6 caracteres");
      return;
    }
    if (password && password.length < 6) {
      toast.error("La contraseña debe tener al menos 6 caracteres");
      return;
    }
    setIsSaving(true);
    try {
      const response = await fetch("/api/crm/franchises", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: access.id,
          name: access.name,
          saeFranchiseName: access.saeFranchiseName,
          login: { email, ...(password ? { password } : {}) },
        }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        toast.error(payload.error || "No se pudo guardar el acceso");
        return;
      }
      toast.success("Acceso de la franquicia actualizado");
      setAccess(null);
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
    <div className="crm-scrollbar crm-page-body min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className={`flex items-center gap-2 text-xl font-semibold md:text-2xl ${CRM_SURFACES.textPrimary}`}>
            <Building2 className="size-5" aria-hidden="true" />
            Franquicias
          </h2>
          <p className={`mt-1 text-sm ${CRM_SURFACES.textMuted}`}>
            {franchises.length} franquicias · {formatCount(clientTotal)} clientes en el padrón
          </p>
        </div>
        {canEdit ? (
          <CrmButton type="button" onClick={() => setDraft(emptyDraft())}>
            <Plus className="size-4" aria-hidden="true" />
            Nueva
          </CrmButton>
        ) : null}
      </div>

      {sedeRequests.length ? (
        <section className={`mb-4 rounded-2xl p-4 ${CRM_SURFACES.elevated}`} aria-label="Solicitudes de sede">
          <h3 className={`text-sm font-semibold ${CRM_SURFACES.textPrimary}`}>Solicitudes de sede</h3>
          <ul className="mt-3 space-y-2">
            {sedeRequests.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className={CRM_SURFACES.textPrimary}>
                  {item.name}
                  <span className={`ml-2 ${CRM_SURFACES.textMuted}`}>
                    {item.planName} · SAE {item.saeFranchiseName}
                  </span>
                </span>
                <span className={CRM_SURFACES.textMuted}>
                  {subscriptionStatusLabel(item.status)}
                  {item.payment?.reference ? ` · ${item.payment.reference}` : ""}
                  {item.rejectionReason ? ` · ${item.rejectionReason}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="relative mb-4 max-w-md">
        <Search className={`pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 ${CRM_SURFACES.textMuted}`} aria-hidden="true" />
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Buscar por nombre, SAE o correo"
          aria-label="Buscar franquicias"
          className={`pl-9 ${CRM_SURFACES.border} ${CRM_SURFACES.input} ${CRM_SURFACES.textPrimary}`}
        />
      </div>

      {canEdit ? (
        <div className="mb-4">
          <BulkActionsBar
            selectedCount={selection.selectedIds.length}
            noun={
              selection.selectedIds.length === 1
                ? "franquicia seleccionada"
                : "franquicias seleccionadas"
            }
            disabled={isSaving}
            onClear={selection.clear}>
            <CrmButton
              type="button"
              size="sm"
              variant="secondary"
              disabled={isSaving}
              onClick={() => void handleBulkStatus("active")}>
              Activar seleccionadas
            </CrmButton>
            <CrmButton
              type="button"
              size="sm"
              variant="secondary"
              disabled={isSaving}
              onClick={() => void handleBulkStatus("suspended")}>
              Suspender seleccionadas
            </CrmButton>
            <CrmButton
              type="button"
              size="sm"
              variant="danger"
              disabled={isSaving}
              onClick={() => setPendingDelete(selectedFranchises)}>
              Eliminar seleccionadas
            </CrmButton>
          </BulkActionsBar>
        </div>
      ) : null}

      <div className={CRM_TABLE}>
        <div className="overflow-x-auto">
          <Table className="min-w-[1080px] table-fixed">
            <colgroup>
              <col className="w-10" />
              <col className="w-[18%]" />
              <col className="w-[9%]" />
              <col className="w-[8%]" />
              <col className="w-[8%]" />
              <col className="w-[13%]" />
              <col className="w-[10%]" />
              <col className="w-[18%]" />
              <col className="w-[16%]" />
            </colgroup>
            <TableHeader>
              <TableRow className={`${CRM_SURFACES.border} bg-white/40 hover:bg-white/40 dark:bg-white/[0.04] dark:hover:bg-white/[0.04]`}>
                <TableHead className="w-10 px-3">
                  <TableSelectCheckbox
                    checked={headerSelectState(selection.allSelected, selection.someSelected)}
                    onCheckedChange={selection.toggleAll}
                    label="Seleccionar todas las franquicias"
                  />
                </TableHead>
                <TableHead className={`px-5 py-3.5 text-xs font-semibold tracking-wide uppercase ${CRM_SURFACES.textMuted}`}>
                  Franquicia
                </TableHead>
                <TableHead className={`border-l px-5 py-3.5 text-right text-xs font-semibold tracking-wide uppercase ${CRM_SURFACES.border} ${CRM_SURFACES.textMuted}`}>
                  Clientes
                </TableHead>
                <TableHead className={`border-l px-5 py-3.5 text-right text-xs font-semibold tracking-wide uppercase ${CRM_SURFACES.border} ${CRM_SURFACES.textMuted}`}>
                  Chats
                </TableHead>
                <TableHead className={`border-l px-5 py-3.5 text-right text-xs font-semibold tracking-wide uppercase ${CRM_SURFACES.border} ${CRM_SURFACES.textMuted}`}>
                  Pagos
                </TableHead>
                <TableHead className={`border-l px-5 py-3.5 text-xs font-semibold tracking-wide uppercase ${CRM_SURFACES.border} ${CRM_SURFACES.textMuted}`}>
                  SAE
                </TableHead>
                <TableHead className={`border-l px-5 py-3.5 text-xs font-semibold tracking-wide uppercase ${CRM_SURFACES.border} ${CRM_SURFACES.textMuted}`}>
                  Estado
                </TableHead>
                <TableHead className={`border-l px-5 py-3.5 text-xs font-semibold tracking-wide uppercase ${CRM_SURFACES.border} ${CRM_SURFACES.textMuted}`}>
                  Acceso
                </TableHead>
                <TableHead className={`border-l px-5 py-3.5 text-right text-xs font-semibold tracking-wide uppercase ${CRM_SURFACES.border} ${CRM_SURFACES.textMuted}`}>
                  Acciones
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleFranchises.length ? (
                visibleFranchises.map((item) => (
                  <TableRow key={item.id} className={`${CRM_SURFACES.border} ${CRM_SURFACES.hover}`}>
                    <TableCell className="px-3 py-4">
                      <TableSelectCheckbox
                        checked={selection.isSelected(item.id)}
                        onCheckedChange={() => selection.toggle(item.id)}
                        label={`Seleccionar ${item.name}`}
                      />
                    </TableCell>
                    <TableCell className="px-5 py-4 whitespace-normal">
                      <p className={`font-medium ${CRM_SURFACES.textPrimary}`}>{item.name}</p>
                      <p className={`mt-0.5 text-xs ${CRM_SURFACES.textMuted}`}>
                        SAE {item.saeFranchiseName || "sin nombre"}
                      </p>
                      <p className={`mt-1 text-xs ${item.alerted100 ? "text-red-600 dark:text-red-300" : CRM_SURFACES.textMuted}`}>
                        {item.planName || "Sin plan"}
                        {item.planName
                          ? ` · ${(item.usedCredits || 0).toLocaleString("es-VE")} / ${(item.includedCredits || 0).toLocaleString("es-VE")}`
                          : ""}
                      </p>
                    </TableCell>
                    <TableCell className={`border-l px-5 py-4 text-right ${CRM_SURFACES.border}`}>
                      <span className={`text-base font-semibold tabular-nums ${CRM_SURFACES.textPrimary}`}>
                        {formatCount(item.clientCount)}
                      </span>
                    </TableCell>
                    <TableCell className={`border-l px-5 py-4 text-right tabular-nums ${CRM_SURFACES.border} ${CRM_SURFACES.textSecondary}`}>
                      {formatCount(item.openConversationCount)}
                    </TableCell>
                    <TableCell className={`border-l px-5 py-4 text-right tabular-nums ${CRM_SURFACES.border} ${CRM_SURFACES.textSecondary}`}>
                      {formatCount(item.pendingPaymentCount)}
                    </TableCell>
                    <TableCell className={`border-l px-5 py-4 ${CRM_SURFACES.border}`}>
                      <Badge
                        variant="outline"
                        className={item.saeConnected ? CRM_BADGE_TONES.emerald : CRM_BADGE_TONES.amber}
                      >
                        {item.saeConnected ? "Conectado" : "Sin credenciales"}
                      </Badge>
                    </TableCell>
                    <TableCell className={`border-l px-5 py-4 ${CRM_SURFACES.border}`}>
                      <Badge
                        variant="outline"
                        className={item.status === "suspended" ? CRM_BADGE_TONES.rose : CRM_BADGE_TONES.emerald}
                      >
                        {statusLabel(item.status)}
                      </Badge>
                    </TableCell>
                    <TableCell className={`border-l px-5 py-4 whitespace-normal ${CRM_SURFACES.border}`}>
                      <p className={`truncate text-sm ${item.loginEmail ? CRM_SURFACES.textPrimary : CRM_SURFACES.textMuted}`}>
                        {item.loginEmail || "Sin usuario"}
                      </p>
                    </TableCell>
                    <TableCell className={`border-l px-5 py-4 ${CRM_SURFACES.border}`}>
                      <div className="flex justify-end gap-2">
                        <CrmButton type="button" size="sm" variant="secondary" onClick={() => setDetail(item)}>
                          Ver
                        </CrmButton>
                        {canEdit ? (
                          <CrmButton
                            type="button"
                            size="sm"
                            variant="secondary"
                            aria-label={`Editar ${item.name}`}
                            onClick={() =>
                              setDraft({
                                id: item.id,
                                name: item.name,
                                saeFranchiseName: item.saeFranchiseName || "",
                                status: item.status === "suspended" ? "suspended" : "active",
                                saeConnected: Boolean(item.saeConnected),
                                apiToken: "",
                                apiConnect: "",
                                baseUrl: SAE_DEFAULT_URL,
                                loginEmail: "",
                                loginPassword: "",
                                planCode: item.planCode || "profesional",
                                paymentMethod: "zelle",
                                paymentReference: "",
                              })
                            }
                          >
                            <Pencil className="size-4" aria-hidden="true" />
                          </CrmButton>
                        ) : null}
                        {canEdit ? (
                          <CrmButton
                            type="button"
                            size="sm"
                            variant="secondary"
                            aria-label={`Asignar acceso de ${item.name}`}
                            onClick={() =>
                              setAccess({
                                id: item.id,
                                name: item.name,
                                saeFranchiseName: item.saeFranchiseName || item.name,
                                status: item.status === "suspended" ? "suspended" : "active",
                                email: item.loginEmail || "",
                                password: "",
                                hasLogin: Boolean(item.loginEmail),
                              })
                            }
                          >
                            <KeyRound className="size-4" aria-hidden="true" />
                          </CrmButton>
                        ) : null}
                        <CrmButton
                          type="button"
                          size="sm"
                          variant="secondary"
                          aria-label={`Entrar a ${item.name}`}
                          onClick={() => void handleEnter(item)}
                        >
                          <LogIn className="size-4" aria-hidden="true" />
                        </CrmButton>
                        {canEdit ? (
                          <CrmButton
                            type="button"
                            size="sm"
                            variant="secondary"
                            aria-label={`Eliminar ${item.name}`}
                            onClick={() => setPendingDelete(item)}
                          >
                            <Trash2 className="size-4" aria-hidden="true" />
                          </CrmButton>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={9} className={`py-8 text-center ${CRM_SURFACES.textMuted}`}>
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
            <DialogTitle>{draft?.id ? "Editar franquicia" : "Solicitar sede"}</DialogTitle>
            <DialogDescription>
              {draft?.id
                ? "El nombre SAE debe coincidir con franquiciaNombre."
                : "La sede no se crea todavía. Al enviar, queda el pago en revisión y la organización se crea cuando Innover lo aprueba."}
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
              <Label htmlFor="franchise-plan">Plan de créditos</Label>
              <Select
                value={draft?.planCode || "profesional"}
                disabled={Boolean(draft?.id)}
                onValueChange={(planCode) =>
                  setDraft((current) => current && { ...current, planCode })
                }
              >
                <SelectTrigger id="franchise-plan" aria-label="Plan de créditos de la sede">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className={CRM_MENU}>
                  {BILLING_PLANS.map((plan) => (
                    <SelectItem key={plan.code} value={plan.code} className={CRM_MENU_ITEM}>
                      {plan.name} · {plan.credits.toLocaleString("es-VE")} créditos
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className={`text-xs ${CRM_SURFACES.textMuted}`}>
                {draft?.id
                  ? "Para cambiar el plan, registra el pago en Consumo de esa sede. Innover lo aplica al aprobarlo."
                  : "El cupo de esta sede es independiente y empieza cuando se aprueba el pago."}
              </p>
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
            {draft?.id ? null : (
              <>
                <div className="space-y-2">
                  <Label htmlFor="franchise-login-email">Correo de acceso</Label>
                  <Input
                    id="franchise-login-email"
                    type="email"
                    autoComplete="off"
                    value={draft?.loginEmail || ""}
                    placeholder="encargado@franquicia.com"
                    onChange={(event) =>
                      setDraft((current) => current && { ...current, loginEmail: event.target.value })
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="franchise-login-password">Contraseña</Label>
                  <Input
                    id="franchise-login-password"
                    type="password"
                    autoComplete="new-password"
                    value={draft?.loginPassword || ""}
                    placeholder="Mínimo 6 caracteres"
                    onChange={(event) =>
                      setDraft((current) => current && { ...current, loginPassword: event.target.value })
                    }
                  />
                  <p className={`text-xs ${CRM_SURFACES.textMuted}`}>
                    Con este correo entra en el login del CRM y queda solo en esta franquicia.
                  </p>
                </div>
              </>
            )}
            <div className="space-y-2">
              <Label htmlFor="franchise-sae-token">Api-Token</Label>
              <Input
                id="franchise-sae-token"
                type="password"
                autoComplete="new-password"
                value={draft?.apiToken || ""}
                placeholder={draft?.saeConnected ? "Dejar vacío para conservar el actual" : "Token de SAE"}
                onChange={(event) =>
                  setDraft((current) => current && { ...current, apiToken: event.target.value })
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="franchise-sae-connect">Api-Connect</Label>
              <Input
                id="franchise-sae-connect"
                autoComplete="off"
                value={draft?.apiConnect || ""}
                placeholder={draft?.saeConnected ? "Dejar vacío para conservar el actual" : "ID de empresa"}
                onChange={(event) =>
                  setDraft((current) => current && { ...current, apiConnect: event.target.value })
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="franchise-sae-url">URL de SAE</Label>
              <Input
                id="franchise-sae-url"
                value={draft?.baseUrl || ""}
                onChange={(event) =>
                  setDraft((current) => current && { ...current, baseUrl: event.target.value })
                }
              />
              <p className={`text-xs ${CRM_SURFACES.textMuted}`}>
                {draft?.id && draft.saeConnected
                  ? "SAE ya está conectado. Completa token y Api-Connect solo si vas a reemplazarlos."
                  : "Las credenciales quedan cifradas hasta la aprobación. Entonces se crea la sede y se conecta SAE."}
              </p>
            </div>
            {draft?.id ? null : (
              <>
                <div className="space-y-2">
                  <Label htmlFor="franchise-payment-method">Método de pago</Label>
                  <Select
                    value={draft?.paymentMethod || "zelle"}
                    onValueChange={(paymentMethod) =>
                      setDraft((current) =>
                        current && { ...current, paymentMethod: paymentMethod as PlatformPaymentMethod },
                      )
                    }
                  >
                    <SelectTrigger id="franchise-payment-method" aria-label="Método de pago del plan">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className={CRM_MENU}>
                      {PLATFORM_PAYMENT_METHODS.map((method) => (
                        <SelectItem key={method.id} value={method.id} className={CRM_MENU_ITEM}>
                          {method.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="franchise-payment-reference">Referencia del comprobante</Label>
                  <Input
                    id="franchise-payment-reference"
                    value={draft?.paymentReference || ""}
                    maxLength={80}
                    onChange={(event) =>
                      setDraft((current) => current && { ...current, paymentReference: event.target.value })
                    }
                  />
                </div>
              </>
            )}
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
            <CrmButton
              type="button"
              disabled={
                isSaving
                || !(draft?.name || "").trim()
                || !(draft?.saeFranchiseName || "").trim()
                || (!draft?.id && (!(draft?.loginEmail || "").trim() || (draft?.loginPassword || "").trim().length < 6 || (draft?.paymentReference || "").trim().length < 4))
                || (
                  (!draft?.id || !draft.saeConnected)
                  && (!(draft?.apiToken || "").trim() || !(draft?.apiConnect || "").trim())
                )
              }
              onClick={() => void handleSave()}
            >
              {isSaving ? "Guardando…" : draft?.id ? "Guardar" : "Enviar solicitud"}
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
              <dd className={`font-medium ${CRM_SURFACES.textPrimary}`}>{formatCount(detail?.clientCount)}</dd>
            </div>
            <div>
              <dt className={CRM_SURFACES.textMuted}>Chats abiertos</dt>
              <dd className={`font-medium ${CRM_SURFACES.textPrimary}`}>{detail?.openConversationCount || 0}</dd>
            </div>
            <div>
              <dt className={CRM_SURFACES.textMuted}>Pagos en proceso</dt>
              <dd className={`font-medium ${CRM_SURFACES.textPrimary}`}>{detail?.pendingPaymentCount || 0}</dd>
            </div>
            <div className="col-span-2">
              <dt className={CRM_SURFACES.textMuted}>Plan y consumo del mes</dt>
              <dd className={`font-medium ${CRM_SURFACES.textPrimary}`}>
                {detail?.planName || "Sin plan"}
                {detail?.planName
                  ? ` · ${(detail.usedCredits || 0).toLocaleString("es-VE")} / ${(detail.includedCredits || 0).toLocaleString("es-VE")}`
                  : ""}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className={CRM_SURFACES.textMuted}>Correo de acceso</dt>
              <dd className={`font-medium ${CRM_SURFACES.textPrimary}`}>{detail?.loginEmail || "Sin usuario"}</dd>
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

      <Dialog open={Boolean(access)} onOpenChange={(open) => !open && setAccess(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Acceso de {access?.name}</DialogTitle>
            <DialogDescription>
              Este correo inicia sesión en el login del CRM y entra solo a esta franquicia.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="franchise-access-email">Correo</Label>
              <Input
                id="franchise-access-email"
                type="email"
                autoComplete="off"
                value={access?.email || ""}
                placeholder="encargado@franquicia.com"
                onChange={(event) =>
                  setAccess((current) => current && { ...current, email: event.target.value })
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="franchise-access-password">Contraseña</Label>
              <Input
                id="franchise-access-password"
                type="password"
                autoComplete="new-password"
                value={access?.password || ""}
                placeholder={access?.hasLogin ? "Dejar vacío para conservar la actual" : "Mínimo 6 caracteres"}
                onChange={(event) =>
                  setAccess((current) => current && { ...current, password: event.target.value })
                }
              />
            </div>
          </div>
          <DialogFooter>
            <CrmButton type="button" variant="secondary" onClick={() => setAccess(null)}>
              Cancelar
            </CrmButton>
            <CrmButton
              type="button"
              disabled={
                isSaving
                || !(access?.email || "").trim()
                || (!access?.hasLogin && (access?.password || "").trim().length < 6)
              }
              onClick={() => void handleSaveAccess()}
            >
              {isSaving ? "Guardando…" : "Guardar acceso"}
            </CrmButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(pendingDelete)} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {Array.isArray(pendingDelete)
                ? `Eliminar ${pendingDelete.length} franquicias`
                : `Eliminar ${pendingDelete?.name}`}
            </DialogTitle>
            <DialogDescription>
              {Array.isArray(pendingDelete)
                ? `Se eliminan ${pendingDelete.length} franquicias y, con ellas, sus clientes, chats, tickets y pagos.`
                : `Se elimina ${pendingDelete?.name} y, con ella, sus ${formatCount(pendingDelete?.clientCount)} clientes, chats, tickets y pagos.`}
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
