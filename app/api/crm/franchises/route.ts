import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  canManageOrganization,
  CrmAuthError,
  getCrmAuthContext,
} from "../_lib/crm-auth-context";
import {
  OrganizationScopeError,
  resolveOrganizationScope,
} from "../_lib/organization-scope";
import {
  generateUniqueSlug,
  seedDefaultOrganizationData,
} from "../_lib/organization-seed";
import { getInitials } from "@/app/crm/_lib/formatters";
import { encryptIntegrationSecret } from "../_lib/integration-secrets";
import { readQueryError } from "../_lib/onu-directory";
import { hashPassword } from "../_lib/password";
import { claimFranchiseClients } from "../_lib/claim-franchise-clients";
import { syncOrganizationSaeAccounts } from "../_lib/sae-accounts";
import { serializeSaeSecret, verifySae } from "../_lib/sae-api";
import { getSupabaseAdmin } from "../_lib/supabase-admin";
import {
  assignOrganizationPlan,
  readFranchiseCreditUsage,
} from "../_lib/organization-credits";
import { isBillingPlanCode } from "@/lib/billing/plans";
import {
  createPlatformPayment,
  PlatformBillingError,
  platformReceiptSchema,
} from "../_lib/platform-billing";

const SAE_DEFAULT_URL = "https://apiservice.saeplus.com";

const saeCredentialsSchema = z.object({
  apiToken: z.string().trim().min(4, "El Api-Token es obligatorio").max(500),
  apiConnect: z.string().trim().min(1, "El Api-Connect es obligatorio").max(100),
  baseUrl: z.string().trim().url("La URL de SAE no es válida").max(300).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email("El correo de acceso no es válido").toLowerCase(),
  password: z
    .string()
    .min(6, "La contraseña debe tener al menos 6 caracteres")
    .max(100)
    .optional(),
});

const franchiseSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(120),
  saeFranchiseName: z.string().trim().min(2).max(120),
  status: z.enum(["active", "suspended"]).optional(),
  sae: saeCredentialsSchema.optional(),
  login: loginSchema.optional(),
  planCode: z
    .string()
    .trim()
    .refine(isBillingPlanCode, "Elige un plan para esta sede")
    .optional(),
  payment: platformReceiptSchema.optional(),
});

const deleteSchema = z.object({
  id: z.string().uuid(),
  confirm: z.boolean().optional(),
});

const handleError = (error: unknown) => {
  if (
    error instanceof CrmAuthError
    || error instanceof OrganizationScopeError
    || error instanceof PlatformBillingError
  ) {
    return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
  }
  const message = readQueryError(error, "No se pudo administrar la franquicia");
  console.error("[CRM_FRANCHISES]", error);
  return NextResponse.json({ ok: false, error: message }, { status: 500 });
};

const requireRootAdmin = async (request: NextRequest) => {
  const context = await getCrmAuthContext(request);
  if (!canManageOrganization(context)) {
    throw new OrganizationScopeError("Solo un administrador de la organización principal puede hacerlo");
  }
  const scope = await resolveOrganizationScope(
    getSupabaseAdmin(),
    context.organizationId,
  );
  if (!scope.schemaReady) {
    throw new OrganizationScopeError(
      "Falta aplicar la migración de franquicias en la base de datos",
      400,
    );
  }
  if (!scope.isRoot) {
    throw new OrganizationScopeError("Una franquicia no puede administrar otras franquicias");
  }
  return { context, scope };
};

const countByOrganization = async (
  supabase: ReturnType<typeof getSupabaseAdmin>,
  table: "clients" | "conversations" | "crm_payments",
  ids: string[],
  status?: string | string[],
) => {
  const pairs = await Promise.all(
    ids.map(async (id) => {
      let query = supabase
        .from(table)
        .select("id", { count: "exact", head: true })
        .eq("organization_id", id);
      if (Array.isArray(status)) query = query.in("status", status);
      else if (status) query = query.eq("status", status);
      const { count, error } = await query;
      if (error) return [id, 0] as const;
      return [id, count || 0] as const;
    }),
  );
  return new Map(pairs);
};

