// A section's `ConfigSubcategory` is the catalog row plus client halves, and the helper's type refuses an id the catalog does
// not hold. Layer: type, because the subject is `configSubcategory`'s signature. Red: a section id outside the group, a section
// of another group and a leaf id outside the section each compiling.
// @subject packages/client/src/state/config-catalog.ts
import type { ConfigSubcategory } from "@orb/client/state";
import { configSubcategory } from "@orb/client/state";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { expectTypeOf, test } from "vitest";

test("a section and its leaves are named by the catalog's own ids", () => {
  const streaming = configSubcategory(CONFIG_CATALOG["chat-behavior"], "streaming", {
    leaves: { "stream-follow": { options: [{ value: "follow", label: "Follow" }] } },
  });
  // @ts-expect-error a section the group does not hold
  const unknownSection = configSubcategory(CONFIG_CATALOG["chat-behavior"], "no-such-section");
  // @ts-expect-error a leaf the section does not hold
  const unknownLeaf = configSubcategory(CONFIG_CATALOG["chat-behavior"], "streaming", { leaves: { "no-such-leaf": { options: [] } } });
  // @ts-expect-error a section owned by another group
  const otherGroup = configSubcategory(CONFIG_CATALOG.appearance, "streaming");

  expectTypeOf([streaming, unknownSection, unknownLeaf, otherGroup]).toEqualTypeOf<ConfigSubcategory[]>();
});
