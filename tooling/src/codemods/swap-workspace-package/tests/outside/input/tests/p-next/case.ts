// @subject packages/p-next/src/present.ts
import { present } from "@orb/p-next";
import { present as reached } from "#p-next/present.ts";
import { helper } from "./helper.fixtures.ts";

const pNextRoot = "packages/p-next/src/present.ts";
const P_NEXT_KEY = `tests/p-next/${pNextRoot}`;

export function composePNext(): readonly unknown[] {
  return [present, reached, helper, P_NEXT_KEY];
}
