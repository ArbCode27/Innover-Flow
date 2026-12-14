import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { sendOrganizationReadyEmail } from "@/app/api/crm/_lib/platform-mail";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { requirePlatformAdmin } from "../../../_lib/require-platform-admin";

export const POST = async (
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) => {
  try {
    await requirePlatformAdmin(request);
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ ok: false, error: "Solicitud inválida" }, { status: 400 });
    }
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("organization_applications")
      .select("status, owner_email, organization_name")
      .eq("id", id)
      .maybeSingle<{ status: string; owner_email: string; organization_name: string }>();
    if (error) throw error;
    if (!data || data.status !== "approved") {
      return NextResponse.json(
        { ok: false, error: "Solo se reenvía el acceso de una solicitud aprobada" },
        { status: 409 },
      );
    }

    const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
    const origin = configured || request.nextUrl.origin;
    const mail = await sendOrganizationReadyEmail({
      to: data.owner_email,
      organizationName: data.organization_name,
      loginUrl: `${origin.replace(/\/$/, "")}/crm`,
    });
    const now = new Date().toISOString();
    await supabase
      .from("organization_applications")
      .update({
        email_sent_at: mail.sent ? now : null,
        email_error: mail.error,
        updated_at: now,
      })
      .eq("id", id);

    if (!mail.sent) {
      return NextResponse.json({ ok: false, error: mail.error }, { status: 502 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    const status = error instanceof CrmAuthError ? error.status : 500;
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "No se pudo reenviar el correo" },
      { status },
    );
  }
};
