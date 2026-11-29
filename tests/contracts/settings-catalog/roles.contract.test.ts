// The catalog's gate reader fails closed: a section id the group does not hold never reads as ungated. Layer: contract,
// because the subject is the catalog's role data and its one reader. Red: an unknown id answering `null`, or a group
// gate losing to a section lookup.
// @subject packages/contracts/src/settings-catalog/tree.ts
// @subject packages/contracts/src/settings-catalog/roles.ts
import { CONFIG_CATALOG, catalogRequiredAction } from "@orb/contracts/settings-catalog";
import { expect, test } from "@orb/testkit/node";

test("a gated section, an ungated one and a gated group answer their own rows", () => {
  expect(catalogRequiredAction("about", "updates")).toBe("admin");
  expect(catalogRequiredAction("about", "version")).toBeNull();
  expect(catalogRequiredAction("admin", Object.keys(CONFIG_CATALOG.admin)[0] ?? "")).toBe("admin");
});

test("an unknown section under a gated group resolves to the group's gate, never to no gate", () => {
  expect(catalogRequiredAction("admin", "no-such-section")).toBe("admin");
});

test("an unknown section under a group with no group gate is refused rather than read as ungated", () => {
  expect(() => catalogRequiredAction("about", "updatez")).toThrow("the settings catalog has no section about/updatez");
  expect(() => catalogRequiredAction("chat-behavior", "no-such-section")).toThrow("the settings catalog has no section chat-behavior/no-such-section");
});
