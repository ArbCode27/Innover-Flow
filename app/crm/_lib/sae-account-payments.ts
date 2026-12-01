export const SAE_ACCOUNT_PAYMENT_USES = ["pago_movil", "transferencia"] as const;

export type SaeAccountPaymentUse = (typeof SAE_ACCOUNT_PAYMENT_USES)[number];

export type SaeBankAccount = {
  id: string;
  organization_id: string;
  id_cuba: string;
  banco: string;
  numero_cuenta: string;
  receptor_bank: string;
  is_active: boolean;
  sort_order: number;
  synced_at: string;
  updated_at: string;
  app_method: SaeAccountPaymentUse | null;
  phone: string | null;
  document: string | null;
  holder_name: string | null;
  notes: string | null;
};

export type SaeAppPaymentMethod = {
  id: string;
  method_key: SaeAccountPaymentUse;
  title: string;
  description: string;
  bank_name: string;
  currency: "VES";
  source: "sae";
  fields: Array<{ label: string; value: string }>;
  updated_at: string | null;
};

const clean = (value: string | null | undefined) => String(value || "").trim();

export const isSaeAccountPaymentUse = (
  value: unknown,
): value is SaeAccountPaymentUse =>
  value === "pago_movil" || value === "transferencia";

export const saeAccountBankLabel = (
  account: Pick<SaeBankAccount, "receptor_bank" | "banco">,
) => clean(account.receptor_bank) || clean(account.banco);

export const isSaePagoMovilComplete = (
  account: Pick<SaeBankAccount, "phone" | "document" | "holder_name">,
) =>
  Boolean(clean(account.phone) && clean(account.document) && clean(account.holder_name));

/** La app solo muestra un banco de SAE después de elegir el uso y, si es pago móvil, completar los datos. */
export const isSaeAccountPublished = (account: SaeBankAccount) => {
  const bank = saeAccountBankLabel(account);
  if (!bank) return false;
  if (account.app_method === "transferencia") return Boolean(clean(account.numero_cuenta));
  if (account.app_method === "pago_movil") return isSaePagoMovilComplete(account);
  return false;
};

const pushField = (
  fields: Array<{ label: string; value: string }>,
  label: string,
  value: string | null | undefined,
) => {
  const trimmed = clean(value);
  if (trimmed) fields.push({ label, value: trimmed });
};

export const toSaeAppPaymentMethod = (
  account: SaeBankAccount,
): SaeAppPaymentMethod | null => {
  if (!isSaeAccountPublished(account) || !account.app_method) return null;

  const bank = saeAccountBankLabel(account);
  const fields: Array<{ label: string; value: string }> = [];
  pushField(fields, "Banco", bank);

  if (account.app_method === "pago_movil") {
    pushField(fields, "Teléfono", account.phone);
    pushField(fields, "Cédula / RIF", account.document);
    pushField(fields, "Titular", account.holder_name);
  } else {
    pushField(fields, "Titular", account.holder_name);
    pushField(fields, "Cédula / RIF", account.document);
    pushField(fields, "Número de cuenta", account.numero_cuenta);
  }

  pushField(fields, "Moneda", "Bs (VES)");
  pushField(fields, "Notas", account.notes);

  const title =
    account.app_method === "pago_movil"
      ? `Pago Móvil · ${bank}`
      : `Transferencia · ${bank}`;

  return {
    id: `sae:${account.id_cuba}`,
    method_key: account.app_method,
    title,
    description:
      account.app_method === "pago_movil" ? "Pago móvil" : "Transferencia bancaria",
    bank_name: bank,
    currency: "VES",
    source: "sae",
    fields,
    updated_at: account.updated_at || account.synced_at || null,
  };
};
