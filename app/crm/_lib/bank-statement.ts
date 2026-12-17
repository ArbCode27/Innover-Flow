export const STATEMENT_PAYMENT_LIMIT = 2000;
export const STATEMENT_BALANCE_TOLERANCE = 0.01;

export type StatementReadMode = "encabezado" | "solo_tabla";

export type StatementBankProfile = {
  id: string;
  name: string;
  aliases: string[];
  readMode: StatementReadMode;
  requiresAccountNumber: boolean;
};

export type StatementCatalogAccount = {
  id: string;
  bank: string;
  accountNumber: string;
};

export type StatementPoolPayment = {
  id: string;
  clientName: string | null;
  reference: string;
  amount: number | null;
  bank: string;
  status: string;
  conciliado: boolean;
  legacyReported: boolean;
  readyToConciliate: boolean;
};

export type StatementHeader = {
  institution: string | null;
  accountNumber: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  openingBalance: number | null;
  creditCount: number | null;
  creditTotal: number | null;
  debitCount: number | null;
  debitTotal: number | null;
  closingBalance: number | null;
};

export type StatementReadyPayment = {
  paymentId: string;
  clientName: string | null;
  reference: string;
  amount: number;
  accountId: string;
  bank: string;
};

export type StatementHeldReason = "ambiguous" | "sin_registrar" | "conciliado";

export type StatementHeldPayment = {
  reason: StatementHeldReason;
  reference: string;
  amount: number;
  clients: string[];
};

export type StatementMissingCredit = {
  reference: string;
  amount: number;
  description: string;
};

export type StatementPreview = {
  canReconcile: boolean;
  blockReason: string | null;
  header: StatementHeader;
  account: { id: string; bank: string; accountNumber: string } | null;
  ready: StatementReadyPayment[];
  held: StatementHeldPayment[];
  missing: StatementMissingCredit[];
  warnings: string[];
  paymentFrom: string;
  paymentTo: string;
};

export class StatementReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StatementReadError";
  }
}

const COLUMN_ALIASES = {
  fecha: ["fecha", "date"],
  referencia: ["numero de referencia", "nro referencia", "referencia", "ref"],
  descripcion: ["descripcion", "concepto", "detalle"],
  debito: ["debitos", "debito", "egresos", "egreso", "cargos", "cargo"],
  credito: ["creditos", "credito", "ingresos", "ingreso", "abonos", "abono"],
  saldo: ["saldo", "balance"],
} as const;

type ColumnKey = keyof typeof COLUMN_ALIASES;

const SUMMARY_LABELS = new Set(["saldoinicial", "saldototal", "saldofinal"]);

export const statementAliasKey = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

export const statementBankKey = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export const selectStatementBank = (
  banks: StatementBankProfile[],
  requested: string,
) => {
  const raw = requested.trim();
  if (!raw) return null;
  const byId = banks.find((bank) => bank.id === raw);
  if (byId) return byId;
  const key = statementBankKey(raw);
  return banks.find((bank) => statementBankKey(bank.name) === key) || null;
};

export const parseStatementAmount = (raw: string): number | null => {
  const trimmed = String(raw || "").trim();
  if (!trimmed || trimmed === "-" || trimmed === "—") return null;
  let text = trimmed.replace(/[^\d,.-]/g, "");
  if (!text || text === "-" || text === "." || text === ",") return null;
  const negative = text.startsWith("-");
  text = text.replace(/-/g, "");
  const hasComma = text.includes(",");
  const hasDot = text.includes(".");
  let normalized = text;
  if (hasComma && hasDot) {
    normalized =
      text.lastIndexOf(",") > text.lastIndexOf(".")
        ? text.replace(/\./g, "").replace(",", ".")
        : text.replace(/,/g, "");
  } else if (hasComma) {
    const parts = text.split(",");
    normalized =
      parts.length === 2 && parts[1].length <= 2
        ? `${parts[0].replace(/\./g, "")}.${parts[1]}`
        : text.replace(/,/g, "");
  } else if (hasDot) {
    const parts = text.split(".");
    if (parts.length > 2) normalized = text.replace(/\./g, "");
    else if (parts[1]?.length === 3) normalized = text.replace(".", "");
  }
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  const signed = negative ? -value : value;
  return Math.round(signed * 100) / 100;
};

