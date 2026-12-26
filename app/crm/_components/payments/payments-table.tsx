"use client";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CRM_SURFACES, CRM_TABLE } from "../../_lib/crm-theme";
import {
  canApprovePaymentManually,
  canRejectPayment,
  formatPaymentAmount,
  formatPaymentDate,
  formatPaymentDateTime,
  formatPaymentField,
  formatPlanPriceLabel,
  formatSaeStageLabel,
  getPaymentAmountDelta,
  isPaymentReadyForApproval,
  needsSaeAccountSelection,
  PAYMENT_PENDING_LABEL,
  type CrmPayment,
} from "../../_lib/payments";
import { StatusBadge } from "../shared/status-badge";
import { EmptyState } from "../shared/empty-state";
import {
  CheckCircle2,
  Landmark,
  MessageCircle,
  Pencil,
  Wallet,
  XCircle,
} from "lucide-react";
import { CrmButton } from "../shared/crm-button";
import {
  headerSelectState,
  TableSelectCheckbox,
} from "../shared/table-select-checkbox";

interface PaymentsTableProps {
  payments: CrmPayment[];
  updatingId: string | null;
  canReviewPayments?: boolean;
  saeConnected?: boolean;
  selectedIds: string[];
  allSelected: boolean;
  someSelected: boolean;
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: () => void;
  onApprove: (paymentId: string) => void;
  onApproveManual: (paymentId: string) => void;
  onReject: (paymentId: string) => void;
  onEdit: (payment: CrmPayment) => void;
  onConcileSae?: (payment: CrmPayment) => void;
  onOpenChat?: (conversationId: number) => void;
}

const PaymentValue = ({
  value,
  className,
}: {
  value: string;
  className?: string;
}) => (
  <span
    className={
      value === PAYMENT_PENDING_LABEL
        ? `${CRM_SURFACES.textMuted} italic`
        : className
    }>
    {value}
  </span>
);

