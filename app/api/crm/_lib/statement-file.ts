import ExcelJS from "exceljs";
import {
  StatementReadError,
  matrixFromDelimitedText,
} from "@/app/crm/_lib/bank-statement";

export const STATEMENT_FILE_MAX_BYTES = 8 * 1024 * 1024;

const EXTENSIONS = new Set(["xls", "xlsx", "csv", "tsv", "txt"]);

const decodeText = (bytes: Buffer) => {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return bytes.subarray(2).toString("utf16le");
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return bytes.subarray(3).toString("utf8");
  }
  return bytes.toString("utf8");
};

const isZip = (bytes: Buffer) => bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;

const isOle = (bytes: Buffer) =>
  bytes.length >= 4 &&
  bytes[0] === 0xd0 &&
  bytes[1] === 0xcf &&
  bytes[2] === 0x11 &&
  bytes[3] === 0xe0;

const looksLikeText = (bytes: Buffer) => {
  const sample = bytes.subarray(0, 4096);
  if (sample.includes(0)) return false;
  return !isZip(bytes) && !isOle(bytes);
};

const cellText = (value: ExcelJS.CellValue): string => {
  if (value == null) return "";
  if (value instanceof Date) {
    const day = String(value.getDate()).padStart(2, "0");
    const month = String(value.getMonth() + 1).padStart(2, "0");
    return `${day}/${month}/${value.getFullYear()}`;
  }
  if (typeof value === "number") {
    return Number.isInteger(value) ? String(value) : String(value);
  }
  if (typeof value === "string" || typeof value === "boolean") return String(value);
  if (typeof value === "object" && "richText" in value && Array.isArray(value.richText)) {
    return value.richText.map((part) => part.text || "").join("");
  }
  if (typeof value === "object" && "text" in value && typeof value.text === "string") {
    return value.text;
  }
  if (typeof value === "object" && "result" in value) {
    return cellText(value.result as ExcelJS.CellValue);
  }
  return "";
};

const matrixFromWorkbook = async (bytes: Buffer) => {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw new StatementReadError("El documento no trae la tabla de movimientos");
  }
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    const cells = values.map((value) => cellText(value as ExcelJS.CellValue).trim());
    if (cells.some(Boolean)) rows.push(cells);
  });
  if (!rows.length) {
    throw new StatementReadError("El documento no trae la tabla de movimientos");
  }
  return rows;
};

export const readStatementMatrix = async (fileName: string, bytes: Buffer) => {
  if (!bytes.length) {
    throw new StatementReadError("El archivo está vacío");
  }
  if (bytes.length > STATEMENT_FILE_MAX_BYTES) {
    throw new StatementReadError("El archivo supera el máximo de 8 MB");
  }
  const extension = fileName.toLowerCase().split(".").pop() || "";
  if (!EXTENSIONS.has(extension)) {
    throw new StatementReadError("Usa un archivo .xls, .xlsx, .csv, .tsv o .txt");
  }
  if (extension === "csv" || extension === "tsv" || extension === "txt" || looksLikeText(bytes)) {
    return matrixFromDelimitedText(decodeText(bytes));
  }
  if (isOle(bytes)) {
    throw new StatementReadError(
      "Este .xls binario no se puede verificar. Guárdalo como .xlsx o .csv.",
    );
  }
  try {
    return await matrixFromWorkbook(bytes);
  } catch (error) {
    if (error instanceof StatementReadError) throw error;
    throw new StatementReadError("No se pudo leer el estado de cuenta");
  }
};
