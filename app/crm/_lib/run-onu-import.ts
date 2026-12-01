export const ONU_IMPORT_BATCH_SIZE = 8;
export const ONU_IMPORT_MAX_PASSES = 3;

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
  retryable?: boolean;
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
  pending?: PreparedRow[];
  error?: string;
};

export const splitOnuImportBatch = (
  chunk: readonly PreparedRow[],
  pending: readonly PreparedRow[],
  errors: readonly OnuImportError[],
  pass: number,
  maxPasses = ONU_IMPORT_MAX_PASSES,
) => {
  const retry = pass < maxPasses;
  const deferred: PreparedRow[] = [];
  const finalErrors: OnuImportError[] = [];
  const seen = new Set<number>();
  const defer = (row: PreparedRow) => {
    if (seen.has(row.row)) return;
    seen.add(row.row);
    deferred.push(row);
  };

  for (const error of errors) {
    const row = chunk.find((item) => item.row === error.row);
    if (retry && error.retryable && row) {
      defer(row);
      continue;
    }
    finalErrors.push(error);
  }
  for (const row of pending) {
    if (retry) {
      defer(row);
      continue;
    }
    finalErrors.push({
      row: row.row,
      name: row.name,
      message: "SmartOLT no respondió a tiempo.",
    });
  }
  return { deferred, finalErrors };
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
  let queue = rows;
  onProgress?.({
    ...summary,
    done: false,
    message: `${rows.length} seriales listos. Vinculando el primer lote…`,
  });

  for (let pass = 1; pass <= ONU_IMPORT_MAX_PASSES && queue.length; pass += 1) {
    const chunks = chunkOnuImportRows(queue);
    const again: PreparedRow[] = [];
    for (let index = 0; index < chunks.length; index += 1) {
      const chunk = chunks[index] || [];
      const from = chunk[0]?.row ?? index + 1;
      const to = chunk.at(-1)?.row ?? from;
      onProgress?.({
        ...summary,
        done: false,
        message:
          pass === 1
            ? `Vinculando filas ${from}–${to} de ${rows.length}…`
            : `Reintentando filas ${from}–${to}. Quedan ${queue.length} seriales.`,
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

      const split = splitOnuImportBatch(
        chunk,
        payload?.pending || [],
        payload?.errors || [],
        pass,
      );
      again.push(...split.deferred);
      summary.linked += payload?.linked || 0;
      summary.updated += payload?.updated || 0;
      summary.skipped += payload?.skipped || 0;
      summary.errors.push(...split.finalErrors);
      summary.processed =
        summary.linked + summary.updated + summary.skipped + summary.errors.length;
      onProgress?.({
        ...summary,
        done: false,
        message: `Lote ${index + 1} de ${chunks.length}: ${payload?.linked || 0} vinculados y ${payload?.updated || 0} actualizados.${
          split.deferred.length ? ` ${split.deferred.length} quedan para reintentar.` : ""
        }`,
      });
    }
    queue = again;
  }

  onProgress?.({
    ...summary,
    done: true,
    message: `Listo. ${summary.total} seriales revisados: ${summary.linked} vinculados, ${summary.updated} actualizados y ${summary.errors.length} con error.`,
  });

  return summary;
};
