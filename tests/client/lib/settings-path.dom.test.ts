// @subject packages/client/src/lib/settings-path.ts
// Entry: `settingsPatchAt` through the lib door, then the patch it builds through the JSON a section write sends. Layer: DOM unit,
// because the subject is a pure patch builder whose one trap is what survives `JSON.stringify`. Red: an `undefined` value left as
// `undefined` (the body drops the key and the Reset writes `{}`, which a merge patch applies as nothing).
import { settingsPatchAt } from "@orb/client/lib";
import { expect, test } from "@orb/testkit/node";

test("a dotted path nests the value inside its section", () => {
  expect(settingsPatchAt("a.b", "mute")).toEqual({ a: { b: "mute" } });
  expect(settingsPatchAt("a", ["x"])).toEqual({ a: ["x"] });
});

test("a value of undefined goes out as null, which survives the wire as the clear a merge patch needs", () => {
  const patch = settingsPatchAt("delivery.kicked", undefined);
  expect(patch).toEqual({ delivery: { kicked: null } });
  expect(JSON.parse(JSON.stringify(patch))).toEqual({ delivery: { kicked: null } });
});