const claimFranchisePadron = async (
  supabase: ReturnType<typeof getSupabaseAdmin>,
  parentOrganizationId: string,
  franchiseId: string,
  franchiseName: string,
) => {
  try {
    return {
      claim: await claimFranchiseClients(
        supabase,
        parentOrganizationId,
        franchiseId,
        franchiseName,
      ),
      claimError: null as string | null,
    };
  } catch (error) {
    console.error("[CRM_FRANCHISES] claim_failed", error);
    return {
      claim: { moved: 0, merged: 0, skipped: 0 },
      claimError: readQueryError(error, "No se pudieron pasar los clientes a la franquicia"),
    };
  }
};

export const GET = async (request: NextRequest) => {
  try {
    const context = await getCrmAuthContext(request);
    const franchiseId = request.nextUrl.searchParams.get("franchise");
    const supabase = getSupabaseAdmin();
    const scope = await resolveOrganizationScope(
      supabase,
      context.organizationId,
      franchiseId,
    );
    const ids = scope.franchises.map((item) => item.id);
    if (!ids.length) {
      return NextResponse.json({
        ok: true,
        schemaReady: scope.schemaReady,
        isRoot: scope.isRoot,
        isFranchise: scope.isFranchise,
        saeFranchiseName: scope.saeFranchiseName,
        franchises: [],
        readOrganizationIds: scope.readOrganizationIds,
      });
    }

    const [organizations, clientCounts, conversationCounts, paymentCounts, integrations, logins] =
      await Promise.all([
        supabase.from("organizations").select("id, status").in("id", ids),
        countByOrganization(supabase, "clients", ids),
        countByOrganization(supabase, "conversations", ids, ["abierto", "proceso"]),
        countByOrganization(supabase, "crm_payments", ids, "EN_PROCESO"),
        supabase
          .from("organization_integrations")
          .select("organization_id, status, credentials_encrypted")
          .eq("provider", "sae")
          .in("organization_id", ids),
        listFranchiseLogins(supabase, context.organizationId, ids),
      ]);
    if (organizations.error) throw organizations.error;

    const statusById = new Map(
      (organizations.data || []).map((row) => [String(row.id), String(row.status || "active")]),
    );
    const saeById = new Map(
      (integrations.data || []).map((row) => [
        String(row.organization_id),
        row.status === "connected" && Boolean(row.credentials_encrypted),
      ]),
    );

    let usageById = new Map<string, Awaited<ReturnType<typeof readFranchiseCreditUsage>>[number]>();
    try {
      const usage = await readFranchiseCreditUsage(supabase, ids);
      usageById = new Map(usage.map((item) => [item.organizationId, item]));
    } catch (usageError) {
      console.error("[CRM_FRANCHISES] usage_unavailable", usageError);
    }

    return NextResponse.json({
      ok: true,
      schemaReady: scope.schemaReady,
      isRoot: scope.isRoot,
      isFranchise: scope.isFranchise,
      saeFranchiseName: scope.saeFranchiseName,
      franchises: scope.franchises.map((item) => {
        const usage = usageById.get(item.id);
        return {
          ...item,
          status: statusById.get(item.id) || "active",
          clientCount: clientCounts.get(item.id) || 0,
          openConversationCount: conversationCounts.get(item.id) || 0,
          pendingPaymentCount: paymentCounts.get(item.id) || 0,
          saeConnected: saeById.get(item.id) || false,
          loginEmail: logins.get(item.id)?.email || null,
          planCode: usage?.planCode || null,
          planName: usage?.planName || null,
          includedCredits: usage?.includedCredits || 0,
          usedCredits: usage?.usedCredits || 0,
          remainingCredits: usage?.remainingCredits || 0,
          overageCredits: usage?.overageCredits || 0,
          alerted80: usage?.alerted80 || false,
          alerted100: usage?.alerted100 || false,
        };
      }),
      readOrganizationIds: scope.readOrganizationIds,
    });
  } catch (error) {
    return handleError(error);
  }
};

