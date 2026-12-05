import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isSaeAccountPaymentUse,
  type SaeAccountPaymentUse,
  type SaeBankAccount,
} from "@/app/crm/_lib/sae-account-payments";
import { normalizeReceptorBank } from "@/app/crm/_lib/payments";
import type { SaeCuentaBancaria } from "@/lib/sae-cuentas";
import { getSaeCuentasBancarias, type SaeConfig } from "@/lib/sae";

export type OrganizationSaeAccount = SaeBankAccount;

const ACCOUNT_COLUMNS =
  "id, organization_id, id_cuba, banco, numero_cuenta, receptor_bank, is_active, sort_order, synced_at, updated_at, app_method, phone, document, holder_name, notes";

const LEGACY_ACCOUNT_COLUMNS =
  "id, organization_id, id_cuba, banco, numero_cuenta, receptor_bank, is_active, sort_order, synced_at";

export type SaeAccountSyncResult = {
  accounts: OrganizationSaeAccount[];
  error: string | null;
};

const errorCode = (error: unknown) =>
  typeof error === "object" && error && "code" in error
    ? String((error as { code?: string }).code || "")
    : "";

const isMissingTable = (error: unknown) => {
  const code = errorCode(error);
  return code === "PGRST205" || code === "42P01";
};

const isMissingPaymentUseColumn = (error: unknown) => {
  const code = errorCode(error);
  const message =
    typeof error === "object" && error && "message" in error
      ? String((error as { message?: string }).message || "")
      : "";
  return code === "42703" || /app_method|holder_name/.test(message);
};

const nullableText = (value: unknown) => {
  const text = String(value ?? "").trim();
  return text || null;
};

const mapRow = (row: Record<string, unknown>): OrganizationSaeAccount | null => {
  const idCuba = String(row.id_cuba || "").trim();
  const banco = String(row.banco || "").trim();
  if (!idCuba || !banco) return null;
  const syncedAt = String(row.synced_at || "");
  return {
    id: String(row.id || ""),
    organization_id: String(row.organization_id || ""),
    id_cuba: idCuba,
    banco,
    numero_cuenta: String(row.numero_cuenta || "").trim(),
    receptor_bank: String(row.receptor_bank || banco).trim() || banco,
    is_active: row.is_active !== false,
    sort_order: Number.isFinite(Number(row.sort_order)) ? Number(row.sort_order) : 0,
    synced_at: syncedAt,
    updated_at: String(row.updated_at || syncedAt),
    app_method: isSaeAccountPaymentUse(row.app_method) ? row.app_method : null,
    phone: nullableText(row.phone),
    document: nullableText(row.document),
    holder_name: nullableText(row.holder_name),
    notes: nullableText(row.notes),
  };
};

export const receptorBankForSaeAccount = (banco: string) =>
  normalizeReceptorBank(banco) || banco.trim();

export const uniqueReceptorBanks = (
  accounts: Array<Pick<OrganizationSaeAccount, "receptor_bank" | "banco" | "sort_order">>,
) => {
  const ordered = [...accounts].sort((a, b) => a.sort_order - b.sort_order);
  const seen = new Set<string>();
  const banks: string[] = [];
  for (const account of ordered) {
    const bank = account.receptor_bank.trim() || receptorBankForSaeAccount(account.banco);
    if (!bank || seen.has(bank)) continue;
    seen.add(bank);
    banks.push(bank);
  }
  return banks;
};

const queryOrganizationSaeAccounts = (
  supabase: SupabaseClient,
  organizationIds: string[],
  columns: string,
  options?: { activeOnly?: boolean },
) => {
  let query = supabase
    .from("organization_sae_accounts")
    .select(columns)
    .in("organization_id", organizationIds)
    .order("sort_order", { ascending: true });

  if (options?.activeOnly) {
    query = query.eq("is_active", true);
  }

  return query;
};

const mapAccountRows = (data: unknown): OrganizationSaeAccount[] =>
  ((data || []) as unknown as Record<string, unknown>[])
    .map((row) => mapRow(row))
    .filter((row): row is OrganizationSaeAccount => Boolean(row));

