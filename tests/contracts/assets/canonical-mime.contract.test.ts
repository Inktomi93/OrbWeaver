// @subject packages/contracts/src/assets/index.ts
// A reported media type reads its alias only from the alias table's own rows: an upload that names an inherited object
// member as its type keeps that type, never the prototype's member in its place.
import { canonicalMimeOf } from "@orb/contracts/assets";
import { expect, test } from "@orb/testkit/node";

test("an aliased type reads its one stored spelling", () => {
  expect(canonicalMimeOf("audio/x-mp3")).toBe(canonicalMimeOf("audio/mp3"));
  expect(canonicalMimeOf("audio/x-mp3")).not.toBe("audio/x-mp3");
});

// Each name lowercases to an inherited member of a plain object: `__proto__` reads the prototype itself.
test.for(["constructor", "__proto__", "CONSTRUCTOR"])("a type named %s stays as reported", (type) => {
  expect(canonicalMimeOf(type)).toBe(type);
});