const connectFranchiseSae = async (
  supabase: ReturnType<typeof getSupabaseAdmin>,
  organizationId: string,
  agentId: number,
  credentials: z.infer<typeof saeCredentialsSchema>,
) => {
  const verified = await verifySae(
    credentials.apiToken,
    credentials.apiConnect,
    credentials.baseUrl || SAE_DEFAULT_URL,
  );
  const now = new Date().toISOString();
  const { error } = await supabase.from("organization_integrations").upsert(
    {
      organization_id: organizationId,
      provider: "sae",
      status: "connected",
      config: { base_url: verified.base_url, test_contract_id: null },
      credentials_encrypted: encryptIntegrationSecret(
        serializeSaeSecret({
          apiToken: credentials.apiToken,
          apiConnect: credentials.apiConnect,
        }),
      ),
      last_verified_at: now,
      last_error: null,
      configured_by: agentId,
      updated_at: now,
    },
    { onConflict: "organization_id,provider" },
  );
  if (error) throw error;
  await syncOrganizationSaeAccounts(supabase, organizationId, {
    baseUrl: verified.base_url,
    apiToken: credentials.apiToken.trim(),
    apiConnect: credentials.apiConnect.trim(),
    testContractId: null,
  });
};

const franchiseHasSae = async (
  supabase: ReturnType<typeof getSupabaseAdmin>,
  organizationId: string,
) => {
  const { data, error } = await supabase
    .from("organization_integrations")
    .select("status, credentials_encrypted")
    .eq("organization_id", organizationId)
    .eq("provider", "sae")
    .maybeSingle();
  if (error) throw error;
  return data?.status === "connected" && Boolean(data.credentials_encrypted);
};

type FranchiseLogin = { id: number; email: string; userId: string | null };

const listFranchiseLogins = async (
  supabase: ReturnType<typeof getSupabaseAdmin>,
  parentOrganizationId: string,
  franchiseIds: string[],
) => {
  const { data: members, error } = await supabase
    .from("organization_members")
    .select("organization_id, agent_id")
    .in("organization_id", [parentOrganizationId, ...franchiseIds])
    .eq("status", "active");
  if (error) throw error;

  const parentAgents = new Set(
    (members || [])
      .filter((row) => row.organization_id === parentOrganizationId)
      .map((row) => Number(row.agent_id)),
  );
  const dedicated = (members || []).filter(
    (row) => row.organization_id !== parentOrganizationId && !parentAgents.has(Number(row.agent_id)),
  );
  const agentIds = [...new Set(dedicated.map((row) => Number(row.agent_id)))];
  const logins = new Map<string, FranchiseLogin>();
  if (!agentIds.length) return logins;

  const { data: agents, error: agentError } = await supabase
    .from("agents")
    .select("id, email, user_id, organization_id")
    .in("id", agentIds);
  if (agentError) throw agentError;
  const byId = new Map((agents || []).map((agent) => [Number(agent.id), agent]));
  for (const member of dedicated) {
    const agent = byId.get(Number(member.agent_id));
    if (!agent?.email) continue;
    const franchiseId = String(member.organization_id);
    const current = logins.get(franchiseId);
    if (current && agent.organization_id !== franchiseId) continue;
    logins.set(franchiseId, {
      id: Number(agent.id),
      email: String(agent.email),
      userId: agent.user_id ? String(agent.user_id) : null,
    });
  }
  return logins;
};

