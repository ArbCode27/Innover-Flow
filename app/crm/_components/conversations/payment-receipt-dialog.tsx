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
import { CRM_KNOWN_PAYMENT_BANKS } from "../../_lib/payments";
import { saeSearchQuery } from "../../_lib/sae-abonado-query";
import type { Client, Message } from "../../_lib/types";

type SaeChoice = {
  abonadoId: string;
  nroContrato: string;
  cedula: string;
  nombre: string;
  estadoContrato: string;
};

type PaymentReceiptDialogProps = {
  message: Message | null;
  client: Client | null;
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

const choiceFromClient = (client: Client): SaeChoice | null => {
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

export const PaymentReceiptDialog = ({
  message,
  client,
  onOpenChange,
  onRegistered,
}: PaymentReceiptDialogProps) => {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SaeChoice[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selected, setSelected] = useState<SaeChoice | null>(null);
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

  useEffect(() => {
    if (!message) return;
    setQuery("");
    setResults([]);
    setSearchError(null);
    setSelected(client ? choiceFromClient(client) : null);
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
    if (!message || !abonadoId || cedula.length < 4) return;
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
        const match = (payload.data || []).find(
          (item) => item.abonadoId === abonadoId,
        );
        if (cancelled || !response.ok || !match) return;
        setSelected({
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
  }, [message, client]);

  useEffect(() => {
    if (!message || selected) return;
    const filters = saeSearchQuery(query);
    if (!filters) {
      setResults([]);
      setSearchError(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const run = async () => {
        setIsSearching(true);
        setSearchError(null);
        try {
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
            setResults([]);
            setSearchError(payload.error || "No se pudo consultar SAE");
            return;
          }
          setResults(
            (payload.data || []).map((item) => ({
              abonadoId: item.abonadoId,
              nroContrato: item.nroContrato,
              cedula: item.cedula,
              nombre: item.nombreAbonado,
              estadoContrato: item.estadoContrato,
            })),
          );
        } catch {
          if (!cancelled) {
            setResults([]);
            setSearchError("No se pudo consultar SAE");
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
  }, [query, message, selected]);

  const receptorBank = otherBank.trim() || bank;
  const canSubmit = Boolean(
    selected &&
      (Number(amountBs.replace(",", ".")) > 0 ||
        Number(amountUsd.replace(",", ".")) > 0) &&
      receptorBank &&
      reference.trim() &&
      paymentDate,
  );

  const handleSubmit = async () => {
    if (!message || !selected || !canSubmit) return;
    setIsSubmitting(true);
    try {
      const response = await fetch("/api/crm/payments/manual-receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messageId: message.id,
          conversationId: message.conversation_id,
          saeAbonadoId: selected.abonadoId,
          nroContrato: selected.nroContrato,
          cedula: selected.cedula,
          clientName: selected.nombre,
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
      };
      if (!response.ok || payload.ok === false) {
        throw new Error(payload.error || "No se pudo registrar el pago");
      }
      onRegistered(message.id);
      if (payload.saeWarning) {
        toast.warning(payload.saeWarning);
      } else {
        toast.success("Pago registrado en SAE");
      }
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo registrar el pago");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={Boolean(message)} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(92vh,880px)] flex-col gap-4 overflow-hidden sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Registrar pago de comprobante</DialogTitle>
          <DialogDescription>
            El pago se asocia al abonado de SAE y se guarda en el CRM.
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
              <p className="text-sm font-medium">{client?.name || selected?.nombre || "Sin cliente en el chat"}</p>
              <p className="text-xs text-muted-foreground">{client?.phone || "Sin teléfono"}</p>
            </div>

            {selected ? (
              <div className="flex items-start justify-between gap-3 rounded-xl border border-border/70 p-3">
                <div>
                  <p className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-300">
                    <Link2 className="size-3.5" aria-hidden="true" />
                    Vinculado a SAE
                  </p>
                  <p className="mt-1 text-sm font-medium">{selected.nombre}</p>
                  <p className="text-xs text-muted-foreground">
                    {selected.cedula || "Sin cédula"}
                    {selected.nroContrato ? ` · Contrato ${selected.nroContrato}` : ""}
                    {selected.estadoContrato ? ` · ${selected.estadoContrato}` : ""}
                  </p>
                </div>
                <CrmButton
                  type="button"
                  variant="ghost"
                  className="h-8 px-2 text-xs"
                  onClick={() => {
                    setSelected(null);
                    setQuery("");
                    setResults([]);
                  }}
                >
                  Cambiar
                </CrmButton>
              </div>
            ) : (
              <div className="grid gap-2">
                <Label htmlFor="sae-abonado-search">Buscar abonado en SAE</Label>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" aria-hidden="true" />
                  <Input
                    id="sae-abonado-search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Nombre o cédula"
                    className="pl-9"
                    autoComplete="off"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {isSearching ? "Consultando SAE…" : "Escribe al menos 3 letras o 4 dígitos."}
                </p>
                {searchError ? <p className="text-xs text-rose-600">{searchError}</p> : null}
                {results.length ? (
                  <ul className="grid max-h-40 gap-1 overflow-y-auto">
                    {results.map((item) => (
                      <li key={item.abonadoId}>
                        <button
                          type="button"
                          className="w-full rounded-lg border border-border/70 px-3 py-2 text-left text-sm hover:bg-muted/50"
                          onClick={() => setSelected(item)}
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
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="payment-amount-bs">Monto en bolívares</Label>
                <Input
                  id="payment-amount-bs"
                  inputMode="decimal"
                  value={amountBs}
                  onChange={(event) => setAmountBs(event.target.value)}
                  placeholder="26796.30"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="payment-amount-usd">Monto en dólares</Label>
                <Input
                  id="payment-amount-usd"
                  inputMode="decimal"
                  value={amountUsd}
                  onChange={(event) => setAmountUsd(event.target.value)}
                  placeholder="25.10"
                />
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
              <Input
                value={otherBank}
                onChange={(event) => setOtherBank(event.target.value)}
                placeholder="O escribe otro método o banco"
                aria-label="Otro banco receptor"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="payment-reference">Referencia</Label>
                <Input
                  id="payment-reference"
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="payment-date">Fecha del pago</Label>
                <Input
                  id="payment-date"
                  type="date"
                  value={paymentDate}
                  onChange={(event) => setPaymentDate(event.target.value)}
                />
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="payment-note">Nota</Label>
              <Textarea
                id="payment-note"
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                placeholder="Pago mensualidad contrato"
                rows={2}
              />
            </div>

            <div className="grid gap-3">
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>
                  <span className="block font-medium">Aprobar en el CRM</span>
                  <span className="text-xs text-muted-foreground">
                    Guarda el pago como aprobado. El reporte en SAE se envía igual.
                  </span>
                </span>
                <Switch
                  checked={approveInCrm}
                  onCheckedChange={setApproveInCrm}
                  aria-label="Aprobar en el CRM"
                />
              </label>
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>
                  <span className="block font-medium">Notificar al cliente por WhatsApp</span>
                  <span className="text-xs text-muted-foreground">
                    Envía la confirmación cuando el pago queda aprobado.
                  </span>
                </span>
                <Switch
                  checked={notifyClient}
                  onCheckedChange={setNotifyClient}
                  disabled={!approveInCrm}
                  aria-label="Notificar al cliente por WhatsApp"
                />
              </label>
            </div>
          </div>
        </div>

        <DialogFooter>
          <CrmButton type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Cancelar
          </CrmButton>
          <CrmButton type="button" onClick={() => void handleSubmit()} disabled={!canSubmit || isSubmitting}>
            {isSubmitting
              ? "Guardando…"
              : approveInCrm
                ? "Confirmar y aprobar"
                : "Registrar en SAE"}
          </CrmButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
