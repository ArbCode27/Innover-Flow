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
import { selectAllPages } from "../_lib/paged-select";
import { syncOrganizationSaeAccounts } from "../_lib/sae-accounts";
import { serializeSaeSecret, verifySae } from "../_lib/sae-api";
import { getSupabaseAdmin } from "../_lib/supabase-admin";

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
});

const deleteSchema = z.object({
  id: z.string().uuid(),
  confirm: z.boolean().optional(),
});

const handleError = (error: unknown) => {
  if (error instanceof CrmAuthError || error instanceof OrganizationScopeError) {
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

const sameFranchiseName = (left: string | null | undefined, right: string) =>
  String(left || "").trim().localeCompare(right.trim(), "es", { sensitivity: "accent" }) === 0;

const countClientsForFranchises = async (
  supabase: ReturnType<typeof getSupabaseAdmin>,
  parentOrganizationId: string,
  franchises: Array<{ id: string; name: string; saeFranchiseName: string | null }>,
) => {
  const ids = franchises.map((item) => item.id);
  const owned = await countByOrganization(supabase, "clients", ids);
  let labeled: Array<{ organization_id: string; franquicia: string | null }> = [];
  try {
    labeled = await selectAllPages(async (from, to) => {
      const result = await supabase
        .from("clients")
        .select("organization_id, franquicia")
        .eq("organization_id", parentOrganizationId)
        .order("id", { ascending: true })
        .range(from, to);
      return {
        data: result.data as Array<{ organization_id: string; franquicia: string | null }> | null,
        error: result.error,
      };
    });
  } catch (error) {
    if (!readQueryError(error, "").includes("franquicia")) throw error;
  }

  const counts = new Map<string, number>();
  for (const franchise of franchises) {
    const name = franchise.saeFranchiseName || franchise.name;
    const onParent = labeled.filter((row) => sameFranchiseName(row.franquicia, name)).length;
    counts.set(franchise.id, onParent + (owned.get(franchise.id) || 0));
  }
  return counts;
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
        countClientsForFranchises(supabase, context.organizationId, scope.franchises),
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

    return NextResponse.json({
      ok: true,
      schemaReady: scope.schemaReady,
      isRoot: scope.isRoot,
      isFranchise: scope.isFranchise,
      saeFranchiseName: scope.saeFranchiseName,
      franchises: scope.franchises.map((item) => ({
        ...item,
        status: statusById.get(item.id) || "active",
        clientCount: clientCounts.get(item.id) || 0,
        openConversationCount: conversationCounts.get(item.id) || 0,
        pendingPaymentCount: paymentCounts.get(item.id) || 0,
        saeConnected: saeById.get(item.id) || false,
        loginEmail: logins.get(item.id)?.email || null,
      })),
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

    const supabase = getSupabaseAdmin();
    const parent = await supabase
      .from("organizations")
      .select("timezone, currency")
      .eq("id", context.organizationId)
      .single();
    if (parent.error) throw parent.error;

    const slug = await generateUniqueSlug(supabase, parsed.data.name);
    const { data: created, error } = await supabase
      .from("organizations")
      .insert({
        name: parsed.data.name,
        slug,
        status: "active",
        timezone: parent.data.timezone,
        currency: parent.data.currency,
        parent_organization_id: context.organizationId,
        sae_franchise_name: parsed.data.saeFranchiseName,
      })
      .select("id, name, sae_franchise_name")
      .single();
    if (error) throw error;

    const { error: membershipError } = await supabase.from("organization_members").insert({
      organization_id: created.id,
      agent_id: context.agentId,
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
      .eq("organization_id", context.organizationId)
      .in("role", ["owner", "admin"])
      .eq("status", "active");
    const extraMembers = (admins || [])
      .filter((member) => member.agent_id !== context.agentId)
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

    await seedDefaultOrganizationData(supabase, created.id, context.agentId);
    try {
      await connectFranchiseSae(supabase, created.id, context.agentId, parsed.data.sae);
      await ensureFranchiseLogin(supabase, context.organizationId, created, parsed.data.login);
    } catch (connectError) {
      await supabase.from("organizations").delete().eq("id", created.id);
      throw connectError;
    }
    return NextResponse.json({
      ok: true,
      franchise: {
        id: created.id,
        name: created.name,
        saeFranchiseName: created.sae_franchise_name,
      },
    });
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
    return NextResponse.json({
      ok: true,
      franchise: {
        id: data.id,
        name: data.name,
        saeFranchiseName: data.sae_franchise_name,
      },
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