const ensureFranchiseLogin = async (
  supabase: ReturnType<typeof getSupabaseAdmin>,
  parentOrganizationId: string,
  franchise: { id: string; name: string },
  login: { email: string; password?: string },
) => {
  const email = login.email.trim().toLowerCase();
  const password = login.password?.trim() || "";
  const current = (await listFranchiseLogins(supabase, parentOrganizationId, [franchise.id])).get(franchise.id) || null;
  const { data: emailOwner, error: emailError } = await supabase
    .from("agents")
    .select("id")
    .eq("email", email)
    .maybeSingle();
  if (emailError) throw emailError;
  if (emailOwner && (!current || Number(emailOwner.id) !== current.id)) {
    throw new OrganizationScopeError("Ese correo ya está registrado", 400);
  }
  let userId = current?.userId || null;
  if (!userId && password.length < 6) {
    throw new OrganizationScopeError("Indica una contraseña de al menos 6 caracteres", 400);
  }
  if (userId) {
    const { error } = await supabase.auth.admin.updateUserById(userId, {
      email,
      email_confirm: true,
      ...(password ? { password } : {}),
    });
    if (error) {
      throw new OrganizationScopeError(error.message || "No se pudo actualizar el acceso", 400);
    }
  } else {
    const { data, error } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        name: franchise.name,
        role: "admin",
        organization_id: franchise.id,
        org_role: "owner",
      },
    });
    if (error) {
      const duplicate = error.message.toLowerCase().includes("already");
      throw new OrganizationScopeError(
        duplicate ? "Ese correo ya está registrado" : error.message || "No se pudo crear el usuario",
        400,
      );
    }
    userId = data.user?.id || null;
  }

  const createdAuthUserId = current?.userId ? null : userId;
  try {
  const now = new Date().toISOString();
  const profile = {
    user_id: userId,
    organization_id: franchise.id,
    name: franchise.name,
    email,
    role: "admin" as const,
    status: "offline" as const,
    initials: getInitials(franchise.name),
    updated_at: now,
    ...(password ? { password: await hashPassword(password) } : {}),
  };
  let agentId = current?.id || null;
  if (!agentId && emailOwner) agentId = Number(emailOwner.id);
  if (!agentId) {
    const { data: triggered, error: triggeredError } = await supabase
      .from("agents")
      .select("id")
      .eq("email", email)
      .maybeSingle();
    if (triggeredError) throw triggeredError;
    if (triggered) agentId = Number(triggered.id);
  }
  if (agentId) {
    const { error } = await supabase.from("agents").update(profile).eq("id", agentId);
    if (error) throw error;
  } else {
    const { data: inserted, error } = await supabase
      .from("agents")
      .insert({
        ...profile,
        avatar_color: "#4f8ef7",
        avatar_bg: "rgba(79,142,247,.15)",
        max_conversations: 20,
      })
      .select("id")
      .single();
    if (error) throw error;
    agentId = Number(inserted.id);
  }

  const { error: memberError } = await supabase.from("organization_members").upsert(
    {
      organization_id: franchise.id,
      agent_id: agentId,
      role: "owner",
      status: "active",
    },
    { onConflict: "organization_id,agent_id" },
  );
  if (memberError) throw memberError;
  return email;
  } catch (error) {
    if (createdAuthUserId) {
      await supabase.auth.admin.deleteUser(createdAuthUserId);
    }
    throw error;
  }
};

export const provisionFranchiseOrganization = async (input: {
  parentOrganizationId: string;
  agentId: number;
  name: string;
  saeFranchiseName: string;
  planCode: string;
  sae: z.infer<typeof saeCredentialsSchema>;
  login: { email: string; password: string };
}) => {
  const supabase = getSupabaseAdmin();
  const { data: existing, error: existingError } = await supabase
    .from("organizations")
    .select("id, name, sae_franchise_name")
    .eq("parent_organization_id", input.parentOrganizationId)
    .eq("name", input.name)
    .eq("sae_franchise_name", input.saeFranchiseName)
    .maybeSingle();
  if (existingError) throw existingError;
  if (existing) {
    await assignOrganizationPlan(supabase, {
      organizationId: existing.id,
      planCode: input.planCode,
      assignedBy: input.agentId,
      status: "active",
    });
    return {
      franchise: {
        id: existing.id,
        name: existing.name,
        saeFranchiseName: existing.sae_franchise_name,
      },
      claimed: null,
    };
  }

  const parent = await supabase
    .from("organizations")
    .select("timezone, currency")
    .eq("id", input.parentOrganizationId)
    .single();
  if (parent.error) throw parent.error;

  const slug = await generateUniqueSlug(supabase, input.name);
  const { data: created, error } = await supabase
    .from("organizations")
    .insert({
      name: input.name,
      slug,
      status: "active",
      timezone: parent.data.timezone,
      currency: parent.data.currency,
      parent_organization_id: input.parentOrganizationId,
      sae_franchise_name: input.saeFranchiseName,
    })
    .select("id, name, sae_franchise_name")
    .single();
  if (error) throw error;

  const { error: membershipError } = await supabase.from("organization_members").insert({
    organization_id: created.id,
    agent_id: input.agentId,
    role: "owner",
    status: "active",
  });
  if (membershipError) {
    await supabase.from("organizations").delete().eq("id", created.id);
    throw membershipError;
  }

  const { data: admins } = await supabase
    .from("organization_members")
    .select("agent_id, role, status")
    .eq("organization_id", input.parentOrganizationId)
    .in("role", ["owner", "admin"])
    .eq("status", "active");
  const extraMembers = (admins || [])
    .filter((member) => member.agent_id !== input.agentId)
    .map((member) => ({
      organization_id: created.id,
      agent_id: member.agent_id,
      role: member.role,
      status: "active" as const,
    }));
  if (extraMembers.length) {
    await supabase.from("organization_members").upsert(extraMembers, {
      onConflict: "organization_id,agent_id",
    });
  }

  await seedDefaultOrganizationData(supabase, created.id, input.agentId);
  await assignOrganizationPlan(supabase, {
    organizationId: created.id,
    planCode: input.planCode,
    assignedBy: input.agentId,
    status: "active",
  });
  try {
    await connectFranchiseSae(supabase, created.id, input.agentId, input.sae);
    await ensureFranchiseLogin(supabase, input.parentOrganizationId, created, input.login);
  } catch (connectError) {
    await supabase.from("organizations").delete().eq("id", created.id);
    throw connectError;
  }
  const claimed = await claimFranchisePadron(
    supabase,
    input.parentOrganizationId,
    created.id,
    String(created.sae_franchise_name || input.saeFranchiseName),
  );
  return {
    franchise: {
      id: created.id,
      name: created.name,
      saeFranchiseName: created.sae_franchise_name,
    },
    claimed,
  };
};

