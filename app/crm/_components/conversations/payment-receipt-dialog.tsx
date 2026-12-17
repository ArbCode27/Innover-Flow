"use client";

import { useEffect, useState } from "react";
import { Link2, Search } from "lucide-react";
import { toast } from "sonner";
import { CrmButton } from "../shared/crm-button";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  resolveBillingSystem,
  type BillingConnections,
  type BillingSystem,
} from "../../_lib/billing-system";
import { CRM_KNOWN_PAYMENT_BANKS } from "../../_lib/payments";
import { saeSearchQuery } from "../../_lib/sae-abonado-query";
import type { Client, Message, WisproSearchResult } from "../../_lib/types";
import { promiseResultMessage, type PaymentPromiseResult } from "@/lib/payment-promise";
import { paymentConfirmationGapMessage } from "../../_lib/payment-success-message";
import { wisproService } from "../../_lib/wispro-service";

type SaeChoice = {
  abonadoId: string;
  nroContrato: string;
  cedula: string;
  nombre: string;
  estadoContrato: string;
};

type WisproChoice = {
  wisproId: string;
  cedula: string;
  nombre: string;
  result: WisproSearchResult | null;
};

type PaymentReceiptDialogProps = {
  message: Message | null;
  client: Client | null;
  connections: BillingConnections & { ready: boolean };
  onAssociateWispro: (result: WisproSearchResult) => Promise<void>;
  onOpenChange: (open: boolean) => void;
  onRegistered: (messageId: number) => void;
};

const todayIso = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Caracas",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const saeChoiceFromClient = (client: Client): SaeChoice | null => {
  const abonadoId = client.sae_abonado_id?.trim();
  if (!abonadoId) return null;
  return {
    abonadoId,
    nroContrato: "",
    cedula: client.cedula || "",
    nombre: client.name,
    estadoContrato: "",
  };
};

const wisproChoiceFromClient = (client: Client): WisproChoice | null => {
  const wisproId = client.wispro_id?.trim();
  if (!wisproId) return null;
  return {
    wisproId,
    cedula: client.cedula || "",
    nombre: client.name,
    result: null,
  };
};

