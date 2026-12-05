import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isUniqueClientMessageViolation,
  normalizeClientMessageId,
} from "./message-idempotency.ts";

describe("message-idempotency", () => {
  it("acepta ids estables del cliente", () => {
    assert.equal(
      normalizeClientMessageId("msg_20260305_abc12345"),
      "msg_20260305_abc12345",
    );
    assert.equal(
      normalizeClientMessageId("  client:uuid-1234-5678  "),
      "client:uuid-1234-5678",
    );
  });

  it("rechaza ids inválidos", () => {
    assert.equal(normalizeClientMessageId("short"), null);
    assert.equal(normalizeClientMessageId("bad id with spaces!!"), null);
    assert.equal(normalizeClientMessageId(null), null);
    assert.equal(normalizeClientMessageId("x".repeat(81)), null);
  });

  it("detecta unique violation de client_message_id", () => {
    assert.equal(
      isUniqueClientMessageViolation({
        code: "23505",
        message: 'duplicate key value violates unique constraint "messages_org_client_message_id_uidx"',
      }),
      true,
    );
    assert.equal(
      isUniqueClientMessageViolation({
        code: "23505",
        message: "duplicate key on clients_phone",
      }),
      false,
    );
  });
});
