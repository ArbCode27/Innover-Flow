import type { FieldWorkItem, WorkQueue, WorkScope, WorkTemporal } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

export const caracasDayRange = (
  temporal: Exclude<WorkTemporal, null>,
  now: Date = new Date(),
) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Caracas",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  const day = Number(parts.find((part) => part.type === "day")?.value);
  const startUtc = Date.UTC(year, month - 1, day, 4, 0, 0, 0);
  const start = startUtc + (temporal === "tomorrow" ? DAY_MS : 0);
  return { start, end: start + DAY_MS };
};

export const compareWorkItems = (left: FieldWorkItem, right: FieldWorkItem) => {
  const leftTime = left.windowStart ? Date.parse(left.windowStart) : Number.POSITIVE_INFINITY;
  const rightTime = right.windowStart ? Date.parse(right.windowStart) : Number.POSITIVE_INFINITY;
  const safeLeft = Number.isNaN(leftTime) ? Number.POSITIVE_INFINITY : leftTime;
  const safeRight = Number.isNaN(rightTime) ? Number.POSITIVE_INFINITY : rightTime;
  if (safeLeft !== safeRight) return safeLeft - safeRight;
  return left.publicId - right.publicId;
};

export const filterWorkItems = (
  items: FieldWorkItem[],
  input: {
    queue?: WorkQueue;
    temporal?: WorkTemporal;
    scope?: WorkScope;
    now?: Date;
  },
) => {
  const queue = input.queue || "all";
  const scope = input.scope || "pending";
  const now = input.now || new Date();
  let next = items;
  if (queue === "tickets") next = next.filter((item) => item.source === "ticket");
  if (queue === "installations") {
    next = next.filter((item) => item.source === "installation");
  }
  if (scope === "done") {
    const since = now.getTime() - 7 * DAY_MS;
    next = next.filter(
      (item) =>
        item.status === "done" &&
        item.closedAt != null &&
        Date.parse(item.closedAt) >= since,
    );
  } else {
    next = next.filter((item) => item.status === "open" || item.status === "scheduled");
  }
  if (input.temporal) {
    const range = caracasDayRange(input.temporal, now);
    next = next.filter((item) => {
      const stamp = scope === "done" ? item.closedAt : item.windowStart;
      if (!stamp) return false;
      const time = Date.parse(stamp);
      return time >= range.start && time < range.end;
    });
  }
  return [...next].sort(compareWorkItems);
};

export const formatWorkItemLine = (item: FieldWorkItem) => {
  const name = item.clientName?.trim() || "Cliente";
  const location = item.addressText?.trim() || "Sin dirección";
  const title =
    item.source === "installation"
      ? item.title?.trim() || "Instalación nueva"
      : item.title?.trim() || item.kindLabel;
  return `#${item.publicId} ${name} — ${title} — ${location}`;
};

export const formatInstallationEmptyList = (
  technicianName: string,
  temporal: WorkTemporal,
) => {
  const name = technicianName.trim() || "Técnico";
  if (temporal === "today") {
    return `${name}, no tienes instalaciones agendadas para hoy`;
  }
  if (temporal === "tomorrow") {
    return `${name}, no tienes instalaciones agendadas para mañana`;
  }
  return `${name}, no tienes instalaciones pendientes`;
};

export const formatWorkList = (
  items: FieldWorkItem[],
  input: {
    queue: WorkQueue;
    temporal: WorkTemporal;
    technicianName: string;
    ticketFallback: string;
  },
) => {
  if (!items.length) {
    if (input.queue === "installations") {
      return formatInstallationEmptyList(input.technicianName, input.temporal);
    }
    if (input.temporal === "today") return "No tienes visitas agendadas para hoy.";
    if (input.temporal === "tomorrow") return "No tienes visitas agendadas para mañana.";
    return input.ticketFallback;
  }
  const header = input.queue === "installations" ? "Instalaciones:" : "Pendientes:";
  return `${header}\n${items.map(formatWorkItemLine).join("\n")}`;
};
