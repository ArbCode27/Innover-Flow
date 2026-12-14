import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { requirePlatformAdmin } from "../../_lib/require-platform-admin";

const updateSchema = z.object({
  title: z.string().trim().min(2).max(80),
  instructions: z.string().trim().max(500).optional(),
  holderName: z.string().trim().max(120).optional(),
  email: z
    .string()
    .trim()
    .max(160)
    .refine((value) => value === "" || z.string().email().safeParse(value).success, "El correo del método no es válido")
    .optional(),
  phone: z.string().trim().max(40).optional(),
  document: z.string().trim().max(40).optional(),
  bankName: z.string().trim().max(80).optional(),
  accountNumber: z.string().trim().max(80).optional(),
  currency: z.enum(["USD", "VES"]),
  isEnabled: z.boolean(),
  sortOrder: z.number().int().min(0).max(999),
});

export const PATCH = async (
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) => {
  try {
    await requirePlatformAdmin(request);
    const { code } = await params;
    const parsed = updateSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }
    const input = parsed.data;
    const { data, error } = await getSupabaseAdmin()
      .from("platform_payment_methods")
      .update({
        title: input.title,
        instructions: input.instructions?.trim() || null,
        holder_name: input.holderName?.trim() || null,
        email: input.email?.trim() || null,
        phone: input.phone?.trim() || null,
        document: input.document?.trim() || null,
        bank_name: input.bankName?.trim() || null,
        account_number: input.accountNumber?.trim() || null,
        currency: input.currency,
        is_enabled: input.isEnabled,
        sort_order: input.sortOrder,
        updated_at: new Date().toISOString(),
      })
      .eq("code", code)
      .select("code")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      return NextResponse.json({ ok: false, error: "Método no encontrado" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    const status = error instanceof CrmAuthError ? error.status : 500;
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "No se pudo actualizar el método" },
      { status },
    );
  }
};
