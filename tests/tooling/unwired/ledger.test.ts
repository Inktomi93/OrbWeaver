// The review ledger's pure verbs: a split puts a row under its own entry first and a cover second, a whole-tree run
// records sightings without touching a verdict and carries a moved row's verdict to its new key, and the review counts
// each family by verdict with its unreviewed rows grouped by the scanner's reason.
import { expect, test } from "@orb/testkit/tooling";
import type { Ledger, LedgerEntry, RowEntry, RunRecord, Seen } from "../../../tooling/src/unwired/ledger/ledger.ts";
import { coverKey, EVERY_SCAN, isRowEntry, judgedCount, lostJudgements, recordRun, review, splitRows } from "../../../tooling/src/unwired/ledger/ledger.ts";

const FILE = "packages/a/src/payload.ts";
const REASON = "D266: a planted reason";
const COVERS: Ledger = [
  { scan: EVERY_SCAN, key: coverKey(FILE, "payloadSchema", null), verdict: "deliberate", cite: REASON, reasoning: "" },
  { scan: EVERY_SCAN, key: coverKey(FILE, "Handle", "perf"), verdict: "deliberate", cite: REASON, reasoning: "" },
];
const FIRST: Seen = { date: "2026-01-01", commit: "a".repeat(40) };
const LATER: Seen = { date: "2026-01-02", commit: "b".repeat(40) };

interface Row {
  readonly key: string;
  readonly file: string;
  readonly home: string;
  readonly member: string;
}

const row = (home: string, member: string, file = FILE): Row => ({ key: `${file}:${home}.${member}`, file, home, member });
const split = (rows: readonly Row[], ledger: Ledger): ReturnType<typeof splitRows<Row>> =>
  splitRows(rows, { ledger, scan: "members", root: "/no-tree", sides: (side) => [side] });
// The fields every member entry shares; a case spreads it and adds its verdict.
const base = (key: string, seen: Seen = FIRST) =>
  ({ scan: "members", key, kind: "member-untouched", reasoning: "", firstSeen: seen, lastSeen: seen, gone: null }) as const satisfies Partial<RowEntry>;
const run = (rows: readonly string[], complete = true, seen: Seen = LATER): RunRecord => ({
  scan: "members",
  complete,
  rows: rows.map((key) => ({ key, kind: "member-untouched" })),
  seen,
});
const keyed = (entries: Ledger): ReadonlyMap<string, LedgerEntry> => new Map(entries.map((held) => [held.key, held]));

test("a whole-home cover excuses its nested homes and a member cover excuses the member's own members", () => {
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
  const sorted = split([...excused, ...unwired], COVERS);
  expect(sorted.deliberate.map(({ key, rule }) => [key, rule])).toEqual(excused.map(({ key }) => [key, true]));
  expect(sorted.unwired.map(({ key }) => key)).toEqual(unwired.map(({ key }) => key));
});

test("a row's own reviewed entry decides before any cover, and an unreviewed one leaves the row to the covers", () => {
  const owned = row("payloadSchema", "kind");
  const cited = row("payloadSchema", "id");
  const open = row("payloadSchema", "text");
  const sorted = split(
    [owned, cited, open],
    [
      ...COVERS,
      { ...base(owned.key), verdict: "delete", item: null, reasoning: "nothing sends it" },
      { ...base(cited.key), verdict: "deliberate", cite: "D360: its own cite" },
      { ...base(open.key), verdict: "unreviewed" },
    ],
  );
  expect(sorted.judged.map(({ key, ruling, reasoning }) => [key, ruling, reasoning])).toEqual([[owned.key, "delete", "nothing sends it"]]);
  expect(sorted.deliberate.map(({ key, reason, rule }) => [key, reason, rule])).toEqual([
    [cited.key, "D360: its own cite", false],
    [open.key, REASON, true],
  ]);
  expect(sorted.unwired).toEqual([]);
});

