// An item's challenge rank: the flag and the batch key write it, `set` changes and clears it, a value off the
// scale is refused at the flag, in the batch and by the check, and the challenge overview groups the live board.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import type { DocCommand } from "../../../../tooling/src/doc/index.ts";
import {
  CHALLENGE_RANKS,
  CHALLENGE_RUBRIC,
  docLayerProblems,
  drift,
  newItems,
  newPlan,
  overview,
  overviewBy,
  parseDocCommand,
  readBatch,
  setItems,
} from "../../../../tooling/src/doc/index.ts";
import { UsageError } from "../../../../tooling/src/floor/cli/run-tool.ts";
import { scoresForRank, WRITTEN_CONTENT, written } from "../_written-item.ts";

const TODAY = "2026-09-23";
const MISSION = "---\nkind: law\nstatus: active\nupdated: 2026-07-03\n---\n\n# Mission\n\nWhy this shape.\n";
const ITEM = "docs/work/0001-a.md";
const TEXT_FLAGS = ["--what", WRITTEN_CONTENT.what, "--why", WRITTEN_CONTENT.why, "--done", WRITTEN_CONTENT.done];
const SCALE = CHALLENGE_RANKS.join("|");

function read(root: string, path: string): string {
  return readFileSync(join(root, path), "utf8");
}

function itemCommand(argv: readonly string[]): Extract<DocCommand, { kind: "item" }> {
  const command = parseDocCommand(argv);
  if (command.kind !== "item") {
    throw new Error(`${argv.join(" ")} parsed as ${command.kind}`);
  }
  return command;
}

function setCommand(argv: readonly string[]): Extract<DocCommand, { kind: "set" }> {
  const command = parseDocCommand(argv);
  if (command.kind !== "set") {
    throw new Error(`${argv.join(" ")} parsed as ${command.kind}`);
  }
  return command;
}

test("--scores on item writes the axes and their rank, set changes it, and clearing writes it away", async ({ plantedTree }) => {
  const root = await plantedTree({ "docs/Mission.md": MISSION });
  const item = itemCommand(["item", "A", "--kind", "work", "--scores", scoresForRank("B"), ...TEXT_FLAGS]);
  expect(item.input.challenge).toBe("B");
  expect(item.input.scores).toBe(scoresForRank("B"));
  expect(newItems([item.input], root, TODAY).refusals).toEqual([]);
  expect(read(root, ITEM)).toContain("\nchallenge: B\n");
  const raise = setCommand(["set", "1", "--scores", scoresForRank("S")]);
  expect(raise.patch).toEqual({ challenge: "S", scores: scoresForRank("S"), override: null });
  expect(setItems(raise.ids, raise.patch, root, TODAY).refusals).toEqual([]);
  expect(read(root, ITEM)).toContain("\nchallenge: S\n");
  for (const clear of ["-", "none"]) {
    const cleared = setCommand(["set", "1", "--challenge", clear, "--scores", clear]);
    expect(cleared.patch).toEqual({ challenge: null, scores: null, override: null });
    expect(setItems(cleared.ids, cleared.patch, root, TODAY).refusals).toEqual([]);
    expect(read(root, ITEM)).not.toContain("challenge:");
    expect(read(root, ITEM)).not.toContain("scores:");
    expect(setItems([1], { challenge: "D", scores: scoresForRank("D") }, root, TODAY).refusals).toEqual([]);
    expect(read(root, ITEM)).toContain("\nchallenge: D\n");
  }
  expect(docLayerProblems(root)).toEqual([]);
});

test("the batch key scores derives the rank and challenge raises it", async ({ plantedTree }) => {
  const root = await plantedTree({
    "docs/Mission.md": MISSION,
    "items.json": JSON.stringify([{ title: "Ranked", kind: "work", scores: [1, 0, 1, 1, 0], challenge: "SSS", override: "SSS", ...WRITTEN_CONTENT }]),
  });
  expect(newItems(readBatch("items.json", root), root, TODAY).refusals).toEqual([]);
  expect(read(root, "docs/work/0001-ranked.md")).toContain("\nchallenge: SSS\n");
  expect(docLayerProblems(root)).toEqual([]);
});

