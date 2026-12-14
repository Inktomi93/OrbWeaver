// A package's doors are read from its manifest's `exports` map as TypeScript and Node resolve it: the first active
// condition in the object's own order wins and one naming no path falls through. The door naming a file itself opens on
// it before any index above it, and an `index.tsx` opens on its directory like an `index.ts`.
// @subject tooling/src/floor/shared-facts/package-doors.ts
import { expect, test } from "@orb/testkit/tooling";
import { doorsOpeningOn, packageDoors } from "../../tooling/src/floor/shared-facts/package-doors.ts";

const PKG = "a";
const SRC = `packages/${PKG}/src`;

test("a conditional door takes its first active condition in key order, and one naming no path falls through", () => {
  const doors = packageDoors(PKG, {
    ".": { import: "./src/index.ts", types: "./src/index.d.ts" },
    "./typed": { types: "./src/typed.ts", import: "./src/typed.js" },
    "./fallen": { require: "./src/fallen.cjs", types: { node: "./src/node.ts" }, default: "./src/fallen.ts" },
  });
  expect(doors.map(({ specifier, file }) => [specifier, file])).toEqual([
    ["@orb/a", `${SRC}/index.ts`],
    ["@orb/a/typed", `${SRC}/typed.ts`],
    ["@orb/a/fallen", `${SRC}/fallen.ts`],
  ]);
});

test("the door naming a file opens on it before the index above it, whatever the map's order", () => {
  const exports = { ".": "./src/index.ts", "./thing": "./src/thing/index.ts", "./thing/leaf": "./src/thing/leaf.ts" };
  expect(doorsOpeningOn(PKG, exports, `${SRC}/thing/leaf.ts`).map(({ key }) => key)).toEqual(["./thing/leaf", "./thing", "."]);
  // Control: a file no door names opens on the deepest index first.
  expect(doorsOpeningOn(PKG, exports, `${SRC}/thing/other.ts`).map(({ key }) => key)).toEqual(["./thing", "."]);
});

test("an index.tsx door opens on the files of its directory", () => {
  const exports = { "./ui": "./src/ui/index.tsx", "./data": "./src/data.ts" };
  expect(doorsOpeningOn(PKG, exports, `${SRC}/ui/button.tsx`).map(({ key }) => key)).toEqual(["./ui"]);
  // Control: a file door opens on no sibling.
  expect(doorsOpeningOn(PKG, exports, `${SRC}/data-view.ts`)).toEqual([]);
});