test("a run marks every reported row seen without touching its verdict, adds a new row unreviewed and marks a missing row gone", () => {
  const kept = row("Kept", "here").key;
  const lost = row("Lost", "here").key;
  const fresh = row("Fresh", "here").key;
  const ledger: Ledger = [
    { ...base(kept), verdict: "item", item: 4101, reasoning: "the owner's call" },
    { ...base(lost), verdict: "wire", item: null, reasoning: "show it" },
  ];
  const recorded = recordRun(ledger, run([kept, fresh]));
  const after = keyed(recorded.entries);
  expect(after.get(kept)).toEqual({ ...ledger[0], lastSeen: LATER });
  expect(after.get(lost)).toEqual({ ...ledger[1], gone: { ...LATER, movedTo: null, runs: 1 } });
  expect(after.get(fresh)).toEqual({ ...base(fresh, LATER), verdict: "unreviewed" });
  expect([recorded.added, recorded.gone, recorded.back, recorded.moved]).toEqual([[fresh], [lost], [], []]);
  // the row reports again: it comes back with its verdict, and the gone mark clears
  const again = recordRun(recorded.entries, run([kept, fresh, lost], true, { date: "2026-01-03", commit: "c".repeat(40) }));
  expect(again.back).toEqual([lost]);
  expect(keyed(again.entries).get(lost)).toMatchObject({ verdict: "wire", reasoning: "show it", gone: null });
});

// A row gone for two complete runs in a row falls off the ledger, so it never rots; git history keeps its entry. A run
// that sees it again resets the count, and a partial run counts nothing.
test("an entry gone for two complete runs falls off, a sighting between resets the count, and a partial run counts nothing", () => {
  const lost = row("Lost", "here").key;
  const third: Seen = { date: "2026-01-03", commit: "c".repeat(40) };
  const once = recordRun([{ ...base(lost), verdict: "wire", item: null }], run([]));
  expect([once.gone, once.dropped]).toEqual([[lost], []]);
  const partial = recordRun(once.entries, run([], false, third));
  expect(keyed(partial.entries).get(lost)).toMatchObject({ gone: { runs: 1 } });
  const twice = recordRun(partial.entries, run([], true, third));
  expect([twice.dropped, twice.entries]).toEqual([[lost], []]);
  // the control: a sighting between the two misses starts the count again
  const seen = recordRun(once.entries, run([lost], true, third));
  const missed = recordRun(seen.entries, run([], true, { date: "2026-01-04", commit: "d".repeat(40) }));
  expect(missed.dropped).toEqual([]);
  expect(keyed(missed.entries).get(lost)).toMatchObject({ gone: { runs: 1 } });
});

test("a run of a verb that reports part of its family marks nothing gone", () => {
  const lost = row("Lost", "here").key;
  const recorded = recordRun([{ ...base(lost), verdict: "unreviewed" }], run([], false));
  expect(recorded.gone).toEqual([]);
  expect(keyed(recorded.entries).get(lost)).toMatchObject({ gone: null });
});

test("a row whose file moved takes its verdict to the new key, and the old entry names it; two candidates move nothing", () => {
  const old = row("Kept", "here", "packages/a/src/old.ts").key;
  const moved = row("Kept", "here", "packages/a/src/new.ts").key;
  const judged: RowEntry = { ...base(old), verdict: "item", item: 4101, reasoning: "the owner's call" };
  const recorded = recordRun([judged], run([moved]));
  expect(recorded.moved).toEqual([[old, moved]]);
  expect([recorded.added, recorded.gone]).toEqual([[], []]);
  const after = keyed(recorded.entries);
  expect(after.get(moved)).toEqual({ ...judged, key: moved, lastSeen: LATER });
  expect(after.get(old)).toMatchObject({ verdict: "item", gone: { ...LATER, movedTo: moved, runs: 1 } });
  // the control: two new files hold the same rows, so neither can claim the verdict; the old row is gone and ambiguous
  const twin = row("Kept", "here", "packages/a/src/twin.ts").key;
  const ambiguous = recordRun([judged], run([moved, twin]));
  expect([ambiguous.moved, ambiguous.gone, ambiguous.added, ambiguous.ambiguous]).toEqual([[], [old], [moved, twin], [old]]);
});

// A verdict moves only with its whole file: the old file's every row reappears under one new file and nothing else
// does. Two files that only share a `Home.member` are unrelated, so the new row starts unreviewed.
test("a row moves only when its whole file moved; a lone shared Home.member in an unrelated file takes no verdict", () => {
  const oldFile = "packages/ui/src/old-card.tsx";
  const newFile = "packages/client/src/new-panel.tsx";
  const className = row("Props", "className", oldFile).key;
  const title = row("Props", "title", oldFile).key;
  const ledger: Ledger = [
    { ...base(className), verdict: "delete", item: null, reasoning: "the card is gone" },
    { ...base(title), verdict: "delete", item: null, reasoning: "the card is gone" },
  ];
  const unrelated = recordRun(ledger, run([row("Props", "className", newFile).key, row("Panel", "open", newFile).key]));
  expect(unrelated.moved).toEqual([]);
  expect(keyed(unrelated.entries).get(row("Props", "className", newFile).key)).toMatchObject({ verdict: "unreviewed" });
  // the control: the same two rows under the new file are the old file moved, and both verdicts follow
  const whole = recordRun(ledger, run([row("Props", "className", newFile).key, row("Props", "title", newFile).key]));
  expect(whole.moved.map(([from]) => from).toSorted()).toEqual([className, title]);
});