/** Lista cuentas SAE de una o varias organizaciones (p. ej. padre + franquicias). */
export const listOrganizationSaeAccountsInScope = async (
  supabase: SupabaseClient,
  organizationIds: readonly string[],
  options?: { activeOnly?: boolean },
): Promise<OrganizationSaeAccount[]> => {
  const ids = [...new Set(organizationIds.map((id) => id.trim()).filter(Boolean))];
  if (!ids.length) return [];

  let { data, error } = await queryOrganizationSaeAccounts(
    supabase,
    ids,
    ACCOUNT_COLUMNS,
    options,
  );

  if (error && isMissingPaymentUseColumn(error)) {
    ({ data, error } = await queryOrganizationSaeAccounts(
      supabase,
      ids,
      LEGACY_ACCOUNT_COLUMNS,
      options,
    ));
  }

  if (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }

  return mapAccountRows(data);
};

export const listOrganizationSaeAccounts = async (
  supabase: SupabaseClient,
  organizationId: string,
  options?: { activeOnly?: boolean },
): Promise<OrganizationSaeAccount[]> =>
  listOrganizationSaeAccountsInScope(supabase, [organizationId], options);

export type SaeAccountPaymentUpdate = {
  idCuba: string;
  appMethod: SaeAccountPaymentUse | null;
  phone?: string | null;
  document?: string | null;
  holderName?: string | null;
  notes?: string | null;
};

export const updateOrganizationSaeAccountUse = async (
  supabase: SupabaseClient,
  organizationIdOrIds: string | readonly string[],
  input: SaeAccountPaymentUpdate,
): Promise<OrganizationSaeAccount> => {
  const organizationIds = Array.isArray(organizationIdOrIds)
    ? organizationIdOrIds
    : [organizationIdOrIds];
  const accounts = await listOrganizationSaeAccountsInScope(
    supabase,
    organizationIds,
  );
  const current = accounts.find((account) => account.id_cuba === input.idCuba);
  if (!current) {
    throw Object.assign(new Error("Esa cuenta de SAE no está importada"), {
      status: 404,
    });
  }

  if (input.appMethod === "transferencia" && !current.numero_cuenta) {
    throw Object.assign(
      new Error("SAE no tiene número de cuenta para publicar esta transferencia"),
      { status: 400 },
    );
  }

  const phone = nullableText(input.phone);
  const document = nullableText(input.document);
  const holderName = nullableText(input.holderName);
  if (input.appMethod === "pago_movil" && (!phone || !document || !holderName)) {
    throw Object.assign(
      new Error("El pago móvil necesita teléfono, cédula o RIF y titular"),
      { status: 400 },
    );
  }

  const now = new Date().toISOString();
  const patch =
    input.appMethod === "pago_movil"
      ? {
          app_method: input.appMethod,
          phone,
          document,
          holder_name: holderName,
          notes: nullableText(input.notes),
          updated_at: now,
        }
      : {
          app_method: input.appMethod,
          updated_at: now,
        };

  // Actualiza en la org real de la fila (puede ser una franquicia).
  const { data, error } = await supabase
    .from("organization_sae_accounts")
    .update(patch)
    .eq("organization_id", current.organization_id)
    .eq("id_cuba", input.idCuba)
    .select(ACCOUNT_COLUMNS)
    .maybeSingle();

  if (error) {
    if (isMissingPaymentUseColumn(error)) {
      throw Object.assign(
        new Error(
          "Falta aplicar la migración de uso de cuentas SAE en Supabase.",
        ),
        { status: 503 },
      );
    }
    throw error;
  }

  const mapped = data ? mapRow(data as unknown as Record<string, unknown>) : null;
  if (!mapped) {
    throw new Error("No se pudo guardar el uso de la cuenta SAE");
  }
  return mapped;
};

const accountRows = (
  organizationId: string,
  cuentas: SaeCuentaBancaria[],
  syncedAt: string,
) => {
  const seen = new Set<string>();
  const rows: Array<Record<string, unknown>> = [];
  cuentas.forEach((cuenta, index) => {
    const idCuba = cuenta.id_cuba.trim();
    const banco = cuenta.banco.trim();
    if (!idCuba || !banco || seen.has(idCuba)) return;
    seen.add(idCuba);
    rows.push({
      organization_id: organizationId,
      id_cuba: idCuba,
      banco,
      numero_cuenta: cuenta.numero_cuenta.trim(),
      receptor_bank: receptorBankForSaeAccount(banco),
      is_active: true,
      sort_order: index,
      synced_at: syncedAt,
      updated_at: syncedAt,
    });
  });
  return rows;
};

export type SaeAccountImportSelection = {
  idCuba: string;
  organizationId: string;
};

