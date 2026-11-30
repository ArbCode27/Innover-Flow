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
import { readQueryError } from "../_lib/onu-directory";
import { selectAllPages } from "../_lib/paged-select";
import { getSupabaseAdmin } from "../_lib/supabase-admin";

const franchiseSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(120),
  saeFranchiseName: z.string().trim().min(2).max(120),
  status: z.enum(["active", "suspended"]).optional(),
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

    const [organizations, clientCounts, conversationCounts, paymentCounts, integrations] =
      await Promise.all([
        supabase.from("organizations").select("id, status").in("id", ids),
        countClientsForFranchises(supabase, context.organizationId, scope.franchises),
        countByOrganization(supabase, "conversations", ids, ["abierto", "proceso"]),
        countByOrganization(supabase, "crm_payments", ids, "EN_PROCESO"),
        supabase
          .from("organization_integrations")
          .select("organization_id, status")
          .eq("provider", "sae")
          .in("organization_id", ids),
      ]);
    if (organizations.error) throw organizations.error;

    const statusById = new Map(
      (organizations.data || []).map((row) => [String(row.id), String(row.status || "active")]),
    );
    const saeById = new Map(
      (integrations.data || []).map((row) => [
        String(row.organization_id),
        row.status === "connected",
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
      })),
      readOrganizationIds: scope.readOrganizationIds,
    });
  } catch (error) {
    return handleError(error);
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
