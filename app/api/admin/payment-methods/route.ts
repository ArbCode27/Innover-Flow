import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { CrmAuthError } from "@/app/api/crm/_lib/crm-auth-context";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { requirePlatformAdmin } from "../_lib/require-platform-admin";

const methodSchema = z.object({
  code: z.string().trim().min(2).max(40).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Usa un código en minúsculas, por ejemplo pago-movil"),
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
  isEnabled: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});

const toRow = (input: z.infer<typeof methodSchema>) => ({
  code: input.code,
  title: input.title,
  instructions: input.instructions?.trim() || null,
  holder_name: input.holderName?.trim() || null,
  email: input.email?.trim() || null,
  phone: input.phone?.trim() || null,
  document: input.document?.trim() || null,
  bank_name: input.bankName?.trim() || null,
  account_number: input.accountNumber?.trim() || null,
  currency: input.currency,
  is_enabled: input.isEnabled ?? true,
  sort_order: input.sortOrder ?? 0,
  updated_at: new Date().toISOString(),
});

export const POST = async (request: NextRequest) => {
  try {
    await requirePlatformAdmin(request);
    const parsed = methodSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Datos inválidos" },
        { status: 400 },
      );
    }
    const { error } = await getSupabaseAdmin().from("platform_payment_methods").insert(toRow(parsed.data));
    if (error) {
      if (error.code === "23505") {
        return NextResponse.json({ ok: false, error: "Ya existe un método con ese código" }, { status: 409 });
      }
      throw error;
    }
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    const status = error instanceof CrmAuthError ? error.status : 500;
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "No se pudo crear el método" },
      { status },
    );
  }
};
