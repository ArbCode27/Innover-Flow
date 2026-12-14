import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { encryptIntegrationSecret } from "@/app/api/crm/_lib/integration-secrets";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";
import { isPublicBillingPlanCode } from "@/lib/billing/plans";

const RECEIPT_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

const fieldsSchema = z.object({
  organizationName: z.string().trim().min(2).max(120),
  legalName: z.string().trim().min(2).max(160),
  taxId: z.string().trim().min(3).max(40),
  phone: z.string().trim().min(7).max(30),
  companyEmail: z.string().trim().email().max(160),
  address: z.string().trim().min(4).max(240),
  ownerName: z.string().trim().min(2).max(120),
  ownerEmail: z.string().trim().email().max(160),
  password: z.string().min(6).max(100),
  planCode: z.string().trim().refine(isPublicBillingPlanCode, "Elige el plan Profesional o Empresarial"),
  paymentMethodCode: z.string().trim().min(2).max(40),
  paymentReference: z.string().trim().min(4).max(80),
  paymentNote: z.string().trim().max(300).optional(),
});

const readText = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export const POST = async (request: NextRequest) => {
  try {
    const form = await request.formData();
    const parsed = fieldsSchema.safeParse({
      organizationName: readText(form, "organizationName"),
      legalName: readText(form, "legalName"),
      taxId: readText(form, "taxId"),
      phone: readText(form, "phone"),
      companyEmail: readText(form, "companyEmail"),
      address: readText(form, "address"),
      ownerName: readText(form, "ownerName"),
      ownerEmail: readText(form, "ownerEmail"),
      password: readText(form, "password"),
      planCode: readText(form, "planCode"),
      paymentMethodCode: readText(form, "paymentMethodCode"),
      paymentReference: readText(form, "paymentReference"),
      paymentNote: readText(form, "paymentNote"),
    });
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Revisa los datos del registro" },
        { status: 400 },
      );
    }

    const receipt = form.get("receipt");
    if (!(receipt instanceof File) || receipt.size === 0) {
      return NextResponse.json(
        { ok: false, error: "Adjunta la imagen del comprobante" },
        { status: 400 },
      );
    }
    const extension = RECEIPT_TYPES[receipt.type as keyof typeof RECEIPT_TYPES];
    if (!extension) {
      return NextResponse.json(
        { ok: false, error: "El comprobante debe ser JPG, PNG o WebP" },
        { status: 400 },
      );
    }
    if (receipt.size > MAX_RECEIPT_BYTES) {
      return NextResponse.json(
        { ok: false, error: "El comprobante no puede superar 5 MB" },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const ownerEmail = input.ownerEmail.toLowerCase();
    const supabase = getSupabaseAdmin();

    const { data: method, error: methodError } = await supabase
      .from("platform_payment_methods")
      .select("code")
      .eq("code", input.paymentMethodCode)
      .eq("is_enabled", true)
      .maybeSingle();
    if (methodError) throw methodError;
    if (!method) {
      return NextResponse.json(
        { ok: false, error: "Ese método de pago no está disponible" },
        { status: 400 },
      );
    }

    const { data: existingAgent, error: agentError } = await supabase
      .from("agents")
      .select("id")
      .eq("email", ownerEmail)
      .maybeSingle();
    if (agentError) throw agentError;
    if (existingAgent) {
      return NextResponse.json(
        { ok: false, error: "Ya existe una cuenta con este correo. Inicia sesión." },
        { status: 409 },
      );
    }

    const { data: openApplication, error: openError } = await supabase
      .from("organization_applications")
      .select("id")
      .eq("owner_email", ownerEmail)
      .eq("status", "submitted")
      .maybeSingle();
    if (openError) throw openError;
    if (openApplication) {
      return NextResponse.json(
        { ok: false, error: "Ya hay una solicitud en revisión con este correo." },
        { status: 409 },
      );
    }

    const applicationId = randomUUID();
    const receiptPath = `${applicationId}/${randomUUID()}.${extension}`;
    const bytes = Buffer.from(await receipt.arrayBuffer());
    const { error: uploadError } = await supabase.storage
      .from("platform-receipts")
      .upload(receiptPath, bytes, { contentType: receipt.type, upsert: false });
    if (uploadError) throw uploadError;

    const { error: insertError } = await supabase.from("organization_applications").insert({
      id: applicationId,
      organization_name: input.organizationName,
      legal_name: input.legalName,
      tax_id: input.taxId,
      phone: input.phone,
      company_email: input.companyEmail.toLowerCase(),
      address: input.address,
      owner_name: input.ownerName,
      owner_email: ownerEmail,
      password_ciphertext: encryptIntegrationSecret(input.password),
      plan_code: input.planCode,
      payment_method_code: input.paymentMethodCode,
      payment_reference: input.paymentReference,
      payment_note: input.paymentNote?.trim() || null,
      receipt_path: receiptPath,
      status: "submitted",
      updated_at: new Date().toISOString(),
    });
    if (insertError) {
      await supabase.storage.from("platform-receipts").remove([receiptPath]);
      throw insertError;
    }

    return NextResponse.json({ ok: true, applicationId }, { status: 201 });
  } catch (error) {
    console.error("[REGISTER_WIZARD]", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "No se pudo enviar la solicitud" },
      { status: 500 },
    );
  }
};
