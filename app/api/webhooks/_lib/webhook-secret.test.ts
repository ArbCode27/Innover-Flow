import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { webhookSecretStatus } from "./webhook-secret.ts";

describe("webhookSecretStatus", () => {
  it("rechaza el aviso si el secreto no está configurado", () => {
    assert.equal(webhookSecretStatus("", "algo"), "missing_config");
    assert.equal(webhookSecretStatus("   ", "algo"), "missing_config");
  });

  it("rechaza un aviso sin secreto o con otro valor", () => {
    assert.equal(webhookSecretStatus("secreto-largo", ""), "invalid");
    assert.equal(webhookSecretStatus("secreto-largo", "otro"), "invalid");
  });

  it("acepta el mismo secreto", () => {
    assert.equal(webhookSecretStatus("secreto-largo", "secreto-largo"), "ok");
    assert.equal(webhookSecretStatus("  secreto-largo  ", "secreto-largo"), "ok");
  });
});