test("a rank off the scale is refused at the flag, in a batch and by the check, which names the item and the scale", async ({ plantedTree }) => {
  for (const argv of [
    ["item", "A", "--kind", "work", "--challenge", "Z", ...TEXT_FLAGS],
    ["item", "A", "--kind", "work", "--challenge", "b", ...TEXT_FLAGS],
    ["set", "1", "--challenge", "SSSS"],
    ["overview", "--challenge", "B,Q"],
  ]) {
    expect(() => parseDocCommand(argv)).toThrow(UsageError);
    expect(() => parseDocCommand(argv)).toThrow(SCALE);
  }
  const root = await plantedTree({
    "docs/Mission.md": MISSION,
    "bad.json": JSON.stringify([{ title: "Bad", kind: "work", challenge: "X", ...WRITTEN_CONTENT }]),
  });
  expect(() => newItems(readBatch("bad.json", root), root, TODAY)).toThrow(UsageError);
  expect(() => newItems(readBatch("bad.json", root), root, TODAY)).toThrow(/challenge/u);
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: null, challenge: "S" })], root, TODAY);
  expect(docLayerProblems(root)).toEqual([]);
  writeFileSync(join(root, ITEM), read(root, ITEM).replace("challenge: S\n", "challenge: Z\n"));
  const problems = docLayerProblems(root);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toContain(ITEM);
  expect(problems[0]).toContain(SCALE);
  expect(problems[0]).toContain("found Z");
});

test("the challenge overview groups open, doing and blocked items by rank with counts, unranked last, under every filter", async ({ plantedTree }) => {
  const root = await plantedTree({ "docs/Mission.md": MISSION });
  newPlan({ slug: "p", title: "P", rank: 1 }, root, TODAY);
  const base = { kind: "work", priority: null, area: null, plan: null, lane: null } as const;
  newItems([written({ ...base, title: "A", challenge: "B" })], root, TODAY);
  newItems([written({ ...base, title: "B", challenge: "S", lane: "cb-b" })], root, TODAY);
  newItems([written({ ...base, title: "C", challenge: "B", blocked: "on 1" })], root, TODAY);
  newItems([written({ ...base, title: "D" })], root, TODAY);
  // No verb mints an unranked item; clearing the rank is the only way to leave one on the board.
  setItems([4], { challenge: null }, root, TODAY);
  newItems([written({ ...base, title: "E", challenge: "B", priority: "P1", area: "ui", plan: "p" })], root, TODAY);
  newItems([written({ ...base, title: "F", challenge: "B", lane: "cb-f" })], root, TODAY);
  const all = { ids: [], states: [], area: null, plan: null, challenges: [], lane: null, priority: null, kind: null, text: null } as const;
  // A header is `<rank> <gist> (<count>)`; the gist is copy, so a case reads only the rank and the count.
  const groups = (lines: readonly string[]): readonly (readonly [string | undefined, string | undefined])[] =>
    lines.filter((line) => !line.startsWith("  ")).map((line) => [line.split(" ")[0], /\((\d+)\)$/u.exec(line)?.[1]] as const);
  const ids = (lines: readonly string[]): readonly (string | undefined)[] =>
    lines.filter((line) => line.startsWith("  ")).map((line) => line.trim().split(" ")[0]);

  const full = overviewBy("challenge", root, all);
  expect(groups(full)).toEqual([
    ["D", "0"],
    ["C", "0"],
    ["B", "4"],
    ["A", "0"],
    ["S", "1"],
    ["SS", "0"],
    ["SSS", "0"],
    ["unranked", "1"],
  ]);
  // Inside a rank: open before doing before blocked; triage before P1 among open, as the state overview sorts.
  expect(ids(full)).toEqual(["0001", "0005", "0006", "0003", "0002", "0004"]);
  expect(full).toContain("  0003 [triage] C (blocked: on 1)");
  expect(full).toContain("  0005 [P1] E {p} (open: ui)");

  const picked = overviewBy("challenge", root, { ...all, challenges: ["S", "B"] });
  expect(groups(picked)).toEqual([
    ["B", "4"],
    ["S", "1"],
  ]);
  expect(groups(overviewBy("challenge", root, { ...all, states: ["doing"] }))).toEqual(
    expect.arrayContaining([
      ["B", "1"],
      ["S", "1"],
      ["unranked", "0"],
    ]),
  );
  expect(ids(overviewBy("challenge", root, { ...all, states: ["doing"] }))).toEqual(["0006", "0002"]);
  expect(ids(overviewBy("challenge", root, { ...all, plan: "p" }))).toEqual(["0005"]);
  expect(ids(overviewBy("challenge", root, { ...all, area: "ui" }))).toEqual(["0005"]);

  // The state overview takes the same rank and plan filters.
  expect(ids(overview(root, { ...all, challenges: ["S"] }))).toEqual(["0002"]);
  expect(ids(overview(root, { ...all, plan: "p" }))).toEqual(["0005"]);
  expect(ids(overview(root, all))).toHaveLength(6);
});

