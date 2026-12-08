import test from "node:test";
import assert from "node:assert/strict";
import {
  FIELD_TICKET_STAGE_LABELS,
  formatTicketWindowLabel,
  resolveFieldTicketStage,
  resolveFieldTicketStageIndex,
} from "./stage.ts";

test("resolveFieldTicketStage: reported → assigned → scheduled → done", () => {
  assert.equal(
    resolveFieldTicketStage({
      status: "open",
      employeeId: null,
      windowStart: null,
      windowEnd: null,
      closedAt: null,
    }),
    "reported",
  );
  assert.equal(
    resolveFieldTicketStage({
      status: "open",
      employeeId: "emp-1",
      windowStart: null,
      windowEnd: null,
      closedAt: null,
    }),
    "assigned",
  );
  assert.equal(
    resolveFieldTicketStage({
      status: "scheduled",
      employeeId: "emp-1",
      windowStart: "2026-12-05T16:25:00.000Z",
      windowEnd: "2026-12-05T17:25:00.000Z",
      closedAt: null,
    }),
    "scheduled",
  );
  assert.equal(
    resolveFieldTicketStage({
      status: "done",
      employeeId: "emp-1",
      windowStart: null,
      windowEnd: null,
      closedAt: "2026-12-06T12:00:00.000Z",
    }),
    "done",
  );
});

test("stage index and labels stay stable for home stepper", () => {
  assert.equal(resolveFieldTicketStageIndex("scheduled"), 2);
  assert.equal(FIELD_TICKET_STAGE_LABELS.scheduled, "Agendado");
  assert.equal(FIELD_TICKET_STAGE_LABELS.assigned, "Asignado");
});

test("formatTicketWindowLabel: returns null without start", () => {
  assert.equal(formatTicketWindowLabel(null, null), null);
  assert.ok(
    formatTicketWindowLabel(
      "2026-12-05T16:25:00.000Z",
      "2026-12-05T17:25:00.000Z",
    ),
  );
});
