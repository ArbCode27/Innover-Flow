import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { requirePlatformAdmin } from "../../../_lib/require-platform-admin";

const contentTypeFor = (path: string) => {
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
};

export const GET = async (
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) => {
  try {
    await requirePlatformAdmin(request);
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ error: "Solicitud inválida" }, { status: 400 });
    }
    const supabase = getSupabaseAdmin();
    const { data: application, error } = await supabase
      .from("organization_applications")
      .select("receipt_path")
      .eq("id", id)
      .maybeSingle<{ receipt_path: string }>();
    if (error) throw error;
    if (!application?.receipt_path) {
      return NextResponse.json({ error: "Esta solicitud no tiene comprobante" }, { status: 404 });
    }

    const downloaded = await supabase.storage.from("platform-receipts").download(application.receipt_path);
    if (downloaded.error || !downloaded.data) {
      throw downloaded.error || new Error("No se pudo leer el comprobante");
    }
    const bytes = Buffer.from(await downloaded.data.arrayBuffer());
    return new NextResponse(bytes, {
      headers: {
        "Content-Type": contentTypeFor(application.receipt_path),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    const status = error instanceof CrmAuthError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "No se pudo abrir el comprobante" },
      { status },
    );
  }
};