const MINT_FLAGS = ["--kind", "work", ...TEXT_FLAGS];
const MISSING_RANK = new RegExp(`${CHALLENGE_RUBRIC}.*--challenge|--challenge.*${CHALLENGE_RUBRIC}`, "u");
const MISSING_AXES = new RegExp(`${CHALLENGE_RUBRIC}.*--scores|--scores.*${CHALLENGE_RUBRIC}`, "u");

test("a mint with no axes is refused naming the rubric and the flag, and writes nothing", async ({ plantedTree }) => {
  const root = await plantedTree({ "docs/Mission.md": MISSION });
  const refused = newItems([itemCommand(["item", "A", ...MINT_FLAGS]).input], root, TODAY);
  expect(refused.written).toEqual([]);
  expect(refused.created).toEqual([]);
  expect(refused.refusals).toHaveLength(1);
  expect(refused.refusals[0]).toMatch(MISSING_AXES);
  expect(existsSync(join(root, ITEM))).toBe(false);
  // A named rank alone no longer mints: the axes are what earn it.
  const bareRank = newItems([itemCommand(["item", "A", ...MINT_FLAGS, "--challenge", "C"]).input], root, TODAY);
  expect(bareRank.refusals).toHaveLength(1);
  expect(bareRank.refusals[0]).toMatch(MISSING_AXES);
  expect(existsSync(join(root, ITEM))).toBe(false);
  const ranked = newItems([itemCommand(["item", "A", ...MINT_FLAGS, "--scores", scoresForRank("C")]).input], root, TODAY);
  expect(ranked.refusals).toEqual([]);
  expect(existsSync(join(root, ITEM))).toBe(true);
});

test("a batch with one entry missing its axes writes none of its entries", async ({ plantedTree }) => {
  const ranked = { kind: "work", challenge: "B", scores: [2, 1, 1, 1, 1], ...WRITTEN_CONTENT };
  const root = await plantedTree({
    "docs/Mission.md": MISSION,
    "short.json": JSON.stringify([
      { title: "Ranked", ...ranked },
      { title: "Bare", kind: "work", ...WRITTEN_CONTENT },
    ]),
    "full.json": JSON.stringify([
      { title: "Ranked", ...ranked },
      { title: "Also ranked", ...ranked },
    ]),
  });
  const refused = newItems(readBatch("short.json", root), root, TODAY);
  expect(refused.written).toEqual([]);
  expect(refused.refusals).toHaveLength(1);
  expect(refused.refusals[0]).toContain("Bare");
  expect(refused.refusals[0]).toMatch(MISSING_AXES);
  expect(existsSync(join(root, "docs/work/0001-ranked.md"))).toBe(false);
  expect(existsSync(join(root, "docs/work/0002-bare.md"))).toBe(false);
  expect(newItems(readBatch("full.json", root), root, TODAY).refusals).toEqual([]);
  expect(existsSync(join(root, "docs/work/0002-also-ranked.md"))).toBe(true);
});

test("set doing and --lane refuse an item with no rank, unless the same patch ranks it", async ({ plantedTree }) => {
  const root = await plantedTree({ "docs/Mission.md": MISSION });
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: null, challenge: "B" })], root, TODAY);
  expect(setItems([1], { challenge: null }, root, TODAY).refusals).toEqual([]);
  const before = read(root, ITEM);
  for (const patch of [{ state: "doing", lane: "cb-x" }, { state: "doing" }, { lane: "cb-x" }] as const) {
    const refused = setItems([1], patch, root, TODAY);
    expect(refused.written).toEqual([]);
    expect(refused.refusals).toHaveLength(1);
    expect(refused.refusals[0]).toMatch(MISSING_RANK);
    expect(read(root, ITEM)).toBe(before);
  }
  // The board stays writable for the other transitions, and a patch that carries the rank is the way out.
  expect(setItems([1], { priority: "P1" }, root, TODAY).refusals).toEqual([]);
  expect(setItems([1], { state: "doing", lane: "cb-x", challenge: "B" }, root, TODAY).refusals).toEqual([]);
  expect(read(root, ITEM)).toContain("\nstatus: doing\n");
});

