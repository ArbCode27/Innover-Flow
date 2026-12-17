"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Landmark } from "lucide-react";
import { toast } from "sonner";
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
import type { StatementPreview } from "../../_lib/bank-statement";
import { CRM_SURFACES } from "../../_lib/crm-theme";
import { CrmButton } from "../shared/crm-button";

type StatementBankOption = {
  id: string;
  name: string;
};

type ApplyOutcome = {
  paymentId: string;
  clientName: string | null;
  ok: boolean;
  message: string;
};

const caracasToday = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Caracas",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const formatBs = (amount: number) =>
  `Bs ${new Intl.NumberFormat("es-VE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)}`;

const heldLabel = (reason: StatementPreview["held"][number]["reason"]) => {
  if (reason === "ambiguous") return "Ambiguo";
  if (reason === "conciliado") return "Ya conciliado";
  return "Sin conciliar por API";
};

interface PaymentsStatementDialogProps {
  open: boolean;
  agentId: number | null;
  onOpenChange: (open: boolean) => void;
  onCompleted: () => void;
}

export const PaymentsStatementDialog = ({
  open,
  agentId,
  onOpenChange,
  onCompleted,
}: PaymentsStatementDialogProps) => {
  const fileId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const today = caracasToday();
  const [banks, setBanks] = useState<StatementBankOption[]>([]);
  const [banksError, setBanksError] = useState<string | null>(null);
  const [bankId, setBankId] = useState("");
  const [paymentFrom, setPaymentFrom] = useState(today);
  const [paymentTo, setPaymentTo] = useState(today);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<StatementPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<ApplyOutcome[]>([]);

  const reset = () => {
    const nextToday = caracasToday();
    setBankId("");
    setPaymentFrom(nextToday);
    setPaymentTo(nextToday);
    setFile(null);
    setPreview(null);
    setError(null);
    setProgress(null);
    setOutcomes([]);
    if (fileRef.current) fileRef.current.value = "";
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const loadBanks = async () => {
      try {
        const response = await fetch("/api/crm/payments/statement/banks", { cache: "no-store" });
        const payload = (await response.json()) as {
          banks?: StatementBankOption[];
          error?: string;
        };
        if (!response.ok) throw new Error(payload.error || "No se pudieron cargar los bancos");
        if (!cancelled) {
          setBanks(payload.banks || []);
          setBanksError(null);
        }
      } catch (loadError) {
        if (!cancelled) {
          setBanks([]);
          setBanksError(
            loadError instanceof Error ? loadError.message : "No se pudieron cargar los bancos",
          );
        }
      }
    };
    void loadBanks();
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleOpenChange = (next: boolean) => {
    if (isApplying) return;
    if (!next) reset();
    onOpenChange(next);
  };

  const handleAnalyze = async () => {
    if (!agentId || !bankId || !file) return;
    setIsAnalyzing(true);
    setError(null);
    setPreview(null);
    setOutcomes([]);
    try {
      const body = new FormData();
      body.set("bank", bankId);
      body.set("payment_from", paymentFrom);
      body.set("payment_to", paymentTo);
      body.set("agent_id", String(agentId));
      body.set("file", file);
      const response = await fetch("/api/crm/payments/statement", { method: "POST", body });
      const payload = (await response.json()) as StatementPreview & { error?: string };
      if (!response.ok) throw new Error(payload.error || "No se pudo analizar el estado de cuenta");
      setPreview(payload);
    } catch (analyzeError) {
      setError(
        analyzeError instanceof Error
          ? analyzeError.message
          : "No se pudo analizar el estado de cuenta",
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleReconcile = async () => {
    if (!agentId || !preview?.canReconcile || !preview.account) return;
    setIsApplying(true);
    setOutcomes([]);
    const nextOutcomes: ApplyOutcome[] = [];
    try {
      for (let index = 0; index < preview.ready.length; index += 1) {
        const item = preview.ready[index];
        setProgress(
          `Conciliando ${index + 1} de ${preview.ready.length}: ${item.clientName || item.reference}`,
        );
        try {
          const response = await fetch("/api/crm/payments/statement/apply", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
            payment_id: item.paymentId,
            account_id: preview.account.id,
            bank: bankId,
            reference: item.reference,
            amount: item.amount,
            agent_id: agentId,
            }),
          });
          const payload = (await response.json()) as {
            ok?: boolean;
            clientNotified?: boolean;
            error?: string | null;
          };
          nextOutcomes.push({
            paymentId: item.paymentId,
            clientName: item.clientName,
            ok: Boolean(payload.ok),
            message: payload.ok
              ? payload.clientNotified
                ? "Conciliado, aprobado y confirmado"
                : "Conciliado y aprobado"
              : payload.error || "No se pudo conciliar",
          });
        } catch (itemError) {
          nextOutcomes.push({
            paymentId: item.paymentId,
            clientName: item.clientName,
            ok: false,
            message:
              itemError instanceof Error ? itemError.message : "No se pudo conciliar",
          });
        }
        setOutcomes([...nextOutcomes]);
      }
      const failed = nextOutcomes.filter((item) => !item.ok).length;
      const succeeded = nextOutcomes.length - failed;
      if (succeeded) toast.success(`Se conciliaron ${succeeded} pagos`);
      if (failed) toast.warning(`${failed} pagos necesitan revisión`);
      onCompleted();
    } finally {
      setProgress(null);
      setIsApplying(false);
    }
  };

  const rangeInvalid =
    !paymentFrom || !paymentTo || paymentFrom > paymentTo || paymentFrom > today || paymentTo > today;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Conciliar con estado de cuenta</DialogTitle>
          <DialogDescription>
            Elige el banco receptor, el rango y el archivo. Solo se aprueban los pagos listos.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="statement-bank">Banco receptor</Label>
            <Select
              value={bankId || undefined}
              onValueChange={(value) => {
                setBankId(value);
                setPreview(null);
                setError(null);
              }}
              disabled={isAnalyzing || isApplying || banks.length === 0}
            >
              <SelectTrigger id="statement-bank" className="w-full" aria-label="Banco receptor">
                <SelectValue placeholder="Elige el banco" />
              </SelectTrigger>
              <SelectContent>
                {banks.map((bank) => (
                  <SelectItem key={bank.id} value={bank.id}>
                    {bank.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {banksError ? (
              <p className="text-xs text-red-700 dark:text-red-300" role="alert">
                {banksError}
              </p>
            ) : null}
            {!banksError && banks.length === 0 ? (
              <p className={`text-xs ${CRM_SURFACES.textMuted}`}>
                No hay bancos marcados para verificar por estado de cuenta.
              </p>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="statement-from">Desde</Label>
              <Input
                id="statement-from"
                type="date"
                max={today}
                value={paymentFrom}
                disabled={isAnalyzing || isApplying}
                onChange={(event) => {
                  setPaymentFrom(event.target.value);
                  setPreview(null);
                }}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="statement-to">Hasta</Label>
              <Input
                id="statement-to"
                type="date"
                max={today}
                value={paymentTo}
                disabled={isAnalyzing || isApplying}
                onChange={(event) => {
                  setPaymentTo(event.target.value);
                  setPreview(null);
                }}
              />
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={fileId}>Estado de cuenta</Label>
            <Input
              id={fileId}
              ref={fileRef}
              type="file"
              accept=".xls,.xlsx,.csv,.tsv,.txt,text/csv,text/plain,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={!bankId || isAnalyzing || isApplying}
              aria-label="Archivo de estado de cuenta"
              onChange={(event) => {
                setFile(event.target.files?.[0] || null);
                setPreview(null);
                setError(null);
              }}
            />
            <p className={`text-xs ${CRM_SURFACES.textMuted}`}>
              .xls, .xlsx, .csv, .tsv o .txt, máximo 8 MB.
            </p>
          </div>

          {error ? (
            <p className="rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-500/40 dark:bg-red-950/40 dark:text-red-100" role="alert">
              {error}
            </p>
          ) : null}

          {preview ? (
            <div className="grid gap-3 text-sm">
              <div className={`rounded-xl border p-3 ${CRM_SURFACES.border}`}>
                <p>
                  Cuenta:{" "}
                  <span className="font-medium">
                    {preview.account
                      ? `${preview.account.bank} · ${preview.account.accountNumber}`
                      : "Sin cuenta resuelta"}
                  </span>
                </p>
                <p>
                  Período: {preview.paymentFrom} al {preview.paymentTo}
                </p>
                <p>
                  Listos: {preview.ready.length} · En espera: {preview.held.length} · Faltantes:{" "}
                  {preview.missing.length}
                </p>
              </div>
              {preview.blockReason ? (
                <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100" role="status">
                  {preview.blockReason}
                </p>
              ) : null}
              {preview.warnings.map((warning) => (
                <p
                  key={warning}
                  className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100"
                >
                  {warning}
                </p>
              ))}
              {preview.ready.length ? (
                <div>
                  <p className="mb-1 font-medium">Listos</p>
                  <ul className="grid gap-1">
                    {preview.ready.map((item) => (
                      <li key={item.paymentId}>
                        {item.clientName || "Sin nombre"} · {item.reference} · {formatBs(item.amount)}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {preview.held.length ? (
                <div>
                  <p className="mb-1 font-medium">En espera</p>
                  <ul className="grid gap-1">
                    {preview.held.map((item, index) => (
                      <li key={`${item.reference}-${index}`}>
                        {heldLabel(item.reason)} · {item.reference} · {formatBs(item.amount)}
                        {item.clients.length ? ` · ${item.clients.join(", ")}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {preview.missing.length ? (
                <div>
                  <p className="mb-1 font-medium">Faltantes</p>
                  <ul className="grid gap-1">
                    {preview.missing.map((item, index) => (
                      <li key={`${item.reference}-${index}`}>
                        {item.reference} · {formatBs(item.amount)}
                        {item.description ? ` · ${item.description}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}

          {progress ? <p role="status">{progress}</p> : null}
          {outcomes.length ? (
            <ul className="grid gap-1 text-sm">
              {outcomes.map((item) => (
                <li key={item.paymentId} className={item.ok ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}>
                  {item.clientName || item.paymentId}: {item.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <CrmButton
            type="button"
            variant="secondary"
            disabled={isApplying}
            onClick={() => handleOpenChange(false)}
          >
            Cerrar
          </CrmButton>
          <CrmButton
            type="button"
            variant="secondary"
            disabled={!bankId || !file || rangeInvalid || isAnalyzing || isApplying}
            onClick={() => void handleAnalyze()}
          >
            {isAnalyzing ? "Analizando…" : "Analizar"}
          </CrmButton>
          <CrmButton
            type="button"
            disabled={!preview?.canReconcile || isApplying || isAnalyzing}
            onClick={() => void handleReconcile()}
            aria-label="Conciliar pagos listos"
          >
            <Landmark className="size-4" aria-hidden="true" />
            {isApplying ? "Conciliando…" : "Conciliar"}
          </CrmButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
