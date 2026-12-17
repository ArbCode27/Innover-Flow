import test from "node:test";
import assert from "node:assert/strict";
import { deriveInstallationStatus } from "./status.ts";
import {
  caracasDayRange,
  filterWorkItems,
  formatInstallationEmptyList,
  formatWorkItemLine,
  formatWorkList,
} from "./queue.ts";
import { parseTechnicianQueueIntent } from "../field-tickets/technician-intent.ts";
import type { FieldWorkItem } from "./types.ts";

const item = (overrides: Partial<FieldWorkItem>): FieldWorkItem => ({
  source: "ticket",
  sourceId: "t1",
  publicId: 2046,
  clientName: "María Pérez",
  title: "Sin internet",
  cause: null,
  kindLabel: "Visita técnica por falla",
  addressText: "Calle 12",
  mapsUrl: null,
  latitude: null,
  longitude: null,
  windowStart: "2026-12-17T14:00:00.000Z",
  windowEnd: "2026-12-17T16:00:00.000Z",
  closedAt: null,
  status: "scheduled",
  priority: "medium",
  description: null,
  phone: null,
  employeeId: "tech-1",
  facadeMediaUrls: [],
  ...overrides,
});

test("status: technician and full window schedules a new order", () => {
  assert.equal(
    deriveInstallationStatus({
      employeeId: "tech",
      windowStart: "2026-12-17T14:00:00.000Z",
      windowEnd: "2026-12-17T16:00:00.000Z",
    }),
    "scheduled",
  );
});

test("status: missing technician or window stays open", () => {
  assert.equal(
    deriveInstallationStatus({
      employeeId: "tech",
      windowStart: "2026-12-17T14:00:00.000Z",
      windowEnd: null,
    }),
    "open",
  );
  assert.equal(
    deriveInstallationStatus({
      employeeId: null,
      windowStart: "2026-12-17T14:00:00.000Z",
      windowEnd: "2026-12-17T16:00:00.000Z",
    }),
    "open",
  );
});

test("status: editing a closed order does not reopen it", () => {
  assert.equal(
    deriveInstallationStatus({
      currentStatus: "done",
      employeeId: "tech",
      windowStart: "2026-12-17T14:00:00.000Z",
      windowEnd: "2026-12-17T16:00:00.000Z",
    }),
    "done",
  );
  assert.equal(
    deriveInstallationStatus({
      currentStatus: "done",
      explicitStatus: "cancelled",
    }),
    "cancelled",
  );
});

test("queue intent: instalaciones de hoy does not include tickets", () => {
  assert.deepEqual(parseTechnicianQueueIntent("instalaciones de hoy"), {
    queue: "installations",
    temporal: "today",
  });
  assert.deepEqual(parseTechnicianQueueIntent("mis tickets"), {
    queue: "tickets",
    temporal: null,
  });
  assert.deepEqual(parseTechnicianQueueIntent("pendientes"), {
    queue: "all",
    temporal: null,
  });
});

test("queue: today uses the Caracas day and skips orders without a window", () => {
  const now = new Date("2026-12-17T15:00:00.000Z");
  const range = caracasDayRange("today", now);
  assert.equal(new Date(range.start).toISOString(), "2026-12-17T04:00:00.000Z");
  const today = item({ source: "installation", sourceId: "i1", publicId: 5001, title: "Instalación nueva" });
  const tomorrow = item({
    source: "installation",
    sourceId: "i2",
    publicId: 5002,
    windowStart: "2026-12-18T15:00:00.000Z",
  });
  const unscheduled = item({
    source: "installation",
    sourceId: "i3",
    publicId: 5003,
    windowStart: null,
    status: "open",
  });
  const filtered = filterWorkItems([tomorrow, unscheduled, today], {
    queue: "installations",
    temporal: "today",
    now,
  });
  assert.deepEqual(filtered.map((entry) => entry.publicId), [5001]);
});

test("queue: installations sort by window and keep ticket lines unchanged", () => {
  const ticket = item({ windowStart: null, publicId: 2100 });
  const installation = item({
    source: "installation",
    sourceId: "i1",
    publicId: 5000,
    title: "Instalación nueva",
    kindLabel: "Instalación nueva",
    clientName: "Ana",
    addressText: "Av. 4",
    windowStart: "2026-12-17T13:00:00.000Z",
  });
  const lines = filterWorkItems([ticket, installation], { queue: "all" }).map(formatWorkItemLine);
  assert.deepEqual(lines, [
    "#5000 Ana — Instalación nueva — Av. 4",
    "#2100 María Pérez — Sin internet — Calle 12",
  ]);
  assert.equal(
    formatWorkList([], {
      queue: "installations",
      temporal: "today",
      technicianName: "Luis",
      ticketFallback: "No tienes visitas pendientes.",
    }),
    formatInstallationEmptyList("Luis", "today"),
  );
  assert.equal(
    formatWorkList([], {
      queue: "tickets",
      temporal: null,
      technicianName: "Luis",
      ticketFallback: "No tienes visitas pendientes.",
    }),
    "No tienes visitas pendientes.",
  );
});
