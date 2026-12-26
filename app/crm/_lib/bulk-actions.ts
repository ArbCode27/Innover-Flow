export type BulkRunResult = {
  ok: number;
  failed: number;
  errors: string[];
};

export const runBulkSequential = async <T>(
  items: T[],
  worker: (item: T) => Promise<void>,
): Promise<BulkRunResult> => {
  let ok = 0;
  const errors: string[] = [];

  for (const item of items) {
    try {
      await worker(item);
      ok += 1;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "No se pudo completar la acción");
    }
  }

  return { ok, failed: errors.length, errors };
};

export const bulkResultMessage = (
  result: BulkRunResult,
  labels: { singular: string; plural: string; verb: string },
) => {
  const noun = result.ok === 1 ? labels.singular : labels.plural;
  if (!result.failed) {
    return `${result.ok} ${noun} ${labels.verb}`;
  }
  if (!result.ok) {
    return result.errors[0] || `No se pudo completar la acción masiva`;
  }
  return `${result.ok} ${noun} ${labels.verb}. ${result.failed} no se pudieron procesar.`;
};
