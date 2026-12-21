/** SAE informa el saldo a favor con signo negativo, por ejemplo `-20,00`. */

const stripCurrency = (value: string) =>
  value
    .trim()
    .replace(/\s+/g, "")
    .replace(/USD|VES|BS\.?/gi, "");

export const parseSaeSaldoActual = (value: unknown): number | null => {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") return null;

  const compact = stripCurrency(value);
  if (!compact) return null;

  const match = compact.match(/-?\d+(?:[.,]\d+)?/);
  if (!match) return null;

  const parsed = Number.parseFloat(match[0].replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
};

/** Deuda cobrable. Un saldo negativo es crédito y no genera deuda. */
export const saeOutstandingDebt = (value: unknown): number | null => {
  const saldo = parseSaeSaldoActual(value);
  if (saldo == null) return null;
  return saldo > 0 ? saldo : 0;
};

/** Crédito a favor. SAE lo informa como saldo negativo, por ejemplo `-20,00`. */
export const saeCreditBalance = (value: unknown): number | null => {
  const saldo = parseSaeSaldoActual(value);
  if (saldo == null) return null;
  return saldo < 0 ? Math.abs(saldo) : 0;
};

export const saeHasOutstandingDebt = (value: unknown) => {
  const debt = saeOutstandingDebt(value);
  return debt != null && debt > 0;
};
