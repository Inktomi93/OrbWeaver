// A ledger cover goes stale when its file, home or member leaves the tree, or when no consuming scan applies it; the
// excused-nothing check judges the reports one root wrote, at HEAD or at a commit only prose separates from it, and
// skips the rest by name.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { execFixtureGit, FIXTURE_GIT_IDENTITY } from "@orb/tooling/floor/git/git-fixture";
import type { ConsumerReport } from "../../../tooling/src/unwired/ledger/covers.ts";
import { excusedNothing, staleCovers } from "../../../tooling/src/unwired/ledger/covers.ts";
import type { CoverEntry } from "../../../tooling/src/unwired/ledger/ledger.ts";
import { coverKey } from "../../../tooling/src/unwired/ledger/ledger.ts";

const KEPT = "packages/a/src/kept.ts";
const REASON = "D266: a planted reason";
const CURRENT = { root: "/tree", head: "abc" };

// A cover over `home` of `file`, one member of it or (with null) all of them, or over a whole directory.
const member = (file: string, home: string, name: string | null): CoverEntry => ({
  scan: "every",
  key: coverKey(file, home, name),
  verdict: "deliberate",
  cite: REASON,
  reasoning: "",
});
const directory = (path: string): CoverEntry => ({ scan: "every", key: path, verdict: "deliberate", cite: REASON, reasoning: "" });
const label = ({ key }: CoverEntry): string => key;

test("a cover whose file, home or member is gone is stale by that kind; one the tree still declares is not", { timeout: 60_000 }, async ({ plantedTree }) => {
  const root = await plantedTree({
    [KEPT]: [
      "declare function sqliteTable(name: string, columns: object): object;",
      "declare function text(): string;",
      "export interface Kept { readonly here: string }",
      'export const table = sqliteTable("t", { id: text() });',
      "export type Picked = Omit<Kept, never>;",
      "export class Held { spare(): number { return 1; } }",
    ].join("\n"),
    "packages/a/src/sdk/index.ts": "export {};",
  });
  const stale: readonly CoverEntry[] = [
    member("packages/a/src/gone.ts", "Kept", "here"),
    member(KEPT, "Gone", null),
    member(KEPT, "Kept", "gone"),
    member(KEPT, "table", "gone"),
    directory("packages/a/src/empty/"),
  ];
  // the twins: the same file, homes and kinds the tree still declares, and a home whose members a referred type holds
  const kept: readonly CoverEntry[] = [
    member(KEPT, "Kept", "here"),
    member(KEPT, "Kept", null),
    member(KEPT, "table", "id"),
    member(KEPT, "Held", "spare"),
    member(KEPT, "Picked", "here"),
    directory("packages/a/src/sdk/"),
  ];
  expect(staleCovers(root, [...stale, ...kept])).toEqual([
    { entry: "packages/a/src/gone.ts:Kept.here", stale: "file-gone" },
    { entry: `${KEPT}:Gone.*`, stale: "home-gone" },
    { entry: `${KEPT}:Kept.gone`, stale: "member-gone" },
    { entry: `${KEPT}:table.gone`, stale: "member-gone" },
    { entry: "packages/a/src/empty/", stale: "file-gone" },
  ]);
});

test("a cover an earlier one covers is shadowed; one that adds a row it alone excuses is not", { timeout: 60_000 }, async ({ plantedTree }) => {
  const other = "packages/a/src/other.ts";
  const root = await plantedTree({
    [KEPT]: "export interface Kept { readonly here: string; readonly spare: string }",
    [other]: "export interface Kept { readonly here: string }",
    "packages/a/src/sdk/index.ts": "export interface Sdk { readonly call: string }",
  });
  const entries: readonly CoverEntry[] = [
    member(KEPT, "Kept", "here"),
    member(KEPT, "Kept", null),
    member(KEPT, "Kept", "spare"),
    member(other, "Kept", "here"),
    directory("packages/a/src/sdk/"),
    member("packages/a/src/sdk/index.ts", "Sdk", "call"),
    directory("packages/a/src/sdk/"),
  ];
  // the first `here`, the whole home after it, the other file's twin and the first directory each excuse a row first
  expect(staleCovers(root, entries)).toEqual([
    { entry: `${KEPT}:Kept.spare`, stale: "shadowed" },
    { entry: "packages/a/src/sdk/index.ts:Sdk.call", stale: "shadowed" },
    { entry: "packages/a/src/sdk/", stale: "shadowed" },
  ]);
});

