import { NextRequest, NextResponse } from "next/server";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { readFranchiseCreditUsage } from "@/app/api/crm/_lib/organization-credits";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { billingPlanByCode } from "@/lib/billing/plans";
import { requirePlatformAdmin } from "../_lib/require-platform-admin";

type OrganizationRow = {
  id: string;
  name: string;
  slug: string;
  status: string;
  parent_organization_id: string | null;
  created_at: string;
};

type SubscriptionRow = {
  organization_id: string;
  plan_code: string;
  status: string;
  overage_policy: string;
  payment_exempt?: boolean;
};

type PaymentRow = {
  id: string;
  organization_id: string;
  sede_request_id: string | null;
  kind: string;
  plan_code: string;
  amount_usd: number | string;
  method: string;
  reference: string;
  note: string | null;
  status: string;
  rejection_reason: string | null;
  created_at: string;
};

type SedeRequestRow = {
  id: string;
  parent_organization_id: string;
  name: string;
  sae_franchise_name: string;
  plan_code: string;
  status: string;
  created_organization_id: string | null;
  rejection_reason: string | null;
  created_at: string;
};

export const GET = async (request: NextRequest) => {
  try {
    await requirePlatformAdmin(request);
    const supabase = getSupabaseAdmin();

    const organizationsQuery = await supabase
      .from("organizations")
      .select("id, name, slug, status, parent_organization_id, created_at")
      .order("created_at", { ascending: false });
    if (organizationsQuery.error) throw organizationsQuery.error;
    const organizations = (organizationsQuery.data || []) as OrganizationRow[];

    const subscriptionsQuery = await supabase
      .from("organization_subscriptions")
      .select("organization_id, plan_code, status, overage_policy, payment_exempt");
    if (subscriptionsQuery.error) throw subscriptionsQuery.error;
    const subscriptions = (subscriptionsQuery.data || []) as SubscriptionRow[];

    const paymentsQuery = await supabase
      .from("platform_payments")
      .select("id, organization_id, sede_request_id, kind, plan_code, amount_usd, method, reference, note, status, rejection_reason, created_at")
      .order("created_at", { ascending: false })
      .limit(200);
    if (paymentsQuery.error) throw paymentsQuery.error;
    const payments = (paymentsQuery.data || []) as PaymentRow[];

    const requestsQuery = await supabase
      .from("sede_requests")
      .select("id, parent_organization_id, name, sae_franchise_name, plan_code, status, created_organization_id, rejection_reason, created_at")
      .order("created_at", { ascending: false })
      .limit(200);
    if (requestsQuery.error) throw requestsQuery.error;
    const requests = (requestsQuery.data || []) as SedeRequestRow[];

    const applicationsQuery = await supabase
      .from("organization_applications")
      .select("id, status, organization_name, legal_name, tax_id, phone, company_email, address, owner_name, owner_email, plan_code, payment_method_code, payment_reference, payment_note, rejection_reason, email_sent_at, email_error, created_at")
      .order("created_at", { ascending: false })
      .limit(100);
    if (applicationsQuery.error) throw applicationsQuery.error;

    const methodsQuery = await supabase
      .from("platform_payment_methods")
      .select("code, title, instructions, holder_name, email, phone, document, bank_name, account_number, currency, is_enabled, sort_order")
      .order("sort_order", { ascending: true });
    if (methodsQuery.error) throw methodsQuery.error;

    let usageAvailable = true;
    const usageById = new Map<string, { includedCredits: number; usedCredits: number; alerted80: boolean; alerted100: boolean }>();
    try {
      const usage = await readFranchiseCreditUsage(
        supabase,
        organizations.map((item) => item.id),
      );
      for (const item of usage) {
        usageById.set(item.organizationId, item);
      }
    } catch (error) {
      usageAvailable = false;
      console.error("[ADMIN] usage_unavailable", error);
    }

    const nameById = new Map(organizations.map((item) => [item.id, item.name]));
    const subscriptionById = new Map(subscriptions.map((item) => [item.organization_id, item]));
    const paymentByRequest = new Map<string, PaymentRow>();
    for (const item of payments) {
      if (!item.sede_request_id || paymentByRequest.has(item.sede_request_id)) continue;
      paymentByRequest.set(item.sede_request_id, item);
    }

    const organizationRows = organizations.map((item) => {
      const subscription = subscriptionById.get(item.id);
      const plan = subscription ? billingPlanByCode(subscription.plan_code) : null;
      const usage = usageById.get(item.id);
      return {
        id: item.id,
        name: item.name,
        slug: item.slug,
        status: item.status,
        parentOrganizationId: item.parent_organization_id,
        parentName: item.parent_organization_id
          ? nameById.get(item.parent_organization_id) || null
          : null,
        createdAt: item.created_at,
        planCode: subscription?.plan_code || null,
        planName: plan?.name || null,
        subscriptionStatus: subscription?.status || null,
        paymentExempt: subscription?.payment_exempt === true,
        includedCredits: usage?.includedCredits || 0,
        usedCredits: usage?.usedCredits || 0,
        alerted80: usage?.alerted80 || false,
        alerted100: usage?.alerted100 || false,
      };
    });

    return NextResponse.json({
      ok: true,
      usageAvailable,
      totals: {
        organizations: organizations.length,
        pendingPayments: payments.filter((item) => item.status === "in_review").length,
        pendingApplications: (applicationsQuery.data || []).filter((item) => item.status === "submitted").length,
        pendingSedes: requests.filter((item) => item.status === "in_review" || item.status === "processing").length,
        creditsUsed: organizationRows.reduce((sum, item) => sum + item.usedCredits, 0),
      },
      organizations: organizationRows,
      payments: payments.map((item) => {
        const request = requests.find((row) => row.id === item.sede_request_id);
        const plan = billingPlanByCode(item.plan_code);
        return {
          id: item.id,
          organizationId: item.organization_id,
          organizationName: nameById.get(item.organization_id) || "Organización",
          kind: item.kind,
          sedeRequestId: item.sede_request_id,
          sedeName: request?.name || null,
          planCode: item.plan_code,
          planName: plan?.name || item.plan_code,
          amountUsd: Number(item.amount_usd),
          method: item.method,
          reference: item.reference,
          note: item.note,
          status: item.status,
          rejectionReason: item.rejection_reason,
          createdAt: item.created_at,
        };
      }),
      sedeRequests: requests.map((item) => {
        const payment = paymentByRequest.get(item.id);
        const plan = billingPlanByCode(item.plan_code);
        return {
          id: item.id,
          parentOrganizationId: item.parent_organization_id,
          parentName: nameById.get(item.parent_organization_id) || "Organización",
          name: item.name,
          saeFranchiseName: item.sae_franchise_name,
          planCode: item.plan_code,
          planName: plan?.name || item.plan_code,
          status: item.status,
          createdOrganizationId: item.created_organization_id,
          rejectionReason: item.rejection_reason,
          createdAt: item.created_at,
          paymentStatus: payment?.status || null,
          paymentReference: payment?.reference || null,
        };
      }),
      applications: (applicationsQuery.data || []).map((item) => ({
        id: item.id,
        status: item.status,
        organizationName: item.organization_name,
        legalName: item.legal_name,
        taxId: item.tax_id,
        phone: item.phone,
        companyEmail: item.company_email,
        address: item.address,
        ownerName: item.owner_name,
        ownerEmail: item.owner_email,
        planCode: item.plan_code,
        planName: billingPlanByCode(item.plan_code)?.name || item.plan_code,
        paymentMethodCode: item.payment_method_code,
        paymentReference: item.payment_reference,
        paymentNote: item.payment_note,
        rejectionReason: item.rejection_reason,
        emailSentAt: item.email_sent_at,
        emailError: item.email_error,
        createdAt: item.created_at,
      })),
      paymentMethods: (methodsQuery.data || []).map((item) => ({
        code: item.code,
        title: item.title,
        instructions: item.instructions,
        holderName: item.holder_name,
        email: item.email,
        phone: item.phone,
        document: item.document,
        bankName: item.bank_name,
        accountNumber: item.account_number,
        currency: item.currency,
        isEnabled: item.is_enabled,
        sortOrder: item.sort_order,
      })),
    });
  } catch (error) {
    const status = error instanceof CrmAuthError ? error.status : 500;
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "No se pudo cargar la consola" },
      { status },
    );
  }
};
