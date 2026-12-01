export type BillingSystem = "wispro" | "sae";

export type BillingConnections = {
  wispro: boolean;
  sae: boolean;
};

export const resolveBillingSystem = (input: {
  wisproId?: string | null;
  saeAbonadoId?: string | null;
  connections: BillingConnections;
  preference?: BillingSystem | null;
}): BillingSystem | null => {
  if (!input.connections.wispro && !input.connections.sae) return null;

  const wisproLinked = Boolean(input.wisproId?.trim()) && input.connections.wispro;
  const saeLinked = Boolean(input.saeAbonadoId?.trim()) && input.connections.sae;
  if (wisproLinked) return "wispro";
  if (saeLinked) return "sae";

  if (input.connections.wispro && input.connections.sae) {
    return input.preference === "wispro" || input.preference === "sae"
      ? input.preference
      : null;
  }

  if (input.connections.wispro) return "wispro";
  return input.connections.sae ? "sae" : null;
};

export const resolvePaymentBillingSystem = (input: {
  wisproClientId?: string | null;
  connections: BillingConnections;
}): BillingSystem | null => {
  const taggedWispro = Boolean(input.wisproClientId?.trim());
  if (taggedWispro) return input.connections.wispro ? "wispro" : null;
  if (input.connections.sae) return "sae";
  if (input.connections.wispro) return "wispro";
  return null;
};