export const cleanStatementReference = (raw: string) => {
  let text = String(raw || "").trim();
  text = text.replace(/^'+/, "");
  if (text.startsWith("=")) text = text.slice(1).trim();
  text = text.replace(/^["']+|["']+$/g, "");
  text = text.replace(/^'+/, "");
  return text.trim();
};

export const referenceDigits = (raw: string) =>
  cleanStatementReference(raw).replace(/\D/g, "");

export const referencesMatch = (leftRaw: string, rightRaw: string) => {
  const left = referenceDigits(leftRaw);
  const right = referenceDigits(rightRaw);
  if (left.length < 6 || right.length < 6) return false;
  return left === right || left.endsWith(right) || right.endsWith(left);
};

export const parseStatementDate = (raw: string): string | null => {
  const text = String(raw || "").trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return validIso(iso[1], iso[2], iso[3]);
  }
  const dmy = text.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (!dmy) return null;
  return validIso(dmy[3], dmy[2], dmy[1]);
};

const validIso = (year: string, month: string, day: string) => {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  ) {
    return null;
  }
  return `${year}-${month}-${day}`;
};

export const formatStatementDate = (iso: string) => {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  return `${match[3]}/${match[2]}/${match[1]}`;
};

const foldLabel = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const compactLabel = (value: string) => foldLabel(value).replace(/ /g, "");

const amountsClose = (left: number, right: number) =>
  Math.abs(Math.round(left * 100) - Math.round(right * 100)) <=
  Math.round(STATEMENT_BALANCE_TOLERANCE * 100);

const sumAmounts = (values: number[]) =>
  Math.round(values.reduce((total, value) => total + value, 0) * 100) / 100;

const headerCellMatches = (cell: string, alias: string) => {
  const folded = foldLabel(cell);
  return folded === alias || folded.startsWith(`${alias} `) || folded.endsWith(` ${alias}`) || folded.includes(` ${alias} `);
};

const detectColumns = (cells: string[]) => {
  const columns = new Map<ColumnKey, number>();
  cells.forEach((cell, index) => {
    (Object.keys(COLUMN_ALIASES) as ColumnKey[]).forEach((key) => {
      if (columns.has(key)) return;
      const matched = COLUMN_ALIASES[key].some((alias) => headerCellMatches(cell, alias));
      if (matched) columns.set(key, index);
    });
  });
  if (!columns.has("referencia") || !columns.has("credito")) return null;
  return columns;
};

const splitCsvLine = (line: string, delimiter: string) => {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (char === delimiter && !quoted) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
};

const hasDistinctMovementColumns = (matrix: string[][]) =>
  matrix.some((row) => {
    const columns = detectColumns(row);
    if (!columns) return false;
    return columns.get("referencia") !== columns.get("credito");
  });

export const matrixFromDelimitedText = (raw: string): string[][] => {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = text.split("\n").filter((line) => line.trim().length > 0);
  if (!lines.length) return [];
  const candidates = [
    lines.map((line) => splitCsvLine(line, "\t")),
    lines.map((line) => splitCsvLine(line, ";")),
    lines.map((line) => splitCsvLine(line, ",")),
    lines.map((line) => line.trim().split(/\s{2,}/).map((cell) => cell.trim())),
  ];
  return candidates.find(hasDistinctMovementColumns) || candidates[3];
};

const realignRow = (
  cells: string[],
  columns: Map<ColumnKey, number>,
  width: number,
) => {
  if (cells.length <= width) return cells;
  const descriptionIndex = columns.get("descripcion");
  if (descriptionIndex === undefined) return cells.slice(0, width);
  const extra = cells.length - width;
  const description = cells
    .slice(descriptionIndex, descriptionIndex + 1 + extra)
    .join(" ")
    .trim();
  return [
    ...cells.slice(0, descriptionIndex),
    description,
    ...cells.slice(descriptionIndex + 1 + extra),
  ];
};

const isSummaryRow = (cells: string[]) =>
  cells.some((cell) => SUMMARY_LABELS.has(compactLabel(cell)));

const readCell = (cells: string[], columns: Map<ColumnKey, number>, key: ColumnKey) => {
  const index = columns.get(key);
  if (index === undefined) return "";
  return String(cells[index] || "").trim();
};

const emptyHeader = (): StatementHeader => ({
  institution: null,
  accountNumber: null,
  periodFrom: null,
  periodTo: null,
  openingBalance: null,
  creditCount: null,
  creditTotal: null,
  debitCount: null,
  debitTotal: null,
  closingBalance: null,
});

const readLabeledAmount = (line: string, label: RegExp) => {
  const match = line.match(label);
  if (!match) return null;
  return parseStatementAmount(match[1] || "");
};

const readMovementTotal = (line: string, kind: "credit" | "debit") => {
  const word = kind === "credit" ? "creditos?" : "debitos?";
  const match = line.match(
    new RegExp(
      `(?:total\\s+)?${word}\\s*[:\\-]?\\s*(\\d+)?\\s*(?:operaciones|ops|movimientos)?\\s*[:\\-]?\\s*([\\d][\\d.,]*)`,
      "i",
    ),
  );
  if (!match) return null;
  const count = match[1] ? Number(match[1]) : null;
  const total = parseStatementAmount(match[2] || "");
  if (total === null) return null;
  return {
    count: count !== null && Number.isFinite(count) ? count : null,
    total,
  };
};

const asciiLine = (line: string) =>
  line.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const readPreamble = (lines: string[]): StatementHeader => {
  const header = emptyHeader();
  for (const source of lines) {
    const line = asciiLine(source);
    const institution = line.match(/(?:institucion|banco)\s*[:\-]\s*(.+)$/i);
    if (institution?.[1] && !header.institution && !/cuenta/i.test(institution[1])) {
      header.institution = institution[1].trim();
    }
    const account = line.match(
      /(?:numero|nro|no)\.?\s*(?:de\s+)?cuenta\s*[:\-]?\s*([0-9][0-9\s-]{8,})/i,
    );
    if (account?.[1] && !header.accountNumber) {
      header.accountNumber = account[1].replace(/\D/g, "");
    }
    const period = line.match(
      /(\d{2}\/\d{2}\/\d{4})\s*(?:al|a|-|–|—)\s*(\d{2}\/\d{2}\/\d{4})/i,
    );
    if (period && !header.periodFrom) {
      header.periodFrom = parseStatementDate(period[1]);
      header.periodTo = parseStatementDate(period[2]);
    }
    const opening = readLabeledAmount(line, /saldo\s+inicial\s*[:\-]?\s*([\d][\d.,]*)/i);
    if (opening !== null && header.openingBalance === null) header.openingBalance = opening;
    const closing = readLabeledAmount(line, /saldo\s+final\s*[:\-]?\s*([\d][\d.,]*)/i);
    if (closing !== null && header.closingBalance === null) header.closingBalance = closing;
    if (header.creditTotal === null && /credito/i.test(line) && !/saldo/i.test(line)) {
      const credits = readMovementTotal(line, "credit");
      if (credits) {
        header.creditCount = credits.count;
        header.creditTotal = credits.total;
      }
    }
    if (header.debitTotal === null && /debito/i.test(line) && !/saldo/i.test(line)) {
      const debits = readMovementTotal(line, "debit");
      if (debits) {
        header.debitCount = debits.count;
        header.debitTotal = debits.total;
      }
    }
  }
  return header;
};

const institutionMatches = (institution: string, bank: StatementBankProfile) => {
  const folded = statementAliasKey(institution);
  if (!folded) return false;
  return bank.aliases.some((alias) => {
    const key = statementAliasKey(alias);
    if (!key) return false;
    return folded.includes(key) || key.includes(folded);
  });
};

const accountDigits = (value: string) => value.replace(/\D/g, "");

const accountsMatchNumber = (
  accounts: StatementCatalogAccount[],
  fileNumber: string,
) => {
  const file = accountDigits(fileNumber);
  return accounts.filter((account) => {
    const digits = accountDigits(account.accountNumber);
    if (!digits || file.length < 10) return false;
    return digits === file || digits.endsWith(file) || file.endsWith(digits);
  });
};

const resolveAccount = (input: {
  bank: StatementBankProfile;
  accounts: StatementCatalogAccount[];
  fileAccountNumber: string | null;
}) => {
  const sameBank = input.accounts.filter(
    (account) => statementBankKey(account.bank) === statementBankKey(input.bank.name),
  );
  const fileNumber = input.fileAccountNumber ? accountDigits(input.fileAccountNumber) : "";
  if (fileNumber) {
    const matches = accountsMatchNumber(sameBank, fileNumber);
    if (matches.length === 1) {
      return { account: matches[0], blockReason: null as string | null };
    }
    if (matches.length === 0) {
      return {
        account: null,
        blockReason: `La cuenta ${fileNumber} no está en el catálogo de ${input.bank.name}.`,
      };
    }
    return {
      account: null,
      blockReason: `Hay ${matches.length} cuentas de ${input.bank.name} con el número ${fileNumber}.`,
    };
  }
  if (input.bank.requiresAccountNumber) {
    return {
      account: null,
      blockReason: `${input.bank.name} exige que el archivo traiga el número de cuenta.`,
    };
  }
  if (sameBank.length === 1) {
    return { account: sameBank[0], blockReason: null };
  }
  if (sameBank.length === 0) {
    return {
      account: null,
      blockReason: `No hay una cuenta activa de ${input.bank.name} en el catálogo.`,
    };
  }
  return {
    account: null,
    blockReason: `Hay ${sameBank.length} cuentas activas de ${input.bank.name}. Deja una sola activa o usa un archivo que traiga el número de cuenta.`,
  };
};

const clientNames = (payments: StatementPoolPayment[]) =>
  [...new Set(payments.map((payment) => String(payment.clientName || "").trim()).filter(Boolean))];

type CreditRow = {
  reference: string;
  amount: number;
  description: string;
  debit: number;
};

export const analyzeStatement = (input: {
  rows?: string[][];
  text?: string;
  bank: StatementBankProfile;
  paymentFrom: string;
  paymentTo: string;
  accounts: StatementCatalogAccount[];
  payments: StatementPoolPayment[];
  paymentsTruncated?: boolean;
}): StatementPreview => {
  const rows = input.rows || (input.text ? matrixFromDelimitedText(input.text) : []);
  let headerIndex = -1;
  let tableColumns: Map<ColumnKey, number> | null = null;
  for (let index = 0; index < rows.length; index += 1) {
    const detected = detectColumns(rows[index] || []);
    if (!detected) continue;
    headerIndex = index;
    tableColumns = detected;
    break;
  }
  if (headerIndex < 0 || !tableColumns) {
    throw new StatementReadError("El documento no trae la tabla de movimientos");
  }
  const width = Math.max(...tableColumns.values()) + 1;
  const preamble = readPreamble(
    rows.slice(0, headerIndex).map((row) => row.join(" ").trim()).filter(Boolean),
  );

  if (input.bank.readMode === "encabezado") {
    if (!preamble.institution || !institutionMatches(preamble.institution, input.bank)) {
      throw new StatementReadError(`El documento no corresponde a ${input.bank.name}`);
    }
    const digits = accountDigits(preamble.accountNumber || "");
    if (digits.length < 10) {
      throw new StatementReadError("La cuenta del documento debe tener al menos 10 dígitos");
    }
    preamble.accountNumber = digits;
    if (
      !preamble.periodFrom ||
      !preamble.periodTo ||
      preamble.periodFrom !== input.paymentFrom ||
      preamble.periodTo !== input.paymentTo
    ) {
      const documentPeriod =
        preamble.periodFrom && preamble.periodTo
          ? `${formatStatementDate(preamble.periodFrom)} al ${formatStatementDate(preamble.periodTo)}`
          : "sin período legible";
      throw new StatementReadError(
        `El período del documento (${documentPeriod}) no coincide con el rango elegido (${formatStatementDate(input.paymentFrom)} al ${formatStatementDate(input.paymentTo)}).`,
      );
    }
  }

  const credits: CreditRow[] = [];
  const debitAmounts: number[] = [];
  const rememberSummaryBalance = (cells: string[]) => {
    const label = cells.map(compactLabel).find((cell) => SUMMARY_LABELS.has(cell));
    const amount = [...cells]
      .reverse()
      .map((cell) => parseStatementAmount(cell))
      .find((value): value is number => value !== null);
    if (amount === undefined) return;
    if (label === "saldoinicial" && preamble.openingBalance === null) {
      preamble.openingBalance = amount;
    }
    if (label === "saldofinal" && preamble.closingBalance === null) {
      preamble.closingBalance = amount;
    }
  };
  rows.slice(headerIndex + 1).forEach((row) => {
    if (isSummaryRow(row)) {
      rememberSummaryBalance(row);
      return;
    }
    const cells = realignRow(row, tableColumns, width);
    if (isSummaryRow(cells)) {
      rememberSummaryBalance(cells);
      return;
    }
    const credit = parseStatementAmount(readCell(cells, tableColumns, "credito")) || 0;
    const debit = parseStatementAmount(readCell(cells, tableColumns, "debito")) || 0;
    if (debit > 0) debitAmounts.push(debit);
    if (credit <= 0) return;
    credits.push({
      reference: cleanStatementReference(readCell(cells, tableColumns, "referencia")),
      amount: credit,
      description: readCell(cells, tableColumns, "descripcion"),
      debit,
    });
  });

  const warnings: string[] = [];
  if (input.paymentsTruncated) {
    warnings.push("Solo se revisaron los primeros 2000 pagos del rango.");
  }

  let creditBlock: string | null = null;
  if (input.bank.readMode === "encabezado") {
    const counted = credits.length;
    const summed = sumAmounts(credits.map((credit) => credit.amount));
    if (
      preamble.creditCount === null ||
      preamble.creditTotal === null ||
      preamble.creditCount !== counted ||
      !amountsClose(preamble.creditTotal, summed)
    ) {
      creditBlock = `Los créditos no cuadran con el encabezado: indica ${preamble.creditCount ?? "sin cantidad"} operaciones por ${preamble.creditTotal ?? "sin total"} y la tabla tiene ${counted} por ${summed}.`;
    }
    if (
      preamble.openingBalance !== null &&
      preamble.closingBalance !== null &&
      preamble.creditTotal !== null &&
      preamble.debitTotal !== null
    ) {
      const expected =
        Math.round(
          (preamble.openingBalance + preamble.creditTotal - preamble.debitTotal) * 100,
        ) / 100;
      if (!amountsClose(expected, preamble.closingBalance)) {
        warnings.push(
          `El saldo final no cuadra: saldo inicial + créditos − débitos = ${expected} y el documento indica ${preamble.closingBalance}.`,
        );
      }
    }
  } else {
    preamble.periodFrom = input.paymentFrom;
    preamble.periodTo = input.paymentTo;
    preamble.creditCount = credits.length;
    preamble.creditTotal = sumAmounts(credits.map((credit) => credit.amount));
    preamble.debitTotal = sumAmounts(debitAmounts);
    if (preamble.openingBalance !== null && preamble.closingBalance !== null) {
      const expected =
        Math.round(
          (preamble.openingBalance + (preamble.creditTotal || 0) - (preamble.debitTotal || 0)) *
            100,
        ) / 100;
      if (!amountsClose(expected, preamble.closingBalance)) {
        warnings.push(
          `El saldo final no cuadra: saldo inicial + créditos − débitos = ${expected} y el documento indica ${preamble.closingBalance}.`,
        );
      }
    }
  }

  const resolved = resolveAccount({
    bank: input.bank,
    accounts: input.accounts,
    fileAccountNumber: preamble.accountNumber,
  });

  const pool = input.payments.filter((payment) => {
    if (payment.status === "RECHAZADO" || payment.status === "DUPLICADO") return false;
    return statementBankKey(payment.bank) === statementBankKey(input.bank.name);
  });

  type Draft =
    | { kind: "missing"; credit: CreditRow }
    | { kind: "ambiguous"; credit: CreditRow; clients: string[] }
    | { kind: "match"; credit: CreditRow; payment: StatementPoolPayment };

  const drafts: Draft[] = credits.map((credit) => {
    let candidates = pool.filter((payment) =>
      referencesMatch(credit.reference, payment.reference),
    );
    if (candidates.length > 1) {
      const byAmount = candidates.filter(
        (payment) =>
          payment.amount !== null && amountsClose(payment.amount, credit.amount),
      );
      if (byAmount.length === 1) candidates = byAmount;
    }
    if (candidates.length === 0) return { kind: "missing", credit };
    if (candidates.length > 1) {
      return { kind: "ambiguous", credit, clients: clientNames(candidates) };
    }
    const only = candidates[0];
    const sameReference = referenceDigits(credit.reference) === referenceDigits(only.reference);
    const amountMatches =
      only.amount !== null && amountsClose(only.amount, credit.amount);
    if (!sameReference && !amountMatches) {
      return { kind: "ambiguous", credit, clients: clientNames(candidates) };
    }
    return { kind: "match", credit, payment: only };
  });

  const claims = new Map<string, number>();
  drafts.forEach((draft) => {
    if (draft.kind !== "match") return;
    claims.set(draft.payment.id, (claims.get(draft.payment.id) || 0) + 1);
  });

  const ready: StatementReadyPayment[] = [];
  const held: StatementHeldPayment[] = [];
  const missing: StatementMissingCredit[] = [];

  drafts.forEach((draft) => {
    if (draft.kind === "missing") {
      missing.push({
        reference: draft.credit.reference,
        amount: draft.credit.amount,
        description: draft.credit.description,
      });
      return;
    }
    if (draft.kind === "ambiguous" || (draft.kind === "match" && (claims.get(draft.payment.id) || 0) > 1)) {
      const clients =
        draft.kind === "ambiguous"
          ? draft.clients
          : clientNames([draft.payment]);
      held.push({
        reason: "ambiguous",
        reference: draft.credit.reference,
        amount: draft.credit.amount,
        clients,
      });
      return;
    }
    const payment = draft.payment;
    if (payment.conciliado) {
      held.push({
        reason: "conciliado",
        reference: draft.credit.reference,
        amount: draft.credit.amount,
        clients: clientNames([payment]),
      });
      return;
    }
    if (!payment.readyToConciliate || payment.legacyReported) {
      held.push({
        reason: "sin_registrar",
        reference: draft.credit.reference,
        amount: draft.credit.amount,
        clients: clientNames([payment]),
      });
      return;
    }
    if (!resolved.account) return;
    ready.push({
      paymentId: payment.id,
      clientName: payment.clientName,
      reference: draft.credit.reference,
      amount: draft.credit.amount,
      accountId: resolved.account.id,
      bank: input.bank.name,
    });
  });

  const blockReason =
    creditBlock ||
    resolved.blockReason ||
    (ready.length === 0 ? "No hay pagos listos para conciliar." : null);

  return {
    canReconcile: blockReason === null && ready.length > 0 && Boolean(resolved.account),
    blockReason,
    header: preamble,
    account: resolved.account
      ? {
          id: resolved.account.id,
          bank: input.bank.name,
          accountNumber: accountDigits(resolved.account.accountNumber),
        }
      : null,
    ready,
    held,
    missing,
    warnings,
    paymentFrom: input.paymentFrom,
    paymentTo: input.paymentTo,
  };
};
