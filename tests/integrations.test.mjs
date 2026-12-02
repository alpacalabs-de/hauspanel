// Integrations worth adding (#78): which are missing, put aside, where to get them, texts for each.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIB } from "./fake.mjs";

const { KNOWN_INTEGRATIONS, INTG_AREAS, missingIntegrations, integrationLink } = await import(LIB + "integrations.js");
const { BUILTIN } = await import(LIB + "i18n.js");

test("what is missing: not set up and not put aside, set up read from the components", () => {
  const all = missingIntegrations([], []);
  assert.equal(all.length, KNOWN_INTEGRATIONS.length);
  const some = missingIntegrations(["frigate", "music_assistant", "light"], ["kia_uvo"]);
  assert.ok(!some.some((x) => ["frigate", "music_assistant", "kia_uvo"].includes(x.domain)));
  assert.ok(some.some((x) => x.domain === "tankerkoenig"));
  assert.deepEqual(missingIntegrations(KNOWN_INTEGRATIONS.map(([d]) => d)), []);
});

test("links: HACS to its repository, Home Assistant's own only for admins", () => {
  assert.equal(integrationLink({ domain: "frigate", repo: "blakeblackshear/frigate-hass-integration" }, false), "https://github.com/blakeblackshear/frigate-hass-integration");
  assert.equal(integrationLink({ domain: "tankerkoenig", repo: null }, true), "/config/integrations/dashboard/add?domain=tankerkoenig");
  assert.equal(integrationLink({ domain: "tankerkoenig", repo: null }, false), null);
});

test("every entry has an area and a text in English and German", () => {
  for (const [d, name, area] of KNOWN_INTEGRATIONS) {
    assert.ok(name && INTG_AREAS.includes(area), d);
    assert.ok(BUILTIN.en[`intg_${d}`] && BUILTIN.de[`intg_${d}`], d);
  }
});
