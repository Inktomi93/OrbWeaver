// @subject packages/client/src/state/authed-composition.ts
// The provider door delivers each registry through a context; the config-group registry reaches its one reader by factory.
import type { AuthedComposition } from "@orb/client/state";
import { expectTypeOf, test } from "vitest";

test("the authenticated graph carries only registries a provider delivers", () => {
  expectTypeOf<AuthedComposition>().toHaveProperty("configSections");
  expectTypeOf<AuthedComposition>().not.toHaveProperty("configGroups");
});