export const PaymentReceiptDialog = ({
  message,
  client,
  connections,
  onAssociateWispro,
  onOpenChange,
  onRegistered,
}: PaymentReceiptDialogProps) => {
  const [preference, setPreference] = useState<BillingSystem | null>(null);
  const [query, setQuery] = useState("");
  const [saeResults, setSaeResults] = useState<SaeChoice[]>([]);
  const [wisproResults, setWisproResults] = useState<WisproSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [saeSelected, setSaeSelected] = useState<SaeChoice | null>(null);
  const [wisproSelected, setWisproSelected] = useState<WisproChoice | null>(null);
  const [amountBs, setAmountBs] = useState("");
  const [amountUsd, setAmountUsd] = useState("");
  const [bank, setBank] = useState<string>(CRM_KNOWN_PAYMENT_BANKS[0]);
  const [otherBank, setOtherBank] = useState("");
  const [reference, setReference] = useState("");
  const [paymentDate, setPaymentDate] = useState(todayIso);
  const [comment, setComment] = useState("");
  const [approveInCrm, setApproveInCrm] = useState(true);
  const [notifyClient, setNotifyClient] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const lockedSystem = resolveBillingSystem({
    wisproId: client?.wispro_id,
    saeAbonadoId: client?.sae_abonado_id,
    connections,
    preference: null,
  });
  const system = lockedSystem ?? preference;
  const showSelector =
    connections.ready && connections.wispro && connections.sae && lockedSystem === null;

  useEffect(() => {
    if (!message) return;
    setPreference(null);
    setQuery("");
    setSaeResults([]);
    setWisproResults([]);
    setSearchError(null);
    setSaeSelected(client ? saeChoiceFromClient(client) : null);
    setWisproSelected(client ? wisproChoiceFromClient(client) : null);
    setAmountBs("");
    setAmountUsd("");
    setBank(CRM_KNOWN_PAYMENT_BANKS[0]);
    setOtherBank("");
    setReference("");
    setPaymentDate(todayIso());
    setComment("");
    setApproveInCrm(true);
    setNotifyClient(true);
  }, [message, client]);

  useEffect(() => {
    const abonadoId = client?.sae_abonado_id?.trim();
    const cedula = client?.cedula?.replace(/\D/g, "") || "";
    if (!message || system !== "sae" || !abonadoId || cedula.length < 4) return;
    let cancelled = false;
    const loadLinked = async () => {
      try {
        const response = await fetch("/api/crm/sae/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cedula, limit: 20 }),
        });
        const payload = (await response.json()) as {
          data?: Array<{
            abonadoId: string;
            nroContrato: string;
            cedula: string;
            nombreAbonado: string;
            estadoContrato: string;
          }>;
        };
        const match = (payload.data || []).find((item) => item.abonadoId === abonadoId);
        if (cancelled || !response.ok || !match) return;
        setSaeSelected({
          abonadoId: match.abonadoId,
          nroContrato: match.nroContrato,
          cedula: match.cedula || client?.cedula || "",
          nombre: match.nombreAbonado || client?.name || "",
          estadoContrato: match.estadoContrato || "",
        });
      } catch {
        // The local link is enough to keep the abonado selected.
      }
    };
    void loadLinked();
    return () => {
      cancelled = true;
    };
  }, [message, client, system]);

  useEffect(() => {
    if (!message || !system) return;
    const selected = system === "sae" ? saeSelected : wisproSelected;
    if (selected) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const run = async () => {
        setIsSearching(true);
        setSearchError(null);
        try {
          if (system === "sae") {
            const filters = saeSearchQuery(query);
            if (!filters) {
              setSaeResults([]);
              return;
            }
            const response = await fetch("/api/crm/sae/search", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...filters, limit: 8 }),
            });
            const payload = (await response.json()) as {
              data?: Array<{
                abonadoId: string;
                nroContrato: string;
                cedula: string;
                nombreAbonado: string;
                estadoContrato: string;
              }>;
              error?: string;
            };
            if (cancelled) return;
            if (!response.ok) {
              setSaeResults([]);
              setSearchError(payload.error || "No se pudo consultar SAE");
              return;
            }
            setSaeResults(
              (payload.data || []).map((item) => ({
                abonadoId: item.abonadoId,
                nroContrato: item.nroContrato,
                cedula: item.cedula,
                nombre: item.nombreAbonado,
                estadoContrato: item.estadoContrato,
              })),
            );
            return;
          }

          const digits = query.replace(/\D/g, "");
          const compact = query.replace(/\s/g, "");
          const isDocument = digits.length >= 5 && digits.length >= compact.length - 2;
          if (!isDocument && query.trim().length < 3) {
            setWisproResults([]);
            return;
          }
          const results = isDocument
            ? await wisproService.search({ cedula: digits })
            : await wisproService.search({ name: query.trim() });
          if (!cancelled) setWisproResults(results);
        } catch (error) {
          if (!cancelled) {
            setSaeResults([]);
            setWisproResults([]);
            setSearchError(error instanceof Error ? error.message : "No se pudo consultar la ficha");
          }
        } finally {
          if (!cancelled) setIsSearching(false);
        }
      };
      void run();
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, message, system, saeSelected, wisproSelected]);

  const receptorBank = otherBank.trim() || bank;
  const hasAmount =
    Number(amountBs.replace(",", ".")) > 0 || Number(amountUsd.replace(",", ".")) > 0;
  const activeCedula = system === "wispro" ? wisproSelected?.cedula : saeSelected?.cedula;
  const canSubmit = Boolean(
    system &&
      activeCedula &&
      (system === "wispro" ? wisproSelected : saeSelected) &&
      hasAmount &&
      receptorBank &&
      reference.trim() &&
      paymentDate &&
      connections.ready,
  );

  const handleSelectSystem = (next: BillingSystem) => {
    setPreference(next);
    setQuery("");
    setSaeResults([]);
    setWisproResults([]);
    setSearchError(null);
  };

  const handleSubmit = async () => {
    if (!message || !system || !canSubmit) return;
    setIsSubmitting(true);
    try {
      if (
        system === "wispro" &&
        wisproSelected?.result &&
        client?.wispro_id !== wisproSelected.wisproId
      ) {
        await onAssociateWispro(wisproSelected.result);
      }
      const response = await fetch("/api/crm/payments/manual-receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messageId: message.id,
          conversationId: message.conversation_id,
          system,
          saeAbonadoId: saeSelected?.abonadoId || "",
          nroContrato: saeSelected?.nroContrato || "",
          wisproClientId: wisproSelected?.wisproId || "",
          cedula: activeCedula,
          clientName: system === "wispro" ? wisproSelected?.nombre : saeSelected?.nombre,
          amountBs,
          amountUsd,
          bank: receptorBank,
          transactionCode: reference,
          paymentDate,
          comment,
          approveInCrm,
          notifyClient: approveInCrm && notifyClient,
        }),
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        error?: string;
        saeWarning?: string | null;
        promise?: PaymentPromiseResult | null;
        client_notice_skipped?: string | null;
      };
      if (!response.ok || payload.ok === false) {
        throw new Error(payload.error || "No se pudo registrar el pago");
      }
      onRegistered(message.id);
      if (payload.saeWarning) {
        toast.warning(payload.saeWarning);
      } else if (system === "sae" && approveInCrm) {
        const extra = promiseResultMessage(payload.promise);
        toast.success(
          extra ? `Pago conciliado y aprobado. ${extra}` : "Pago conciliado y aprobado",
        );
      } else {
        toast.success(system === "wispro" ? "Pago registrado en Wispro" : "Pago registrado en SAE");
      }
      const gap = paymentConfirmationGapMessage(payload.client_notice_skipped);
      if (gap) toast.warning(gap);
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo registrar el pago");
    } finally {
      setIsSubmitting(false);
    }
  };

  const systemLabel = system === "wispro" ? "Wispro" : system === "sae" ? "SAE" : "facturación";

  return (
    <Dialog open={Boolean(message)} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(92vh,880px)] flex-col gap-4 overflow-hidden sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Registrar pago de comprobante</DialogTitle>
          <DialogDescription>
            {connections.ready
              ? `El pago se registra en ${systemLabel} y se guarda en el CRM.`
              : "Revisando qué sistema de facturación está conectado."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto pr-1 md:grid-cols-[220px_1fr]">
          <div className="overflow-hidden rounded-xl border border-border/70 bg-muted/30">
            {message?.media_url ? (
              <img
                src={message.media_url}
                alt="Comprobante enviado por el cliente"
                className="h-full max-h-80 w-full object-contain"
              />
            ) : (
              <p className="p-4 text-sm text-muted-foreground">Sin imagen del comprobante</p>
            )}
          </div>

          <div className="grid gap-4">
            <div>
              <p className="text-sm font-medium">{client?.name || "Sin cliente en el chat"}</p>
              <p className="text-xs text-muted-foreground">{client?.phone || "Sin teléfono"}</p>
            </div>

            {connections.ready && !connections.wispro && !connections.sae ? (
              <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Conecta Wispro o SAE antes de registrar el pago.
              </p>
            ) : null}

            {showSelector ? (
              <div className="flex gap-2" role="group" aria-label="Sistema de facturación">
                {(["wispro", "sae"] as const).map((item) => (
                  <CrmButton
                    key={item}
                    type="button"
                    variant={system === item ? "primary" : "secondary"}
                    className="h-8 px-3 text-xs"
                    onClick={() => handleSelectSystem(item)}
                  >
                    {item === "wispro" ? "Wispro" : "SAE"}
                  </CrmButton>
                ))}
              </div>
            ) : null}

            {system === "sae" && saeSelected ? (
              <div className="flex items-start justify-between gap-3 rounded-xl border border-border/70 p-3">
                <div>
                  <p className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-300">
                    <Link2 className="size-3.5" aria-hidden="true" />
                    Vinculado a SAE
                  </p>
                  <p className="mt-1 text-sm font-medium">{saeSelected.nombre}</p>
                  <p className="text-xs text-muted-foreground">
                    {saeSelected.cedula || "Sin cédula"}
                    {saeSelected.nroContrato ? ` · Contrato ${saeSelected.nroContrato}` : ""}
                    {saeSelected.estadoContrato ? ` · ${saeSelected.estadoContrato}` : ""}
                  </p>
                </div>
                <CrmButton
                  type="button"
                  variant="ghost"
                  className="h-8 px-2 text-xs"
                  onClick={() => {
                    setSaeSelected(null);
                    setQuery("");
                    setSaeResults([]);
                  }}
                >
                  Cambiar
                </CrmButton>
              </div>
            ) : null}

            {system === "wispro" && wisproSelected ? (
              <div className="flex items-start justify-between gap-3 rounded-xl border border-border/70 p-3">
                <div>
                  <p className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-300">
                    <Link2 className="size-3.5" aria-hidden="true" />
                    Vinculado a Wispro
                  </p>
                  <p className="mt-1 text-sm font-medium">{wisproSelected.nombre}</p>
                  <p className="text-xs text-muted-foreground">{wisproSelected.cedula || "Sin cédula"}</p>
                </div>
                <CrmButton
                  type="button"
                  variant="ghost"
                  className="h-8 px-2 text-xs"
                  onClick={() => {
                    setWisproSelected(null);
                    setQuery("");
                    setWisproResults([]);
                  }}
                >
                  Cambiar
                </CrmButton>
              </div>
            ) : null}

            {system && ((system === "sae" && !saeSelected) || (system === "wispro" && !wisproSelected)) ? (
              <div className="grid gap-2">
                <Label htmlFor="billing-client-search">
                  {system === "sae" ? "Buscar abonado en SAE" : "Buscar cliente en Wispro"}
                </Label>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" aria-hidden="true" />
                  <Input
                    id="billing-client-search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Nombre o cédula"
                    className="pl-9"
                    autoComplete="off"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {isSearching ? "Consultando…" : "Escribe el nombre o la cédula."}
                </p>
                {searchError ? <p className="text-xs text-rose-600">{searchError}</p> : null}
                {system === "sae" && saeResults.length ? (
                  <ul className="grid max-h-40 gap-1 overflow-y-auto">
                    {saeResults.map((item) => (
                      <li key={item.abonadoId}>
                        <button
                          type="button"
                          className="w-full rounded-lg border border-border/70 px-3 py-2 text-left text-sm hover:bg-muted/50"
                          onClick={() => setSaeSelected(item)}
                        >
                          <span className="block font-medium">{item.nombre}</span>
                          <span className="text-xs text-muted-foreground">
                            {item.cedula} · Contrato {item.nroContrato || "—"} · {item.estadoContrato || "Sin estado"}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {system === "wispro" && wisproResults.length ? (
                  <ul className="grid max-h-40 gap-1 overflow-y-auto">
                    {wisproResults.map((item) => (
                      <li key={item.customer.id}>
                        <button
                          type="button"
                          className="w-full rounded-lg border border-border/70 px-3 py-2 text-left text-sm hover:bg-muted/50"
                          onClick={() =>
                            setWisproSelected({
                              wisproId: item.customer.id,
                              cedula: item.customer.national_identification_number,
                              nombre: item.customer.name,
                              result: item,
                            })
                          }
                        >
                          <span className="block font-medium">{item.customer.name}</span>
                          <span className="text-xs text-muted-foreground">
                            {item.customer.national_identification_number || "Sin cédula"}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="payment-amount-bs">Monto en bolívares</Label>
                <Input id="payment-amount-bs" inputMode="decimal" value={amountBs} onChange={(event) => setAmountBs(event.target.value)} placeholder="26796.30" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="payment-amount-usd">Monto en dólares</Label>
                <Input id="payment-amount-usd" inputMode="decimal" value={amountUsd} onChange={(event) => setAmountUsd(event.target.value)} placeholder="25.10" />
              </div>
            </div>

            <div className="grid gap-2">
              <p className="text-sm font-medium">Banco receptor</p>
              <div className="flex flex-wrap gap-2">
                {CRM_KNOWN_PAYMENT_BANKS.map((item) => (
                  <CrmButton
                    key={item}
                    type="button"
                    variant={bank === item && !otherBank.trim() ? "primary" : "secondary"}
                    className="h-8 px-3 text-xs"
                    onClick={() => {
                      setBank(item);
                      setOtherBank("");
                    }}
                  >
                    {item}
                  </CrmButton>
                ))}
              </div>
              <Input value={otherBank} onChange={(event) => setOtherBank(event.target.value)} placeholder="O escribe otro método o banco" aria-label="Otro banco receptor" />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="payment-reference">Referencia</Label>
                <Input id="payment-reference" value={reference} onChange={(event) => setReference(event.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="payment-date">Fecha del pago</Label>
                <Input id="payment-date" type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} />
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="payment-note">Nota</Label>
              <Textarea id="payment-note" value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Pago mensualidad contrato" rows={2} />
            </div>

            <div className="grid gap-3">
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>
                  <span className="block font-medium">Aprobar en el CRM</span>
                  <span className="text-xs text-muted-foreground">
                    Guarda el pago como aprobado. En SAE se envía la conciliación (no el reporte).
                  </span>
                </span>
                <Switch checked={approveInCrm} onCheckedChange={setApproveInCrm} aria-label="Aprobar en el CRM" />
              </label>
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>
                  <span className="block font-medium">Notificar al cliente por WhatsApp</span>
                  <span className="text-xs text-muted-foreground">Envía la confirmación cuando el pago queda aprobado.</span>
                </span>
                <Switch checked={notifyClient} onCheckedChange={setNotifyClient} disabled={!approveInCrm} aria-label="Notificar al cliente por WhatsApp" />
              </label>
            </div>
          </div>
        </div>

        <DialogFooter>
          <CrmButton type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Cancelar
          </CrmButton>
          <CrmButton type="button" onClick={() => void handleSubmit()} disabled={!canSubmit || isSubmitting}>
            {isSubmitting ? "Guardando…" : approveInCrm ? "Confirmar y aprobar" : "Registrar pago"}
          </CrmButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
