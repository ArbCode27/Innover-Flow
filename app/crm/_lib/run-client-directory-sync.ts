export type ClientDirectorySyncSummary = {
  created: number;
  updated: number;
  skipped: number;
  processed: number;
  errors: string[];
};

export type ClientDirectorySyncProgress = ClientDirectorySyncSummary & {
  provider: "wispro" | "sae";
  page: number;
  totalPages: number | null;
  done: boolean;
  message: string;
};

const MAX_PAGES = 500;

type StoredSync = {
  runId: number | null;
  cursor: string | null;
  summary: ClientDirectorySyncSummary;
};

const storageKey = (
  provider: "wispro" | "sae",
  organizationId?: string | null,
  franchise?: string | null,
) =>
  `innover.directory-sync.${organizationId || "org"}.${provider}.${franchise?.trim() || "all"}`;

const readStoredSync = (key: string): StoredSync | null => {
  if (typeof sessionStorage === "undefined") return null;
  try {
    const parsed = JSON.parse(sessionStorage.getItem(key) || "null") as StoredSync | null;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
};

export const runClientDirectorySync = async (
  provider: "wispro" | "sae",
  onProgress?: (progress: ClientDirectorySyncProgress) => void,
  organizationId?: string | null,
  franchise?: string | null,
): Promise<ClientDirectorySyncSummary> => {
  const selectedFranchise = provider === "sae" ? franchise?.trim() || null : null;
  const key = storageKey(provider, organizationId, selectedFranchise);
  const stored = readStoredSync(key);
  let cursor: string | null = stored?.cursor || null;
  let runId: number | null = stored?.runId || null;
  const summary: ClientDirectorySyncSummary = stored?.summary || {
    created: 0,
    updated: 0,
    skipped: 0,
    processed: 0,
    errors: [],
  };
  const label = provider === "wispro" ? "Wispro" : selectedFranchise ? `SAE · ${selectedFranchise}` : "SAE";
  const sourceLabel = provider === "sae" ? "contratos" : "clientes";
  let finished = false;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    onProgress?.({
      ...summary,
      provider,
      page: page + 1,
      totalPages: null,
      done: false,
      message: `Consultando la página ${page + 1} de ${label}…`,
    });

    const response = await fetch("/api/crm/clients/directory-sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, cursor, runId, franchise: selectedFranchise }),
    });
    const payload = (await response.json()) as ClientDirectorySyncSummary & {
      ok?: boolean;
      done?: boolean;
      nextCursor?: string | null;
      page?: number;
      totalPages?: number | null;
      runId?: number | null;
      error?: string;
    };
    if (!response.ok || payload.ok === false) {
      throw new Error(payload.error || "No se pudieron importar los clientes");
    }
    summary.created += payload.created || 0;
    summary.updated += payload.updated || 0;
    summary.skipped += payload.skipped || 0;
    summary.processed += payload.processed || 0;
    for (const error of payload.errors || []) {
      if (summary.errors.length < 8) summary.errors.push(error);
    }
    runId = payload.runId || runId;
    const currentPage = payload.page || page + 1;
    const totalPages = payload.totalPages ?? null;
    const done = Boolean(payload.done);
    if (!done && !payload.nextCursor) {
      throw new Error(
        `La importación de ${label} se detuvo sin una página siguiente y quedó incompleta.`,
      );
    }
    const pageLabel = totalPages
      ? `Página ${currentPage} de ${totalPages}`
      : `Página ${currentPage}`;
    const finishedMessage = `Listo. ${summary.processed} ${sourceLabel} revisados: ${summary.created} personas nuevas, ${summary.updated} actualizadas y ${summary.skipped} omitidas.`;
    onProgress?.({
      ...summary,
      provider,
      page: currentPage,
      totalPages,
      done,
      message: done
        ? finishedMessage
        : `${pageLabel}: ${payload.created || 0} nuevos y ${payload.updated || 0} actualizados en este lote.`,
    });
    if (typeof sessionStorage !== "undefined") {
      if (done) sessionStorage.removeItem(key);
      else {
        sessionStorage.setItem(
          key,
          JSON.stringify({ runId, cursor: payload.nextCursor || null, summary }),
        );
      }
    }
    if (done) {
      finished = true;
      break;
    }
    cursor = payload.nextCursor || null;
  }

  if (!finished) {
    throw new Error(
      `La importación de ${label} llegó al tope de ${MAX_PAGES} páginas y quedó incompleta. Vuelve a ejecutarla para continuar.`,
    );
  }

  return summary;
};