// An entry no run has ever seen, such as a recovered verdict whose key no scanner emits, is unmatched: a run neither
// marks it gone nor drops it, so it waits for a person to point it at a live key.
test("an entry no run has seen is never marked gone or dropped", () => {
  const unmatched = row("Lost", "here").key;
  const entry: RowEntry = { ...base(unmatched), verdict: "item", item: 4101, firstSeen: null, lastSeen: null };
  const once = recordRun([entry], run([]));
  const twice = recordRun(once.entries, run([], true, { date: "2026-01-03", commit: "c".repeat(40) }));
  expect([once.gone, twice.dropped, twice.entries]).toEqual([[], [], [entry]]);
});

test("the review counts each family's entries by state, rejudge and unmatched apart, and groups unreviewed rows by reason", () => {
  const ledger: Ledger = [
    ...COVERS,
    { ...base(row("A", "a").key), verdict: "unreviewed", kind: "member-untouched" },
    { ...base(row("A", "b").key), verdict: "unreviewed", kind: "member-read-only" },
    { ...base(row("A", "c").key), verdict: "unreviewed", kind: "member-untouched" },
    { ...base(row("A", "d").key), verdict: "item", item: 4101 },
    { ...base(row("A", "e").key), verdict: "unreviewed", gone: { ...LATER, movedTo: null, runs: 1 } },
    {
      scan: "params",
      key: "packages/a/src/f.ts:greet.prefix",
      verdict: "false-positive",
      item: null,
      kind: "optional-never-passed",
      reasoning: "",
      firstSeen: FIRST,
      lastSeen: FIRST,
      gone: null,
    },
    { ...base(row("A", "f").key), verdict: "item", item: 4102 },
    { ...base(row("A", "g").key), verdict: "wire", item: null, firstSeen: null, lastSeen: null },
  ];
  const rows = ledger.filter(isRowEntry);
  const [members, params, ...rest] = review(rows, new Set([4101]));
  expect(rest).toEqual([]);
  // the closed item's verdict is to judge again, and the entry no run has seen is unmatched
  expect(members).toMatchObject({ scan: "members", states: { gone: 1, unmatched: 1, rejudge: 1, unreviewed: 3, item: 1, deliberate: 0 } });
  expect(members?.unreviewed).toEqual([
    { kind: "member-untouched", keys: [row("A", "a").key, row("A", "c").key] },
    { kind: "member-read-only", keys: [row("A", "b").key] },
  ]);
  expect(params).toMatchObject({ scan: "params", states: { gone: 0, "false-positive": 1, unreviewed: 0 }, unreviewed: [] });
});

test("a row a cover excuses is seen when it has an entry, and never adds one", () => {
  const owned = row("Owned", "one").key;
  const bare = row("Bare", "one").key;
  const recorded = recordRun([{ ...base(owned), verdict: "unreviewed" }], {
    scan: "members",
    complete: true,
    rows: [owned, bare].map((key) => ({ key, kind: "member-untouched", covered: true })),
    seen: LATER,
  });
  expect(keyed(recorded.entries).get(owned)).toMatchObject({ lastSeen: LATER, gone: null });
  expect({ added: recorded.added, held: recorded.entries.map(({ key }) => key) }).toEqual({ added: [], held: [owned] });
});

// A members key names its source file, so an entry keyed `unmapped:...` is one no run can report: a complete run drops
// it. A never-seen entry keyed by a file waits, unmatched, and a partial run drops nothing.
test("a complete run drops a never-seen entry whose key names no source file, and keeps every other never-seen one", () => {
  const unmapped = "unmapped:Note.text";
  const waiting = row("Note", "text").key;
  const ledger: Ledger = [
    { ...base(unmapped), verdict: "unreviewed", firstSeen: null, lastSeen: null },
    { ...base(waiting), verdict: "unreviewed", firstSeen: null, lastSeen: null },
  ];
  const complete = recordRun(ledger, run([]));
  expect({ dropped: complete.dropped, held: complete.entries.map(({ key }) => key) }).toEqual({ dropped: [unmapped], held: [waiting] });
  expect(recordRun(ledger, run([], false)).dropped).toEqual([]);
});