export const POST = async (request: NextRequest) => {
  try {
    const { context } = await requireRootAdmin(request);
    const parsed = franchiseSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }
    if (!parsed.data.sae) {
      return NextResponse.json(
        { ok: false, error: "Indica el Api-Token y el Api-Connect de SAE para crear la franquicia" },
        { status: 400 },
      );
    }
    if (!parsed.data.login?.password) {
      return NextResponse.json(
        { ok: false, error: "Indica el correo y la contraseña para entrar a la franquicia" },
        { status: 400 },
      );
    }
    if (!parsed.data.planCode) {
      return NextResponse.json(
        { ok: false, error: "Elige el plan de créditos de esta sede" },
        { status: 400 },
      );
    }

    const sae = parsed.data.sae;
    const login = parsed.data.login;
    const planCode = parsed.data.planCode;
    const payment = parsed.data.payment;
    if (!sae || !login?.password || !planCode || !payment) {
      return NextResponse.json(
        { ok: false, error: "Faltan el plan, las credenciales o el comprobante de pago" },
        { status: 400 },
      );
    }

    const supabase = getSupabaseAdmin();
    const { data: parentPlan, error: parentPlanError } = await supabase
      .from("organization_subscriptions")
      .select("status")
      .eq("organization_id", context.organizationId)
      .maybeSingle<{ status: string }>();
    if (parentPlanError) throw parentPlanError;
    if (parentPlan?.status !== "active") {
      return NextResponse.json(
        { ok: false, error: "El plan de la organización principal debe estar activo antes de solicitar una sede" },
        { status: 409 },
      );
    }

    const { data: existingOrg, error: existingOrgError } = await supabase
      .from("organizations")
      .select("id")
      .eq("parent_organization_id", context.organizationId)
      .eq("sae_franchise_name", parsed.data.saeFranchiseName)
      .maybeSingle();
    if (existingOrgError) throw existingOrgError;
    if (existingOrg) {
      return NextResponse.json(
        { ok: false, error: "Ya existe una sede con ese nombre de SAE" },
        { status: 409 },
      );
    }

    const { data: openRequest, error: openRequestError } = await supabase
      .from("sede_requests")
      .select("id")
      .eq("parent_organization_id", context.organizationId)
      .eq("sae_franchise_name", parsed.data.saeFranchiseName)
      .in("status", ["pending_payment", "in_review", "processing"])
      .maybeSingle();
    if (openRequestError) throw openRequestError;
    if (openRequest) {
      return NextResponse.json(
        { ok: false, error: "Ya hay una solicitud en revisión para ese nombre de SAE" },
        { status: 409 },
      );
    }

    const secrets = encryptIntegrationSecret(JSON.stringify({
      sae,
      login: { email: login.email, password: login.password },
    }));
    const { data: sedeRequest, error: requestError } = await supabase
      .from("sede_requests")
      .insert({
        parent_organization_id: context.organizationId,
        name: parsed.data.name,
        sae_franchise_name: parsed.data.saeFranchiseName,
        plan_code: planCode,
        status: "in_review",
        requested_by: context.agentId,
        secrets_encrypted: secrets,
        updated_at: new Date().toISOString(),
      })
      .select("id, name, status")
      .single();
    if (requestError) throw requestError;

    try {
      await createPlatformPayment(supabase, {
        organizationId: context.organizationId,
        kind: "sede",
        planCode,
        method: payment.method,
        reference: payment.reference,
        note: payment.note,
        submittedBy: context.agentId,
        sedeRequestId: sedeRequest.id,
      });
    } catch (paymentError) {
      await supabase.from("sede_requests").delete().eq("id", sedeRequest.id);
      throw paymentError;
    }

    return NextResponse.json({
      ok: true,
      request: { id: sedeRequest.id, name: sedeRequest.name, status: sedeRequest.status },
    }, { status: 201 });
  } catch (error) {
    return handleError(error);
  }
};

