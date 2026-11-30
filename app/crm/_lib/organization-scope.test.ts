import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OrganizationScopeError, readIdsForScope } from "./organization-scope.ts";

describe("readIdsForScope", () => {
  it("keeps a franchise inside its own organization", () => {
    assert.deepEqual(
      readIdsForScope({
        sessionOrganizationId: "franchise",
        isFranchise: true,
        childIds: [],
      }).ids,
      ["franchise"],
    );
  });

  it("rejects a franchise asking for another organization", () => {
    assert.throws(
      () =>
        readIdsForScope({
          sessionOrganizationId: "franchise",
          isFranchise: true,
          childIds: [],
          franchiseId: "other",
        }),
      OrganizationScopeError,
    );
  });

  it("lets the parent read the group or one franchise", () => {
    assert.deepEqual(
      readIdsForScope({
        sessionOrganizationId: "parent",
        isFranchise: false,
        childIds: ["a", "b"],
      }).ids,
      ["parent", "a", "b"],
    );
    assert.deepEqual(
      readIdsForScope({
        sessionOrganizationId: "parent",
        isFranchise: false,
        childIds: ["a", "b"],
        franchiseId: "b",
      }).ids,
      ["b"],
    );
  });

  it("rejects a franchise outside the group", () => {
    assert.throws(
      () =>
        readIdsForScope({
          sessionOrganizationId: "parent",
          isFranchise: false,
          childIds: ["a"],
          franchiseId: "foreign",
        }),
      OrganizationScopeError,
    );
  });
});