export const PaymentsTable = ({
  payments,
  updatingId,
  canReviewPayments = true,
  saeConnected = false,
  selectedIds,
  allSelected,
  someSelected,
  onToggleSelect,
  onToggleSelectAll,
  onApprove,
  onApproveManual,
  onReject,
  onEdit,
  onConcileSae,
  onOpenChat,
}: PaymentsTableProps) => {
  if (!payments.length) {
    return (
      <div className={CRM_TABLE}>
        <EmptyState
          icon={Wallet}
          title="Sin comprobantes"
          description="Cuando un asesor o Nova registre un comprobante, aparecerá aquí aunque falten datos."
        />
      </div>
    );
  }

  return (
    <div className={`overflow-hidden ${CRM_TABLE}`}>
      <div className="overflow-x-auto">
        <Table className="min-w-[1280px]">
          <TableHeader>
            <TableRow className={`${CRM_SURFACES.border} hover:bg-transparent`}>
              <TableHead className="w-10">
                <TableSelectCheckbox
                  checked={headerSelectState(allSelected, someSelected)}
                  onCheckedChange={onToggleSelectAll}
                  label="Seleccionar todos los pagos de esta página"
                />
              </TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Fecha</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Cliente</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Cédula</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Monto</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Plan</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Banco</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Referencia</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Factura</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Estado</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>SAE</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>F. Aprobación</TableHead>
              <TableHead className={CRM_SURFACES.textMuted}>Revisión</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {payments.map((payment) => {
              const isUpdating = updatingId === payment.id;
              const clientName = formatPaymentField(payment.client_name);
              const canReject = canRejectPayment(payment);
              const canApprove = isPaymentReadyForApproval(payment);
              const canManual = canApprovePaymentManually(payment);
              const approveHint = canApprove
                ? `Aprobar pago de ${clientName}`
                : "Faltan datos para aprobar este comprobante";
              const manualHint = canManual
                ? `Aprobar manualmente el pago de ${clientName}`
                : "Se requiere un monto válido para aprobar";
              const latestInvoiceDate = payment.latest_invoice_date?.trim()
                ? formatPaymentDate(payment.latest_invoice_date)
                : "—";
              const approvedAt = payment.approved_at?.trim()
                ? formatPaymentDateTime(payment.approved_at)
                : "—";
              const amountDelta = getPaymentAmountDelta(payment);
              const saeLabel = formatSaeStageLabel(payment.sae?.stage);
              const isSaePayment = !String(payment.wispro_client_id || "").trim();
              const showSaeConcile =
                saeConnected &&
                isSaePayment &&
                canReviewPayments &&
                Boolean(onConcileSae) &&
                payment.status !== "RECHAZADO" &&
                payment.status !== "DUPLICADO" &&
                payment.sae?.stage !== "conciliada" &&
                payment.sae?.stage !== "registrada" &&
                !payment.sae?.conciliadoAt;
              const conversationId = Number(payment.conversation_id);
              const hasCrmChat =
                Number.isFinite(conversationId) && conversationId > 0;
              const planLabel = formatPlanPriceLabel(payment.plan_amount);

              return (
                <TableRow
                  key={payment.id}
                  className={`${CRM_SURFACES.border} ${CRM_SURFACES.hover}`}>
                  <TableCell>
                    <TableSelectCheckbox
                      checked={selectedIds.includes(payment.id)}
                      onCheckedChange={() => onToggleSelect(payment.id)}
                      label={`Seleccionar pago de ${clientName}`}
                    />
                  </TableCell>
                  <TableCell>
                    <div className={CRM_SURFACES.textPrimary}>
                      {formatPaymentDate(payment.payment_date)}
                    </div>
                    <div className={`text-[11px] ${CRM_SURFACES.textMuted}`}>
                      {formatPaymentDateTime(payment.created_at)}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className={`font-medium ${CRM_SURFACES.textPrimary}`}>
                      <PaymentValue value={clientName} />
                    </div>
                    {payment.comment ? (
                      <div
                        className={`max-w-48 truncate text-[11px] ${CRM_SURFACES.textMuted}`}>
                        {payment.comment}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell className={`font-mono ${CRM_SURFACES.textSecondary}`}>
                    <PaymentValue value={formatPaymentField(payment.cedula)} />
                  </TableCell>
                  <TableCell className={`font-medium ${CRM_SURFACES.textPrimary}`}>
                    <PaymentValue value={formatPaymentAmount(payment.amount)} />
                    {amountDelta?.kind === "remaining" ? (
                      <div className="text-[11px] text-amber-600 dark:text-amber-300">
                        restante {formatPaymentAmount(amountDelta.amount)}
                      </div>
                    ) : null}
                    {amountDelta?.kind === "credit" ? (
                      <div className="text-[11px] text-emerald-600 dark:text-emerald-300">
                        saldo a favor {formatPaymentAmount(amountDelta.amount)}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell
                    className={
                      planLabel === "—"
                        ? CRM_SURFACES.textMuted
                        : CRM_SURFACES.textSecondary
                    }>
                    {planLabel}
                  </TableCell>
                  <TableCell className={CRM_SURFACES.textSecondary}>
                    <PaymentValue value={formatPaymentField(payment.bank)} />
                  </TableCell>
                  <TableCell className={`font-mono ${CRM_SURFACES.textMuted}`}>
                    <PaymentValue value={formatPaymentField(payment.transaction_code)} />
                  </TableCell>
                  <TableCell>
                    <div
                      className={
                        latestInvoiceDate === "—"
                          ? CRM_SURFACES.textMuted
                          : CRM_SURFACES.textPrimary
                      }
                      title="Fecha de la factura pendiente más reciente">
                      {latestInvoiceDate}
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={payment.status} />
                  </TableCell>
                  <TableCell>
                    {saeLabel ? (
                      <span
                        className={`inline-flex max-w-36 truncate rounded-md px-2 py-0.5 text-[11px] font-medium ${
                          payment.sae?.stage === "conciliada"
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : payment.sae?.stage === "error" ||
                                payment.sae?.stage === "registrada"
                              ? "bg-amber-500/10 text-amber-800 dark:text-amber-200"
                              : "bg-slate-500/10 text-slate-700 dark:text-slate-200"
                        }`}
                        title={payment.sae?.error || saeLabel}>
                        {saeLabel}
                      </span>
                    ) : (
                      <span className={CRM_SURFACES.textMuted}>—</span>
                    )}
                  </TableCell>
                  <TableCell
                    className={
                      approvedAt === "—"
                        ? CRM_SURFACES.textMuted
                        : CRM_SURFACES.textSecondary
                    }>
                    {approvedAt}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      <CrmButton
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={!hasCrmChat || !onOpenChat}
                        className="size-8 cursor-pointer text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700 disabled:cursor-not-allowed dark:text-emerald-400 dark:hover:bg-emerald-950/50 dark:hover:text-emerald-300"
                        title={
                          hasCrmChat
                            ? `Abrir chat de ${clientName}`
                            : "Este pago no tiene chat vinculado"
                        }
                        aria-label={
                          hasCrmChat
                            ? `Abrir chat de ${clientName}`
                            : "Este pago no tiene chat vinculado"
                        }
                        onClick={() => {
                          if (!hasCrmChat || !onOpenChat) return;
                          onOpenChat(conversationId);
                        }}>
                        <MessageCircle className="size-4" aria-hidden="true" />
                      </CrmButton>

                      {canReviewPayments ? (
                        <CrmButton
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-8 cursor-pointer"
                          title={`Editar pago de ${clientName}`}
                          aria-label={`Editar pago de ${clientName}`}
                          onClick={() => onEdit(payment)}>
                          <Pencil className="size-4" aria-hidden="true" />
                        </CrmButton>
                      ) : (
                        <span
                          className="rounded-md bg-slate-500/10 px-2 py-1 text-[11px] font-medium text-muted-foreground"
                          title="Tu rol es Soporte Técnico (modo solo lectura)">
                          Solo lectura
                        </span>
                      )}

                      {canReviewPayments && canReject ? (
                        <>
                          <CrmButton
                            type="button"
                            size="sm"
                            variant="success"
                            disabled={isUpdating || !canApprove}
                            title={
                              saeConnected
                                ? `${approveHint} (envía conciliación a SAE)`
                                : approveHint
                            }
                            onClick={() => onApprove(payment.id)}
                            aria-label={approveHint}>
                            <CheckCircle2 className="size-4" aria-hidden="true" />
                            Aprobar
                          </CrmButton>
                          {showSaeConcile ? (
                            <CrmButton
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={isUpdating}
                              title={`Conciliar en SAE el pago de ${clientName}`}
                              aria-label={`Conciliar en SAE el pago de ${clientName}`}
                              onClick={() => onConcileSae?.(payment)}>
                              <Landmark className="size-4" aria-hidden="true" />
                              Conciliar
                            </CrmButton>
                          ) : null}
                          <CrmButton
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={isUpdating || !canManual}
                            title={manualHint}
                            onClick={() => onApproveManual(payment.id)}
                            aria-label={manualHint}>
                            Manual
                          </CrmButton>
                          <CrmButton
                            type="button"
                            size="sm"
                            variant="danger"
                            disabled={isUpdating}
                            onClick={() => onReject(payment.id)}
                            aria-label={`Rechazar pago de ${clientName}`}>
                            <XCircle className="size-4" aria-hidden="true" />
                            Rechazar
                          </CrmButton>
                        </>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
};