export const PATCH = async (request: NextRequest) => {
  try {
    const { context } = await requireRootAdmin(request);
    const parsed = franchiseSchema.safeParse(await request.json());
    if (!parsed.success || !parsed.data.id) {
      return NextResponse.json(
        { ok: false, error: parsed.success ? "Indica la franquicia" : parsed.error.issues[0]?.message },
        { status: 400 },
      );
    }

    const supabase = getSupabaseAdmin();
    if (parsed.data.planCode) {
      const { data: currentPlan, error: planError } = await supabase
        .from("organization_subscriptions")
        .select("plan_code")
        .eq("organization_id", parsed.data.id)
        .maybeSingle<{ plan_code: string }>();
      if (planError) throw planError;
      if (currentPlan?.plan_code !== parsed.data.planCode) {
        return NextResponse.json(
          {
            ok: false,
            error: "El cambio de plan se aplica cuando Innover aprueba el pago. Regístralo en Consumo de esa sede.",
          },
          { status: 409 },
        );
      }
    }
    const { data, error } = await supabase
      .from("organizations")
      .update({
        name: parsed.data.name,
        sae_franchise_name: parsed.data.saeFranchiseName,
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", parsed.data.id)
      .eq("parent_organization_id", context.organizationId)
      .select("id, name, sae_franchise_name")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      return NextResponse.json(
        { ok: false, error: "Esa franquicia no pertenece a esta organización" },
        { status: 404 },
      );
    }
    if (parsed.data.sae) {
      await connectFranchiseSae(supabase, data.id, context.agentId, parsed.data.sae);
    } else if (!parsed.data.login && !(await franchiseHasSae(supabase, data.id))) {
      return NextResponse.json(
        { ok: false, error: "Esta franquicia no tiene SAE. Indica el Api-Token y el Api-Connect." },
        { status: 400 },
      );
    }
    if (parsed.data.login) {
      await ensureFranchiseLogin(supabase, context.organizationId, data, parsed.data.login);
    }
    const claimed = await claimFranchisePadron(
      supabase,
      context.organizationId,
      data.id,
      String(data.sae_franchise_name || parsed.data.saeFranchiseName),
    );
    return NextResponse.json({
      ok: true,
      franchise: {
        id: data.id,
        name: data.name,
        saeFranchiseName: data.sae_franchise_name,
      },
      ...claimed,
    });
  } catch (error) {
    return handleError(error);
  }
};

export const DELETE = async (request: NextRequest) => {
  try {
    const { context } = await requireRootAdmin(request);
    const parsed = deleteSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "Indica la franquicia que quieres eliminar" },
        { status: 400 },
      );
    }

    const supabase = getSupabaseAdmin();
    const owned = await supabase
      .from("organizations")
      .select("id, name")
      .eq("id", parsed.data.id)
      .eq("parent_organization_id", context.organizationId)
      .maybeSingle();
    if (owned.error) throw owned.error;
    if (!owned.data) {
      return NextResponse.json(
        { ok: false, error: "Esa franquicia no pertenece a esta organización" },
        { status: 404 },
      );
    }

    const clients = await supabase
      .from("clients")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", parsed.data.id);
    if (clients.error) throw clients.error;
    const clientCount = clients.count || 0;
    if (clientCount > 0 && !parsed.data.confirm) {
      return NextResponse.json(
        {
          ok: false,
          error: `Esta franquicia tiene ${clientCount} clientes. Confirma para eliminarla junto con sus chats, tickets y pagos.`,
          requiresConfirm: true,
          clientCount,
        },
        { status: 409 },
      );
    }

    const { error } = await supabase.from("organizations").delete().eq("id", parsed.data.id);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleError(error);
  }
};
