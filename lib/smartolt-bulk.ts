import {
  BULK_ASYNC_CHUNK_SIZE,
  BULK_STATUS_CHUNK_SIZE,
  chunkOnuIds,
  interpretSmartOltPayload,
  type SmartOltItemView,
} from "@/lib/payment-promise";

export type SmartOltCredentials = {
  baseUrl: string;
  apiKey: string;
};

export type SmartOltActionPath =
  | "/api/onu/bulk_enable"
  | "/api/onu/bulk_disable"
  | "/api/onu/check_bulk_task_status";

export type SmartOltCallResult = {
  ok: boolean;
  httpStatus: number;
  error: string | null;
  errorCode: string | null;
  retryAfterMs: number;
  items: SmartOltItemView[];
};

const CHUNK_PAUSE_MS = 300;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const parseRetryAfterMs = (header: string | null) => {
  if (!header) return 1000;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 20_000);
  }
  const date = Date.parse(header);
  if (Number.isFinite(date)) {
    return Math.min(Math.max(date - Date.now(), 0), 20_000);
  }
  return 1000;
};

const readJson = async (response: Response) => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

const postChunkOnce = async (
  credentials: SmartOltCredentials,
  path: SmartOltActionPath,
  ids: string[],
  sendAsync: boolean,
): Promise<SmartOltCallResult> => {
  const body = new URLSearchParams();
  body.set("onus_external_ids", ids.join(","));
  if (sendAsync) body.set("async", "1");

  const response = await fetch(
    `${credentials.baseUrl.replace(/\/+$/, "")}${path}`,
    {
      method: "POST",
      headers: {
        "X-Token": credentials.apiKey,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: body.toString(),
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    },
  );

  const payload = await readJson(response);
  const interpreted = interpretSmartOltPayload(payload, ids);
  const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
  const errorCode =
    interpreted.errorCode ||
    (response.status === 403
      ? "forbidden"
      : response.status === 409
        ? "onu_busy"
        : null);

  if (!response.ok || !interpreted.accepted) {
    return {
      ok: false,
      httpStatus: response.status,
      error:
        interpreted.error ||
        (response.status === 403
          ? "SmartOLT rechazó la petición"
          : `SmartOLT respondió ${response.status}`),
      errorCode,
      retryAfterMs,
      items: [],
    };
  }

  return {
    ok: true,
    httpStatus: response.status,
    error: null,
    errorCode: null,
    retryAfterMs,
    items: interpreted.items,
  };
};

const postChunkWithRetry = async (
  credentials: SmartOltCredentials,
  path: SmartOltActionPath,
  ids: string[],
  sendAsync: boolean,
) => {
  let rateLimitRetries = 0;
  let busyRetries = 0;

  for (;;) {
    const result = await postChunkOnce(credentials, path, ids, sendAsync);
    if (result.ok) return result;

    if (result.httpStatus === 403 || result.errorCode === "forbidden") {
      return result;
    }

    if (result.httpStatus === 429) {
      if (rateLimitRetries >= 1) return result;
      rateLimitRetries += 1;
      await wait(result.retryAfterMs);
      continue;
    }

    const busy =
      result.httpStatus === 409 || result.errorCode === "onu_busy";
    if (busy) {
      if (busyRetries >= 2) return result;
      busyRetries += 1;
      await wait(busyRetries === 1 ? 500 : 1500);
      continue;
    }

    return result;
  }
};

/**
 * Habilita, inhabilita o consulta en lote. Los chunks van en serie.
 * Alta y corte usan `async=1`. Una sola ONU usa el mismo bulk.
 */
export const postSmartOltOnuAction = async (
  credentials: SmartOltCredentials,
  path: SmartOltActionPath,
  onuIds: string[],
): Promise<SmartOltCallResult> => {
  const chunkSize =
    path === "/api/onu/check_bulk_task_status"
      ? BULK_STATUS_CHUNK_SIZE
      : BULK_ASYNC_CHUNK_SIZE;
  const chunks = chunkOnuIds(onuIds, chunkSize);
  if (!chunks.length) {
    return {
      ok: false,
      httpStatus: 400,
      error: "No hay ONU para enviar",
      errorCode: null,
      retryAfterMs: 0,
      items: [],
    };
  }

  const items: SmartOltItemView[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    if (index > 0) await wait(CHUNK_PAUSE_MS);
    const chunk = chunks[index] || [];
    const sendAsync = path !== "/api/onu/check_bulk_task_status";
    const result = await postChunkWithRetry(credentials, path, chunk, sendAsync);
    if (!result.ok) {
      return { ...result, items };
    }
    items.push(...result.items);
  }

  return {
    ok: true,
    httpStatus: 200,
    error: null,
    errorCode: null,
    retryAfterMs: 0,
    items,
  };
};
