export type FranchiseClaimCounts = {
  moved: number;
  merged: number;
  skipped: number;
};

const EMPTY_CLAIM: FranchiseClaimCounts = {
  moved: 0,
  merged: 0,
  skipped: 0,
};

const asCount = (value: unknown) => {
  const count = Number(value ?? 0);
  if (!Number.isFinite(count) || count < 0) return 0;
  return Math.trunc(count);
};

export const readFranchiseClaimCounts = (data: unknown): FranchiseClaimCounts => {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return { ...EMPTY_CLAIM };
  const record = row as Record<string, unknown>;
  return {
    moved: asCount(record.moved),
    merged: asCount(record.merged),
    skipped: asCount(record.skipped),
  };
};

export const formatFranchiseClaimMessage = (
  base: string,
  claim: FranchiseClaimCounts | null | undefined,
) => {
  if (!claim) return base;
  const parts = [
    claim.moved === 1
      ? "1 cliente pasó a la franquicia"
      : claim.moved > 1
        ? `${claim.moved} clientes pasaron a la franquicia`
        : "",
    claim.merged === 1
      ? "1 ficha se unió con la que ya estaba en la franquicia"
      : claim.merged > 1
        ? `${claim.merged} fichas se unieron con las que ya estaban en la franquicia`
        : "",
    claim.skipped === 1
      ? "1 cliente se omitió porque coincidía con fichas distintas"
      : claim.skipped > 1
        ? `${claim.skipped} clientes se omitieron porque coincidían con fichas distintas`
        : "",
  ].filter(Boolean);
  if (!parts.length) return base;
  return `${base}. ${parts.join(". ")}.`;
};
