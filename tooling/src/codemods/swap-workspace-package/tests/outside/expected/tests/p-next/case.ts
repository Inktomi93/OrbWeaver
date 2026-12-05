// @subject packages/p/src/present.ts
import { present } from "@orb/p";
import { present as reached } from "#p/present.ts";
import { helper } from "./helper.fixtures.ts";

const pRoot = "packages/p/src/present.ts";
const P_KEY = `tests/p/${pRoot}`;

export function composeP(): readonly unknown[] {
  return [present, reached, helper, P_KEY];
}
