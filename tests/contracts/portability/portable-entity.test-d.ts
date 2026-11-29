// @subject packages/contracts/src/portability/index.ts
// The delivery core routes an upload by `dir` alone, so a descriptor carries no file extension.
import type { PortableEntity } from "@orb/contracts/portability";
import { expectTypeOf, test } from "vitest";

test("a portable descriptor names its routing directory and its two file verbs, nothing a core never reads", () => {
  expectTypeOf<keyof PortableEntity>().toEqualTypeOf<"kind" | "dir" | "exportAll" | "importFile">();
});
