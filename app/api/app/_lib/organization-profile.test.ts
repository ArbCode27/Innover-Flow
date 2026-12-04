import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toAppOrganizationProfile } from "./organization-profile.ts";

describe("organization profile", () => {
  it("expone el logo y los datos del perfil, con valores vacíos en null", () => {
    assert.deepEqual(
      toAppOrganizationProfile({
        id: "org-1",
        name: "  Demo  ",
        slug: "demo",
        legal_name: "Inversiones y Conexiones C.A.",
        tax_id: " J-12345678-9 ",
        email: "",
        phone: "+58 410 000 0000",
        address: "   ",
        logo_url: "https://cdn.example/logo.png",
        timezone: "America/Caracas",
        currency: "usd",
      }),
      {
        id: "org-1",
        name: "Demo",
        slug: "demo",
        legal_name: "Inversiones y Conexiones C.A.",
        tax_id: "J-12345678-9",
        email: null,
        phone: "+58 410 000 0000",
        address: null,
        logo_url: "https://cdn.example/logo.png",
        timezone: "America/Caracas",
        currency: "USD",
        parent: null,
      },
    );
  });

  it("adjunta la organización principal cuando la sesión es una franquicia", () => {
    const profile = toAppOrganizationProfile(
      {
        id: "franchise-1",
        name: "Star Conectados",
        slug: "star",
        parent_organization_id: "parent-1",
      },
      {
        id: "parent-1",
        name: "  Conexiones Innover  ",
        logo_url: " https://cdn.example/parent.png ",
      },
    );

    assert.deepEqual(profile.parent, {
      id: "parent-1",
      name: "Conexiones Innover",
      logo_url: "https://cdn.example/parent.png",
    });
  });

  it("usa zona horaria y moneda por defecto cuando no están cargadas", () => {
    const profile = toAppOrganizationProfile({
      id: "org-2",
      name: "Demo",
      slug: "demo",
    });

    assert.equal(profile.timezone, "America/Caracas");
    assert.equal(profile.currency, "USD");
    assert.equal(profile.logo_url, null);
  });
});
