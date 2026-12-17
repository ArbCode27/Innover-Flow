const CLOSE_WITHOUT_DETAIL_RE =
  /(listo|ya\s+termin[eé]|ya\s+acab[eé]|cierra(?:lo)?|cerrarlo|finaliza(?:r)?|finalic[eé]|termin[eé]|acab[eé]|\bdone\b)/i;

const DETAIL_REQUEST_RE =
  /\b(ficha|detalle|detalles|foto(?:s)?(?:\s+de)?(?:\s+la)?\s*fachada|fachada|ubicaci[oó]n|direcci[oó]n|mapa)\b/i;

const LIST_REQUEST_RE =
  /\b(mis\s+(tickets|casos|visitas|instalaciones)|pendientes|qu[eé]\s+tengo|listado|cola|instalaciones|instalar|ruta|tickets)\b/i;

const INSTALLATION_QUEUE_RE =
  /\b(instalaciones|instalar|orden(?:es|es)?\s+de\s+instalaci[oó]n)\b/i;
const TICKET_QUEUE_RE = /\b(tickets?|soporte|fallas?)\b/i;
const TODAY_RE = /\bhoy\b/i;
const TOMORROW_RE = /\bmañana\b/i;

export type TechnicianQueue = "all" | "tickets" | "installations";
export type TechnicianTemporal = "today" | "tomorrow" | null;

export const parseTechnicianQueueIntent = (
  text: string | null | undefined,
): { queue: TechnicianQueue; temporal: TechnicianTemporal } => {
  const raw = String(text || "");
  const wantsInstallations = INSTALLATION_QUEUE_RE.test(raw);
  const wantsTickets = TICKET_QUEUE_RE.test(raw);
  let queue: TechnicianQueue = "all";
  if (wantsInstallations && !wantsTickets) queue = "installations";
  else if (wantsTickets && !wantsInstallations) queue = "tickets";
  const temporal: TechnicianTemporal = TOMORROW_RE.test(raw)
    ? "tomorrow"
    : TODAY_RE.test(raw)
      ? "today"
      : null;
  return { queue, temporal };
};

export const looksLikeCloseIntent = (text: string | null | undefined) =>
  CLOSE_WITHOUT_DETAIL_RE.test(String(text || "").trim());

export const looksLikeDetailRequest = (text: string | null | undefined) => {
  const raw = String(text || "").trim();
  if (!raw) return false;
  if (/\bcompleto\b/i.test(raw) && !DETAIL_REQUEST_RE.test(raw)) return false;
  return DETAIL_REQUEST_RE.test(raw);
};

export const looksLikeListRequest = (text: string | null | undefined) =>
  LIST_REQUEST_RE.test(String(text || "").trim());

export const observationLooksSufficient = (value: string | null | undefined) =>
  String(value || "").trim().length >= 3;

export const extractObservationAfterCloseCue = (text: string | null | undefined) => {
  const raw = String(text || "").trim();
  if (!raw) return "";
  const stripped = raw
    .replace(CLOSE_WITHOUT_DETAIL_RE, " ")
    .replace(/\b(con\s+la\s+observaci[oó]n|observaci[oó]n|reporte)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stripped;
};

export const shouldSkipDetailFastPath = (input: {
  awaitingCloseObservation: boolean;
  inboundIsAudio: boolean;
  text: string | null | undefined;
}) => {
  if (input.awaitingCloseObservation) return true;
  if (input.inboundIsAudio) return true;
  if (/\bcompleto\b/i.test(String(input.text || ""))) return true;
  return false;
};

export const ASK_CLOSE_OBSERVATION =
  "Para cerrarlo necesito la observación de la visita en una frase (texto o nota de voz).";

export const formatFinalizeConfirmation = (publicId: number, clientName: string | null) => {
  const name = clientName?.trim();
  return name
    ? `Listo. Cerré #${publicId} (${name}) con la observación registrada.`
    : `Listo. Cerré #${publicId} con la observación registrada.`;
};
