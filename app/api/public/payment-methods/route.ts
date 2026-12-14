import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/app/api/crm/_lib/supabase-admin";

export const GET = async () => {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("platform_payment_methods")
      .select("code, title, instructions, holder_name, email, phone, document, bank_name, account_number, currency, sort_order")
      .eq("is_enabled", true)
      .order("sort_order", { ascending: true });
    if (error) throw error;

    return NextResponse.json({
      ok: true,
      methods: (data || []).map((item) => ({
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
      })),
    });
  } catch (error) {
    console.error("[PAYMENT_METHODS]", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "No se pudieron cargar los métodos de pago" },
      { status: 500 },
    );
  }
};
