// `pnpm unwired judge` as pure verbs over a ledger: it picks rows by key, key prefix or reason, writes a verdict the
// ledger's own schema accepts, refuses an unknown key by name and a many-row change without `--all`, and applies a batch
// all-or-nothing, naming the first bad line.
import { expect, test } from "@orb/testkit/tooling";
import { judgeBatch, judgeRows, parseBatch } from "../../../tooling/src/unwired/ledger/judge.ts";
import type { Ledger, RowEntry } from "../../../tooling/src/unwired/ledger/ledger.ts";
import { coverKey, EVERY_SCAN } from "../../../tooling/src/unwired/ledger/ledger.ts";

const FILE = "packages/a/src/note.ts";
const base = (key: string, kind = "member-untouched") =>
  ({ scan: "members", key, kind, reasoning: "recovered from a review", firstSeen: null, lastSeen: null, gone: null }) as const satisfies Partial<RowEntry>;
const TEXT = `${FILE}:Note.text`;
const SPARE = `${FILE}:Note.spare`;
const OTHER = "packages/b/src/other.ts:Other.id";
const LEDGER: Ledger = [
  { scan: EVERY_SCAN, key: coverKey(FILE, "Kept", null), verdict: "deliberate", cite: "D266: planted", reasoning: "" },
  { ...base(TEXT), verdict: "unreviewed" },
  { ...base(SPARE), verdict: "item", item: 4101 },
  { ...base(OTHER, "member-read-only"), verdict: "unreviewed" },
];
const WHY = "the owner's call";

test("a key's row takes the verdict, keeps its earlier reasoning, and prints one line for the change", () => {
  const judged = judgeRows(LEDGER, { by: "keys", keys: [TEXT], scan: null }, { verdict: "delete", item: null, cite: null, why: WHY }, false);
  expect(judged.changed).toEqual([`judged\tmembers\t${TEXT}\tunreviewed -> delete`]);
  expect(judged.entries.find(({ key }) => key === TEXT)).toMatchObject({
    verdict: "delete",
    item: null,
    reasoning: `${WHY} | was unreviewed: recovered from a review`,
  });
  // every other entry is the same object it was, so its line is written byte for byte
  expect(judged.entries.filter(({ key }) => key !== TEXT)).toEqual(LEDGER.filter(({ key }) => key !== TEXT));
});

test("an unknown key is refused by name, and a selection of many rows needs --all", () => {
  const ruling = { verdict: "wire", item: null, cite: null, why: WHY } as const;
  expect(() => judgeRows(LEDGER, { by: "keys", keys: [TEXT, `${FILE}:Gone.row`], scan: null }, ruling, false)).toThrow(
    `${FILE}:Gone.row: no ledger row has this key or key prefix`,
  );
  expect(() => judgeRows(LEDGER, { by: "keys", keys: [`${FILE}:Note.`], scan: null }, ruling, false)).toThrow("2 rows match; pass --all to judge them all");
  const all = judgeRows(LEDGER, { by: "keys", keys: [`${FILE}:Note.`], scan: null }, ruling, true);
  expect(all.changed).toEqual([`judged\tmembers\t${SPARE}\titem 4101 -> wire`, `judged\tmembers\t${TEXT}\tunreviewed -> wire`]);
  // a reason picks the rows the scanner gave that reason
  const reason = judgeRows(LEDGER, { by: "reason", scan: "members", reason: "member-read-only" }, ruling, false);
  expect(reason.changed).toEqual([`judged\tmembers\t${OTHER}\tunreviewed -> wire`]);
});

test("a verdict the ledger's schema refuses is refused: an item verdict needs its item, a keep needs its cite", () => {
  const select = { by: "keys", keys: [TEXT], scan: null } as const;
  expect(() => judgeRows(LEDGER, select, { verdict: "item", item: null, cite: null, why: WHY }, false)).toThrow(/item/u);
  expect(() => judgeRows(LEDGER, select, { verdict: "deliberate", item: null, cite: null, why: WHY }, false)).toThrow(/cite/u);
  expect(judgeRows(LEDGER, select, { verdict: "deliberate", item: null, cite: "D360: planted", why: WHY }, false).changed).toEqual([
    `judged\tmembers\t${TEXT}\tunreviewed -> deliberate`,
  ]);
});

test("a batch applies every line or none, and a refusal names the first bad line", () => {
  const batch = parseBatch(
    [`${TEXT}\titem\t4102\tits fix is filed`, JSON.stringify({ key: OTHER, verdict: "deliberate", cite: "D360: planted", why: WHY })].join("\n"),
  );
  const judged = judgeBatch(LEDGER, batch);
  expect(judged.changed).toEqual([`judged\tmembers\t${TEXT}\tunreviewed -> item 4102`, `judged\tmembers\t${OTHER}\tunreviewed -> deliberate`]);
  expect(() => judgeBatch(LEDGER, parseBatch([`${TEXT}\twire\t\tfine`, `${FILE}:Gone.row\twire\t\tgone`].join("\n")))).toThrow(
    `line 2: ${FILE}:Gone.row: no ledger row has this key`,
  );
  expect(() => parseBatch(`${TEXT}\titem\tnot-a-number\tits fix`)).toThrow(/^line 1: /u);
});
