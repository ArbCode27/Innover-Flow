export const ONU_IMPORT_BATCH_SIZE = 20;

type PreparedRow = {
  row: number;
  id: number | null;
  name: string;
  cedula: string | null;
  serial: string;
};

export type OnuImportError = {
  row: number;
  name: string;
  message: string;
};

export type OnuImportSummary = {
  total: number;
  processed: number;
  linked: number;
  updated: number;
  skipped: number;
  errors: OnuImportError[];
};

export type OnuImportProgress = OnuImportSummary & {
  done: boolean;
  message: string;
};

export const formatOnuImportError = (error: OnuImportError) =>
  `Fila ${error.row}${error.name ? ` · ${error.name}` : ""}: ${error.message}`;

export const formatOnuImportLog = (input: {
  message: string;
  linked: number;
  updated: number;
  activity: readonly string[];
  errors: readonly OnuImportError[];
}) => {
  const summary = [
    "Importación de equipos",
    input.message.trim(),
    `${input.linked} vinculados, ${input.updated} actualizados, ${input.errors.length} con error.`,
  ];
  const activity = input.activity.length ? [...input.activity] : ["Sin avances."];
  const errors = input.errors.length
    ? input.errors.map(formatOnuImportError)
    : ["Sin errores."];
  return [...summary, "", "Avance", ...activity, "", "Errores", ...errors].join("\n");
};

type BatchResult = {
  ok?: boolean;
  linked?: number;
  updated?: number;
  skipped?: number;
  errors?: OnuImportError[];
  error?: string;
};

type PreparedImport = {
  ok?: boolean;
  rows?: PreparedRow[];
  error?: string;
};

export const chunkOnuImportRows = <T>(
  rows: T[],
  size = ONU_IMPORT_BATCH_SIZE,
) => {
  const chunks: T[][] = [];
  for (let index = 0; index < rows.length; index += size) {
    chunks.push(rows.slice(index, index + size));
  }
  return chunks;
};

const readJson = async <T>(response: Response) =>
  (await response.json().catch(() => null)) as T | null;

export const runOnuImport = async (
  file: File,
  onProgress?: (progress: OnuImportProgress) => void,
): Promise<OnuImportSummary> => {
  const summary: OnuImportSummary = {
    total: 0,
    processed: 0,
    linked: 0,
    updated: 0,
    skipped: 0,
    errors: [],
  };

  onProgress?.({
    ...summary,
    done: false,
    message: "Leyendo la plantilla…",
  });

  const body = new FormData();
  body.set("file", file);
  const preparedResponse = await fetch("/api/crm/clients/onu-import", {
    method: "POST",
    body,
  });
  const prepared = await readJson<PreparedImport>(preparedResponse);
  if (!preparedResponse.ok || prepared?.ok === false) {
    throw new Error(prepared?.error || "No se pudo leer la plantilla");
  }

  const rows = prepared?.rows || [];
  if (!rows.length) {
    throw new Error("Ninguna fila tiene serial. Completa la columna Serial del equipo.");
  }

  summary.total = rows.length;
  const chunks = chunkOnuImportRows(rows);
  onProgress?.({
    ...summary,
    done: false,
    message: `${rows.length} seriales listos. Vinculando el primer lote…`,
  });

  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index] || [];
    const from = index * ONU_IMPORT_BATCH_SIZE + 1;
    const to = from + chunk.length - 1;
    onProgress?.({
      ...summary,
      done: false,
      message: `Vinculando ${from}–${to} de ${rows.length}…`,
    });

    const response = await fetch("/api/crm/clients/onu-import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rows: chunk }),
    });
    const payload = await readJson<BatchResult>(response);
    if (!response.ok || payload?.ok === false) {
      throw new Error(payload?.error || "No se pudo vincular este lote de equipos");
    }

    summary.linked += payload?.linked || 0;
    summary.updated += payload?.updated || 0;
    summary.skipped += payload?.skipped || 0;
    summary.processed += chunk.length;
    summary.errors.push(...(payload?.errors || []));
    onProgress?.({
      ...summary,
      done: false,
      message: `Lote ${index + 1} de ${chunks.length}: ${payload?.linked || 0} vinculados y ${payload?.updated || 0} actualizados.`,
    });
  }

  onProgress?.({
    ...summary,
    done: true,
    message: `Listo. ${summary.total} seriales revisados: ${summary.linked} vinculados, ${summary.updated} actualizados y ${summary.errors.length} con error.`,
  });

  return summary;
};