export const saeAccountImportRows = (
  catalog: SaeCuentaBancaria[],
  selections: readonly SaeAccountImportSelection[],
  allowedOrganizationIds: readonly string[],
  syncedAt: string,
) => {
  const allowed = new Set(allowedOrganizationIds);
  const byId = new Map(catalog.map((cuenta) => [cuenta.id_cuba, cuenta]));
  const rows: Array<Record<string, unknown>> = [];
  for (const selection of selections) {
    if (!allowed.has(selection.organizationId)) continue;
    const cuenta = byId.get(selection.idCuba);
    if (!cuenta) continue;
    rows.push(...accountRows(selection.organizationId, [cuenta], syncedAt));
  }
  return rows;
};

/**
 * Guarda solo las cuentas elegidas, cada una en la franquicia indicada.
 * La misma cuenta deja de estar activa en las otras organizaciones del grupo.
 */
export const importSelectedSaeAccounts = async (
  supabase: SupabaseClient,
  catalog: SaeCuentaBancaria[],
  selections: readonly SaeAccountImportSelection[],
  allowedOrganizationIds: readonly string[],
) => {
  const syncedAt = new Date().toISOString();
  const rows = saeAccountImportRows(
    catalog,
    selections,
    allowedOrganizationIds,
    syncedAt,
  );
  if (!rows.length) {
    throw Object.assign(
      new Error("Ninguna de las cuentas elegidas está en SAE"),
      { status: 400 },
    );
  }

  for (const row of rows) {
    const organizationId = String(row.organization_id);
    const idCuba = String(row.id_cuba);
    const others = allowedOrganizationIds.filter((id) => id !== organizationId);
    if (!others.length) continue;
    const { error } = await supabase
      .from("organization_sae_accounts")
      .update({ is_active: false, updated_at: syncedAt })
      .eq("id_cuba", idCuba)
      .in("organization_id", others);
    if (error && !isMissingTable(error)) throw error;
  }

  const { error } = await supabase
    .from("organization_sae_accounts")
    .upsert(rows, { onConflict: "organization_id,id_cuba" });
  if (error) {
    if (isMissingTable(error)) {
      throw Object.assign(
        new Error("Falta aplicar la migración de cuentas SAE en Supabase."),
        { status: 503 },
      );
    }
    throw error;
  }
};

/**
 * Reemplaza el catálogo local con las cuentas que SAE tiene registradas.
 * Si el catálogo falla, las credenciales ya guardadas se conservan.
 */
export const syncOrganizationSaeAccounts = async (
  supabase: SupabaseClient,
  organizationId: string,
  config: SaeConfig,
): Promise<SaeAccountSyncResult> => {
  let cuentas: SaeCuentaBancaria[];
  try {
    cuentas = await getSaeCuentasBancarias(config);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "No se pudieron cargar las cuentas de SAE";
    return {
      accounts: await listOrganizationSaeAccounts(supabase, organizationId, {
        activeOnly: true,
      }),
      error: message,
    };
  }

  const syncedAt = new Date().toISOString();
  const rows = accountRows(organizationId, cuentas, syncedAt);
  const activeIds = new Set(rows.map((row) => String(row.id_cuba)));

  if (rows.length) {
    const { error } = await supabase
      .from("organization_sae_accounts")
      .upsert(rows, { onConflict: "organization_id,id_cuba" });
    if (error) {
      if (isMissingTable(error)) {
        return {
          accounts: [],
          error: "Falta aplicar la migración de cuentas SAE en Supabase.",
        };
      }
      throw error;
    }
  }

  const existing = await listOrganizationSaeAccounts(supabase, organizationId);
  const staleIds = existing
    .map((account) => account.id_cuba)
    .filter((idCuba) => !activeIds.has(idCuba));

  if (staleIds.length) {
    const { error } = await supabase
      .from("organization_sae_accounts")
      .update({ is_active: false, synced_at: syncedAt, updated_at: syncedAt })
      .eq("organization_id", organizationId)
      .in("id_cuba", staleIds);
    if (error && !isMissingTable(error)) throw error;
  }

  return {
    accounts: await listOrganizationSaeAccounts(supabase, organizationId, {
      activeOnly: true,
    }),
    error: null,
  };
};

export const deactivateOrganizationSaeAccounts = async (
  supabase: SupabaseClient,
  organizationId: string,
) => {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("organization_sae_accounts")
    .update({ is_active: false, updated_at: now })
    .eq("organization_id", organizationId)
    .eq("is_active", true);
  if (error && !isMissingTable(error)) throw error;
};
