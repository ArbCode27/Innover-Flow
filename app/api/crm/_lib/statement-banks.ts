import type { SupabaseClient } from "@supabase/supabase-js";
import { listOrganizationSaeAccountsInScope } from "@/app/api/crm/_lib/sae-accounts";
import { normalizeReceptorBank } from "@/app/crm/_lib/payments";
import {
  statementAliasKey,
  statementBankKey,
  type StatementBankProfile,
  type StatementCatalogAccount,
  type StatementReadMode,
} from "@/app/crm/_lib/bank-statement";

export class StatementCatalogError extends Error {
  readonly status = 502;

  constructor(message = "No se pudo leer el catálogo de cuentas receptoras") {
    super(message);
    this.name = "StatementCatalogError";
  }
}

export type StatementBankOption = StatementBankProfile & {
  isVerifiable: boolean;
  activeAccountCount: number;
};

type ProfileRow = {
  id: string;
  organization_id: string;
  receptor_bank: string;
  aliases: string[] | null;
  read_mode: string;
  requires_account_number: boolean;
  is_verifiable: boolean;
};

const isMissingRelation = (error: unknown) => {
  const code =
    typeof error === "object" && error && "code" in error
      ? String((error as { code?: string }).code || "")
      : "";
  const message =
    typeof error === "object" && error && "message" in error
      ? String((error as { message?: string }).message || "")
      : "";
  return code === "42P01" || code === "PGRST205" || /organization_statement_banks/i.test(message);
};

const readMode = (value: string): StatementReadMode =>
  value === "encabezado" ? "encabezado" : "solo_tabla";

export const canonicalStatementBank = (value: string) =>
  normalizeReceptorBank(value) || value.trim();

export const loadStatementCatalog = async (
  supabase: SupabaseClient,
  organizationIds: string[],
  sessionOrganizationId: string,
) => {
  let accounts;
  try {
    accounts = await listOrganizationSaeAccountsInScope(supabase, organizationIds, {
      activeOnly: true,
    });
  } catch (error) {
    throw new StatementCatalogError(
      error instanceof Error
        ? error.message
        : "No se pudo leer el catálogo de cuentas receptoras",
    );
  }

  const { data, error } = await supabase
    .from("organization_statement_banks")
    .select(
      "id, organization_id, receptor_bank, aliases, read_mode, requires_account_number, is_verifiable",
    )
    .in("organization_id", organizationIds);

  if (error) {
    if (isMissingRelation(error)) {
      throw new StatementCatalogError(
        "Falta el catálogo de bancos verificables por estado de cuenta",
      );
    }
    throw new StatementCatalogError();
  }

  const profiles = (data || []) as ProfileRow[];
  const groups = new Map<string, { name: string; accounts: StatementCatalogAccount[] }>();
  for (const account of accounts) {
    const name = canonicalStatementBank(account.receptor_bank || account.banco);
    if (!name) continue;
    const key = statementBankKey(name);
    const group = groups.get(key) || { name, accounts: [] };
    group.accounts.push({
      id: account.id_cuba,
      bank: name,
      accountNumber: account.numero_cuenta,
    });
    groups.set(key, group);
  }

  const options: StatementBankOption[] = [];
  for (const [key, group] of groups) {
    const matches = profiles.filter(
      (profile) => statementBankKey(canonicalStatementBank(profile.receptor_bank)) === key,
    );
    const profile =
      matches.find((item) => item.organization_id === sessionOrganizationId) ||
      matches[0] ||
      null;
    const aliases = (profile?.aliases || [])
      .map((alias) => statementAliasKey(alias))
      .filter(Boolean);
    options.push({
      id: profile?.id || key,
      name: group.name,
      aliases,
      readMode: profile ? readMode(profile.read_mode) : "solo_tabla",
      requiresAccountNumber: Boolean(profile?.requires_account_number),
      isVerifiable: Boolean(profile?.is_verifiable) && aliases.length > 0,
      activeAccountCount: group.accounts.length,
    });
  }

  options.sort((left, right) => left.name.localeCompare(right.name, "es"));
  return {
    options,
    accounts: [...groups.values()].flatMap((group) => group.accounts),
    verifiable: options.filter(
      (bank) => bank.isVerifiable && bank.activeAccountCount > 0,
    ),
  };
};

export const saveStatementBankProfile = async (
  supabase: SupabaseClient,
  input: {
    organizationId: string;
    name: string;
    aliases: string[];
    readMode: StatementReadMode;
    requiresAccountNumber: boolean;
    isVerifiable: boolean;
  },
) => {
  const receptorBank = canonicalStatementBank(input.name);
  if (!receptorBank) {
    throw new Error("Indica el banco receptor");
  }
  const aliases = [...new Set(input.aliases.map((alias) => statementAliasKey(alias)).filter(Boolean))];
  if (input.isVerifiable && aliases.length === 0) {
    throw new Error("Indica al menos un alias para reconocer el banco en el archivo");
  }
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("organization_statement_banks")
    .upsert(
      {
        organization_id: input.organizationId,
        receptor_bank: receptorBank,
        aliases,
        read_mode: input.readMode,
        requires_account_number: input.requiresAccountNumber,
        is_verifiable: input.isVerifiable,
        updated_at: now,
      },
      { onConflict: "organization_id,receptor_bank" },
    )
    .select("id")
    .maybeSingle<{ id: string }>();
  if (error) {
    if (isMissingRelation(error)) {
      throw new StatementCatalogError(
        "Falta el catálogo de bancos verificables por estado de cuenta",
      );
    }
    throw new Error(error.message);
  }
  return data?.id || null;
};