test("drift lists every open, doing or blocked item with no rank and the command that ranks it", async ({ plantedTree }) => {
  const root = await plantedTree({ "docs/Mission.md": MISSION });
  const base = { kind: "work", priority: null, area: null, plan: null, lane: null, challenge: "B" } as const;
  newItems([written({ ...base, title: "A" })], root, TODAY);
  newItems([written({ ...base, title: "B" })], root, TODAY);
  expect(drift(root)).toEqual([]);
  expect(setItems([2], { challenge: null }, root, TODAY).refusals).toEqual([]);
  const lines = drift(root);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain("2 ");
  expect(lines[0]).toContain(CHALLENGE_RUBRIC);
  expect(lines[0]).toContain("pnpm doc set 2 --challenge <rank>");
});

test("--scores writes the five axes and derives the band; a named rank may sit above it, never below", async ({ plantedTree }) => {
  const root = await plantedTree({ "docs/Mission.md": MISSION });
  const base = { kind: "work", priority: null, area: null, plan: null, lane: null } as const;
  newItems([written({ ...base, title: "A", challenge: "C" })], root, TODAY);

  const derived = setCommand(["set", "1", "--scores", "3,2,0,1,3"]);
  expect(derived.patch).toEqual({ challenge: "A", scores: "3,2,0,1,3", override: null });
  expect(setItems(derived.ids, derived.patch, root, TODAY).refusals).toEqual([]);
  expect(read(root, ITEM)).toContain("\nchallenge: A\n");
  expect(read(root, ITEM)).toContain("\nscores: 3,2,0,1,3\n");

  // An override rank above the band stands: the axes earn B, the ruling earns SSS.
  const override = setCommand(["set", "1", "--scores", "2,1,1,2,1", "--challenge", "SSS", "--override", "SSS"]);
  expect(override.patch).toEqual({ challenge: "SSS", scores: "2,1,1,2,1", override: "SSS" });
  expect(setItems(override.ids, override.patch, root, TODAY).refusals).toEqual([]);
  expect(read(root, ITEM)).toContain("\nchallenge: SSS\n");

  // The check refuses a rank that is neither the band nor the recorded override.
  expect(() => parseDocCommand(["set", "1", "--scores", "3,3,3,3,3", "--challenge", "D"])).toThrow(/is not S/u);
  const restated = setCommand(["set", "1", "--scores", "3,3,3,3,3"]);
  expect(setItems(restated.ids, restated.patch, root, TODAY).refusals).toEqual([]);
  writeFileSync(join(root, ITEM), read(root, ITEM).replace("challenge: S\n", "challenge: D\n"));
  expect(docLayerProblems(root).some((problem) => problem.includes("is not S, the band"))).toBe(true);
  expect(setItems([1], { challenge: "S" }, root, TODAY).refusals).toEqual([]);

  // Malformed scores are refused at the flag, naming the grammar.
  for (const bad of ["3,2,0,1", "4,2,0,1,3", "3,2,0,1,3,0", "3, 2, 0, 1, 3"]) {
    expect(() => parseDocCommand(["set", "1", "--scores", bad])).toThrow(UsageError);
    expect(() => parseDocCommand(["set", "1", "--scores", bad])).toThrow(/five integers/u);
  }

  // Clearing the axes alone leaves a rank nothing earns, so the check refuses it; clearing both is the way out.
  const cleared = setCommand(["set", "1", "--scores", "-"]);
  expect(cleared.patch).toEqual({ scores: null, override: null });
  const orphans = setItems(cleared.ids, cleared.patch, root, TODAY);
  expect(orphans.refusals).toHaveLength(1);
  expect(orphans.refusals[0]).toContain("has a rank but no axes");
  expect(read(root, ITEM)).toContain("\nscores: 3,3,3,3,3\n");
  const unranked = setCommand(["set", "1", "--scores", "-", "--challenge", "-"]);
  expect(setItems(unranked.ids, unranked.patch, root, TODAY).refusals).toEqual([]);
  expect(read(root, ITEM)).not.toContain("scores:");
  expect(read(root, ITEM)).not.toContain("challenge:");
  expect(docLayerProblems(root)).toEqual([]);
});

test("overview parses --by challenge, --challenge lists and --plan into one filter", () => {
  expect(parseDocCommand(["overview", "--by", "challenge", "--challenge", "SS,B", "--challenge", "D", "--plan", "p", "--status", "open"])).toEqual({
    kind: "overview",
    by: "challenge",
    filter: { ids: [], states: ["open"], area: null, plan: "p", challenges: ["D", "B", "SS"], lane: null, priority: null, kind: null, text: null },
  });
  expect(parseDocCommand(["overview"])).toEqual({
    kind: "overview",
    by: null,
    filter: { ids: [], states: [], area: null, plan: null, challenges: [], lane: null, priority: null, kind: null, text: null },
  });
});
