import type { InstallationMediaInput, InstallationOrder } from "@/lib/installation-orders";

export type InstallationOrderPayload = {
  contactName: string;
  contactPhone?: string | null;
  contactDocument?: string | null;
  contactEmail?: string | null;
  addressText: string;
  mapsUrl?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  city?: string | null;
  neighborhood?: string | null;
  title: string;
  description?: string | null;
  notes?: string | null;
  priority: InstallationOrder["priority"];
  status?: InstallationOrder["status"];
  employeeId?: string | null;
  windowStart?: string | null;
  windowEnd?: string | null;
  crmClientId?: number | null;
  conversationId?: number | null;
  media?: InstallationMediaInput[];
};

const parseError = async (response: Response) => {
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
  };
  const error = new Error(payload.error || "No se pudo completar");
  (error as Error & { code?: string }).code = payload.code;
  return error;
};

const readOrder = async (response: Response) => {
  if (!response.ok) throw await parseError(response);
  const payload = (await response.json()) as { data: InstallationOrder };
  return payload.data;
};

export const installationClient = {
  listOrders: async (franchiseId?: string) => {
    const franchiseQuery = franchiseId ? `?franchise=${encodeURIComponent(franchiseId)}` : "";
    const response = await fetch(`/api/crm/instalaciones${franchiseQuery}`);
    if (!response.ok) throw await parseError(response);
    const payload = (await response.json()) as { data: InstallationOrder[] };
    return payload.data || [];
  },

  getOrder: async (id: string) => {
    const response = await fetch(`/api/crm/instalaciones/${id}`);
    return readOrder(response);
  },

  createOrder: async (input: InstallationOrderPayload) => {
    const response = await fetch("/api/crm/instalaciones", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    return readOrder(response);
  },

  editOrder: async (id: string, input: InstallationOrderPayload) => {
    const response = await fetch(`/api/crm/instalaciones/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "edit", ...input }),
    });
    return readOrder(response);
  },

  finalizeOrder: async (
    id: string,
    resolutionObservation: string,
    resolutionSolution?: string | null,
  ) => {
    const response = await fetch(`/api/crm/instalaciones/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "finalize",
        resolutionObservation,
        resolutionSolution: resolutionSolution || null,
      }),
    });
    return readOrder(response);
  },

  reassignOrder: async (id: string, employeeId: string) => {
    const response = await fetch(`/api/crm/instalaciones/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reassign", employeeId }),
    });
    return readOrder(response);
  },

  deleteOrder: async (id: string) => {
    const response = await fetch(`/api/crm/instalaciones/${id}`, { method: "DELETE" });
    if (!response.ok) throw await parseError(response);
  },

  bulkReassign: async (ids: string[], employeeId: string) => {
    const response = await fetch("/api/crm/instalaciones", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reassign", ids, employeeId }),
    });
    if (!response.ok) throw await parseError(response);
  },

  bulkDelete: async (ids: string[]) => {
    const response = await fetch("/api/crm/instalaciones", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", ids }),
    });
    if (!response.ok) throw await parseError(response);
  },

  uploadFacade: async (file: File) => {
    const form = new FormData();
    form.append("image", file);
    const response = await fetch("/api/crm/media/installation", {
      method: "POST",
      body: form,
    });
    if (!response.ok) throw await parseError(response);
    const payload = (await response.json()) as { data: { url: string } };
    return payload.data.url;
  },
};
