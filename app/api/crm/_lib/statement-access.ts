import type { NextRequest } from "next/server";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { assertCrmPaymentReviewer } from "@/app/api/crm/_lib/payment-review-access";

export const assertStatementReviewer = async (request: NextRequest, agentId: number) => {
  const result = await assertCrmPaymentReviewer(request);
  if (result.context.agentId !== agentId) {
    throw new CrmAuthError("No puedes conciliar pagos en nombre de otro asesor", 403);
  }
  return result;
};

export const caracasTodayIso = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Caracas",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
