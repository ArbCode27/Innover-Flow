import type { SupabaseClient } from "@supabase/supabase-js";
import { getInitials } from "@/app/crm/_lib/formatters";
import type { Agent } from "@/app/crm/_lib/types";
import { hashPassword } from "./password";
import { generateUniqueSlug, seedDefaultOrganizationData } from "./organization-seed";
import { assignOrganizationPlan } from "./organization-credits";

export const provisionOrganizationAccount = async (
  supabase: SupabaseClient,
  input: {
    organizationName: string;
    legalName?: string | null;
    taxId?: string | null;
    phone?: string | null;
    companyEmail?: string | null;
    address?: string | null;
    ownerName: string;
    email: string;
    password: string;
    planCode: string;
  },
) => {
  const slug = await generateUniqueSlug(supabase, input.organizationName);
  const { data: organization, error: orgError } = await supabase
    .from("organizations")
    .insert({
      name: input.organizationName,
      slug,
      legal_name: input.legalName?.trim() || null,
      tax_id: input.taxId?.trim() || null,
      phone: input.phone?.trim() || null,
      email: input.companyEmail?.trim() || null,
      address: input.address?.trim() || null,
      status: "active",
    })
    .select("id, name, slug")
    .single();

  if (orgError || !organization) {
    throw orgError || new Error("No se pudo crear la organización");
  }

  try {
    const { data: authUser, error: authError } = await supabase.auth.admin.createUser({
      email: input.email,
      password: input.password,
      email_confirm: true,
      user_metadata: {
        name: input.ownerName,
        role: "admin",
        organization_id: organization.id,
        org_role: "owner",
      },
    });
    if (authError) {
      const duplicate = authError.message.toLowerCase().includes("already");
      throw new Error(duplicate ? "Ese correo ya está registrado" : authError.message);
    }

    const hashedPassword = await hashPassword(input.password);
    const initials = getInitials(input.ownerName);
    const now = new Date().toISOString();
    const { data: existingAgent } = await supabase
      .from("agents")
      .select("id")
      .eq("email", input.email)
      .maybeSingle();

    let agentId: number;
    if (existingAgent) {
      const { data: updated, error } = await supabase
        .from("agents")
        .update({
          user_id: authUser.user?.id || null,
          organization_id: organization.id,
          name: input.ownerName,
          password: hashedPassword,
          role: "admin",
          status: "offline",
          initials,
          updated_at: now,
        })
        .eq("id", existingAgent.id)
        .select("id")
        .single<Pick<Agent, "id">>();
      if (error || !updated) throw error || new Error("No se pudo actualizar el responsable");
      agentId = updated.id;
    } else {
      const { data: inserted, error } = await supabase
        .from("agents")
        .insert({
          user_id: authUser.user?.id || null,
          organization_id: organization.id,
          name: input.ownerName,
          email: input.email,
          password: hashedPassword,
          role: "admin",
          status: "offline",
          initials,
          avatar_color: "#4f8ef7",
          avatar_bg: "rgba(79,142,247,.15)",
          max_conversations: 20,
        })
        .select("id")
        .single<Pick<Agent, "id">>();
      if (error || !inserted) throw error || new Error("No se pudo crear el responsable");
      agentId = inserted.id;
    }

    const { error: memberError } = await supabase.from("organization_members").upsert(
      {
        organization_id: organization.id,
        agent_id: agentId,
        role: "owner",
        status: "active",
      },
      { onConflict: "organization_id,agent_id" },
    );
    if (memberError) throw memberError;

    await seedDefaultOrganizationData(supabase, organization.id, agentId);
    await assignOrganizationPlan(supabase, {
      organizationId: organization.id,
      planCode: input.planCode,
      assignedBy: agentId,
      publicOnly: true,
      status: "active",
    });

    return { organization, agentId };
  } catch (error) {
    await supabase.from("organizations").delete().eq("id", organization.id);
    throw error;
  }
};
