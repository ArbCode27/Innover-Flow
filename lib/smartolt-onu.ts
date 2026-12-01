export type SmartOltOnuRecord = {
  unique_external_id: string;
  sn: string;
  olt_id: string;
  board: number | null;
  port: number | null;
  onu_number: number | null;
  status: string;
  signal: string;
  zone: string;
  name: string;
};

const asText = (value: unknown) => String(value ?? "").trim();

const asNumber = (value: unknown) => {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const readList = (value: unknown) => {
  if (Array.isArray(value)) return value.filter((item) => item && typeof item === "object");
  if (value && typeof value === "object") return [value];
  return [];
};

export const readOnuFromPayload = (
  data: unknown,
  fallbackSn: string,
): SmartOltOnuRecord | null => {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const list = readList(record.onus ?? record.onu ?? record.response);
  const first = list[0] as Record<string, unknown> | undefined;
  if (!first) return null;
  const serial = asText(first.sn || fallbackSn).toUpperCase().replace(/\s+/g, "");
  const externalId = asText(first.unique_external_id || first.onu_external_id) || serial;
  if (!externalId) return null;
  return {
    unique_external_id: externalId,
    sn: serial || externalId,
    olt_id: asText(first.olt_id),
    board: asNumber(first.board),
    port: asNumber(first.port),
    onu_number: asNumber(first.onu ?? first.onu_number),
    status: asText(first.status),
    signal: asText(first.signal ?? first.signal_1490 ?? first.rx_signal),
    zone: asText(first.zone),
    name: asText(first.name),
  };
};

export const isRetryableSmartOltStatus = (status: number) =>
  status === 408 || status === 429 || status >= 500;