test("a cover no consumer applied excuses nothing once every report qualifies", () => {
  const applied: CoverEntry = member(KEPT, "Kept", "here");
  const idle: CoverEntry = member(KEPT, "Kept", "spare");
  const reports: readonly ConsumerReport[] = [
    { path: "reports/unwired/graph.json", run: { ...CURRENT, applied: [label(applied)] } },
    { path: "reports/unwired/codes.json", run: { ...CURRENT, applied: [] } },
  ];
  expect(excusedNothing([applied, idle], reports, CURRENT)).toEqual({
    stale: [{ entry: `${KEPT}:Kept.spare`, stale: "excuses-nothing" }],
    unjudged: [],
    skipped: [],
  });
});

// A skipped consumer might be the one scan that applies a cover, so a partial run proves the covers a qualifying
// report applied and leaves every other cover unjudged, never stale.
test("a partial run judges the reports it has: an applied cover is live, an unapplied one is unjudged beside each skipped report", () => {
  const applied: CoverEntry = member(KEPT, "Kept", "here");
  const idle: CoverEntry = member(KEPT, "Kept", "spare");
  const graph: ConsumerReport = { path: "reports/unwired/graph.json", run: { ...CURRENT, applied: [label(applied)] } };
  const skipped: readonly ConsumerReport[] = [
    { path: "reports/unwired/params.json", run: null },
    { path: "out/shapes.json", run: { ...CURRENT, head: "def", applied: [] } },
    { path: "/elsewhere/codes.json", run: { ...CURRENT, root: "/elsewhere", applied: [] } },
  ];
  expect(excusedNothing([applied, idle], [graph, ...skipped], CURRENT)).toEqual({
    stale: [],
    unjudged: [`${KEPT}:Kept.spare`],
    skipped: [
      { path: "reports/unwired/params.json", why: "no-run" },
      { path: "out/shapes.json", why: "head-moved" },
      { path: "/elsewhere/codes.json", why: "other-root" },
    ],
  });
  // the control: once the qualifying report applies every cover, the skipped ones leave nothing unjudged
  const both: ConsumerReport = { path: graph.path, run: { ...CURRENT, applied: [applied, idle].map(label) } };
  expect(excusedNothing([applied, idle], [both, ...skipped], CURRENT)).toMatchObject({ stale: [], unjudged: [] });
});

test("a report from a commit only prose separates from HEAD is judged; one a scanned file changed since is not", { timeout: 60_000 }, async ({
  plantedTree,
}) => {
  const applied: CoverEntry = member(KEPT, "Kept", "here");
  const root = await plantedTree({ [KEPT]: "export interface Kept { readonly here: string }\n", "docs/notes.md": "# Notes\n" });
  const commit = (message: string): string => {
    execFixtureGit(root, ["add", "-A"]);
    execFixtureGit(root, ["commit", "-qm", message]);
    return execFixtureGit(root, ["rev-parse", "HEAD"]).trim();
  };
  for (const args of [
    ["init", "-q", "-b", "main"],
    ["config", "user.email", FIXTURE_GIT_IDENTITY.email],
    ["config", "user.name", FIXTURE_GIT_IDENTITY.name],
  ]) {
    execFixtureGit(root, args);
  }
  const ran = commit("run");
  const reports: readonly ConsumerReport[] = [{ path: "reports/unwired/graph.json", run: { root, head: ran, applied: [label(applied)] } }];
  writeFileSync(join(root, "docs/notes.md"), "# Notes\n\nMore.\n");
  writeFileSync(join(root, "README.md"), "# Readme\n");
  const prose = commit("docs");
  expect(excusedNothing([applied], reports, { root, head: prose })).toEqual({ stale: [], unjudged: [], skipped: [] });
  writeFileSync(join(root, KEPT), "export interface Kept { readonly here: string; readonly there: string }\n");
  const source = commit("source");
  expect(excusedNothing([applied], reports, { root, head: source })).toEqual({
    stale: [],
    unjudged: [label(applied)],
    skipped: [{ path: "reports/unwired/graph.json", why: "head-moved" }],
  });
});
