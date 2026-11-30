import { createHash, timingSafeEqual } from "crypto";

export type WebhookSecretStatus = "ok" | "missing_config" | "invalid";

const digest = (value: string) => createHash("sha256").update(value).digest();

export const readWebhookSecretHeader = (headers: Headers) =>
  (
    headers.get("x-innover-secret")
    || headers.get("x-webhook-secret")
    || (headers.get("authorization") || "").replace(/^Bearer\s+/i, "")
  ).trim();

/** Compares the configured secret with the header. Empty config is refused. */
export const webhookSecretStatus = (
  expectedRaw: string | undefined,
  providedRaw: string,
): WebhookSecretStatus => {
  const expected = (expectedRaw || "").trim();
  if (!expected) return "missing_config";
  const provided = providedRaw.trim();
  const matches = timingSafeEqual(digest(provided), digest(expected));
  return matches ? "ok" : "invalid";
};