// The scan learned the file of `healthResponseSchema.status` after a person judged its `unmapped:` key: the live rows it
// reports now, one per variant, are that key's twins. A complete run carries the judgement onto every unreviewed twin
// before the unmapped entry leaves; a judged entry with no twin, or whose twin is judged otherwise, stays for a person.
test("a complete run carries a judged unmapped verdict onto its live twins and never drops a judged verdict", () => {
  const judged = "unmapped:healthResponseSchema.status";
  const twins = [0, 1, 2].map((at) => `packages/contracts/src/diagnostics/health.ts:healthResponseSchema[status=HEALTH_STATUSES[${String(at)}]].status`);
  const lonely = "unmapped:WeaveGlyph.ink";
  const disputed = "unmapped:Note.text";
  const disputedTwin = row("Note", "text").key;
  const ledger: Ledger = [
    { ...base(judged), verdict: "deliberate", cite: REASON, reasoning: "kept", firstSeen: null, lastSeen: null },
    ...twins.map((key): RowEntry => ({ ...base(key), verdict: "unreviewed" })),
    { ...base(lonely), verdict: "delete", item: 3742, firstSeen: null, lastSeen: null },
    { ...base(disputed), verdict: "deliberate", cite: REASON, firstSeen: null, lastSeen: null },
    { ...base(disputedTwin), verdict: "wire", item: null },
  ];
  const recorded = recordRun(ledger, run([...twins, disputedTwin]));
  const entries = keyed(recorded.entries);
  for (const twin of twins) {
    expect(entries.get(twin)).toMatchObject({ verdict: "deliberate", cite: REASON, reasoning: "kept", lastSeen: LATER });
  }
  expect(recorded.carried).toEqual(twins.map((twin) => [judged, twin]));
  expect({ dropped: recorded.dropped, kept: recorded.keptUnmapped }).toEqual({ dropped: [judged], kept: [lonely, disputed] });
  expect(entries.get(lonely)).toMatchObject({ verdict: "delete", item: 3742 });
  expect(entries.get(disputedTwin)).toMatchObject({ verdict: "wire" });
  // a partial run carries and drops nothing
  expect(recordRun(ledger, run(twins, false))).toMatchObject({ carried: [], dropped: [], keptUnmapped: [] });
});

// The guard a whole-tree run passes before it writes the ledger: every judged verdict it read stays judged somewhere,
// or the run lists why it went: a carry to a twin, or an entry's last gone run. A judged unmapped key with no twin stays.
test("recording a run loses no judged verdict, and the guard names each one a ledger would lose", () => {
  const carried = "unmapped:healthResponseSchema.status";
  const twin = "packages/contracts/src/diagnostics/health.ts:healthResponseSchema.status";
  const lonely = "unmapped:WeaveGlyph.ink";
  const gone = row("Note", "gone").key;
  const ledger: Ledger = [
    { ...base(carried), verdict: "deliberate", cite: REASON, reasoning: "kept", firstSeen: null, lastSeen: null },
    { ...base(twin), verdict: "unreviewed" },
    { ...base(lonely), verdict: "delete", item: 3742, firstSeen: null, lastSeen: null },
    { ...base(gone), verdict: "wire", item: null, gone: { ...FIRST, movedTo: null, runs: 1 } },
  ];
  const recorded = recordRun(ledger, run([twin]));
  const carriedFrom = recorded.carried.map(([from]) => ["members", from] as const);
  expect(lostJudgements(ledger, recorded.entries, carriedFrom)).toEqual([]);
  expect({ dropped: recorded.dropped, before: judgedCount(ledger), after: judgedCount(recorded.entries) }).toEqual({
    dropped: [gone, carried],
    before: 3,
    after: 2,
  });
  // the control: the same ledger with the lonely judgement gone and the carry unlisted
  const without = recorded.entries.filter(({ key }) => key !== lonely);
  expect(lostJudgements(ledger, without, [])).toEqual([`members ${carried}`, `members ${lonely}`]);
});
