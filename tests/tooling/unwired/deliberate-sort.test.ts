// A deliberate entry excuses its home's rows and the rows of every object nested under the home or under its member,
// since the graph reports a nested member under a dotted home; a home that only shares the name's prefix stays unwired.
import { expect, test } from "@orb/testkit/tooling";
import type { DeliberateEntry } from "../../../tooling/src/unwired/deliberate.ts";
import { sortDeliberate } from "../../../tooling/src/unwired/deliberate.ts";

const FILE = "packages/a/src/payload.ts";
const REASON = "D266: a planted reason";
const ENTRIES: readonly DeliberateEntry[] = [
  { file: FILE, home: "payloadSchema", member: null, reason: REASON },
  { file: FILE, home: "Handle", member: "perf", reason: REASON },
];

const row = (home: string, member: string): { readonly key: string; readonly file: string; readonly home: string; readonly member: string } => ({
  key: `${FILE}:${home}.${member}`,
  file: FILE,
  home,
  member,
});

test("a whole-home entry excuses its nested homes and a member entry excuses the member's own members", () => {
  const excused = [
    row("payloadSchema", "kind"),
    row("payloadSchema.message", "text"),
    row("payloadSchema.message.author", "id"),
    row("Handle", "perf"),
    row("Handle.perf", "ms"),
  ];
  const unwired = [
    row("payloadSchemaExtra", "kind"),
    row("Handle", "bus"),
    row("Handle.bus", "live"),
    row("Handle.perfLog", "ms"),
    row("Other.payloadSchema", "kind"),
  ];
  const sorted = sortDeliberate([...excused, ...unwired], ENTRIES);
  expect(sorted.deliberate.map(({ key }) => key)).toEqual(excused.map(({ key }) => key));
  expect(sorted.unwired.map(({ key }) => key)).toEqual(unwired.map(({ key }) => key));
});
