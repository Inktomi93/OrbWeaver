// A deliberate entry goes stale when its file, home or member leaves the tree, or when no consuming scan applies it;
// the excused-nothing check judges the reports one root wrote, at HEAD or at a commit only prose separates from it,
// and skips the rest by name.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { execFixtureGit, FIXTURE_GIT_IDENTITY } from "@orb/tooling/floor/git/git-fixture";
import type { ConsumerReport, DeliberateEntry } from "../../../tooling/src/unwired/deliberate.ts";
import { deliberateLabel, excusedNothing, staleDeliberate } from "../../../tooling/src/unwired/deliberate.ts";

const KEPT = "packages/a/src/kept.ts";
const REASON = "D266: a planted reason";
const CURRENT = { root: "/tree", head: "abc" };

test("an entry whose file, home or member is gone is stale by that kind; one the tree still declares is not", { timeout: 60_000 }, async ({ plantedTree }) => {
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
  const stale: readonly DeliberateEntry[] = [
    { file: "packages/a/src/gone.ts", home: "Kept", member: "here", reason: REASON },
    { file: KEPT, home: "Gone", member: null, reason: REASON },
    { file: KEPT, home: "Kept", member: "gone", reason: REASON },
    { file: KEPT, home: "table", member: "gone", reason: REASON },
    { directory: "packages/a/src/empty/", reason: REASON },
  ];
  // the twins: the same file, homes and kinds the tree still declares, and a home whose members a referred type holds
  const kept: readonly DeliberateEntry[] = [
    { file: KEPT, home: "Kept", member: "here", reason: REASON },
    { file: KEPT, home: "Kept", member: null, reason: REASON },
    { file: KEPT, home: "table", member: "id", reason: REASON },
    { file: KEPT, home: "Held", member: "spare", reason: REASON },
    { file: KEPT, home: "Picked", member: "here", reason: REASON },
    { directory: "packages/a/src/sdk/", reason: REASON },
  ];
  expect(staleDeliberate(root, [...stale, ...kept])).toEqual([
    { entry: "packages/a/src/gone.ts:Kept.here", stale: "file-gone" },
    { entry: `${KEPT}:Gone.*`, stale: "home-gone" },
    { entry: `${KEPT}:Kept.gone`, stale: "member-gone" },
    { entry: `${KEPT}:table.gone`, stale: "member-gone" },
    { entry: "packages/a/src/empty/", stale: "file-gone" },
  ]);
});

test("an entry an earlier one covers is shadowed; one that adds a row it alone excuses is not", { timeout: 60_000 }, async ({ plantedTree }) => {
  const other = "packages/a/src/other.ts";
  const root = await plantedTree({
    [KEPT]: "export interface Kept { readonly here: string; readonly spare: string }",
    [other]: "export interface Kept { readonly here: string }",
    "packages/a/src/sdk/index.ts": "export interface Sdk { readonly call: string }",
  });
  const entries: readonly DeliberateEntry[] = [
    { file: KEPT, home: "Kept", member: "here", reason: REASON },
    { file: KEPT, home: "Kept", member: null, reason: REASON },
    { file: KEPT, home: "Kept", member: "spare", reason: REASON },
    { file: other, home: "Kept", member: "here", reason: REASON },
    { directory: "packages/a/src/sdk/", reason: REASON },
    { file: "packages/a/src/sdk/index.ts", home: "Sdk", member: "call", reason: REASON },
    { directory: "packages/a/src/sdk/", reason: REASON },
  ];
  // the first `here`, the whole home after it, the other file's twin and the first directory each excuse a row first
  expect(staleDeliberate(root, entries)).toEqual([
    { entry: `${KEPT}:Kept.spare`, stale: "shadowed" },
    { entry: "packages/a/src/sdk/index.ts:Sdk.call", stale: "shadowed" },
    { entry: "packages/a/src/sdk/", stale: "shadowed" },
  ]);
});

test("an entry no consumer applied excuses nothing once every report qualifies", () => {
  const applied: DeliberateEntry = { file: KEPT, home: "Kept", member: "here", reason: REASON };
  const idle: DeliberateEntry = { file: KEPT, home: "Kept", member: "spare", reason: REASON };
  const reports: readonly ConsumerReport[] = [
    { path: "reports/unwired/graph.json", run: { ...CURRENT, applied: [deliberateLabel(applied)] } },
    { path: "reports/unwired/codes.json", run: { ...CURRENT, applied: [] } },
  ];
  expect(excusedNothing([applied, idle], reports, CURRENT)).toEqual({
    stale: [{ entry: `${KEPT}:Kept.spare`, stale: "excuses-nothing" }],
    unjudged: [],
    skipped: [],
  });
});

// A skipped consumer might be the one scan that applies an entry, so a partial run proves the entries a qualifying
// report applied and leaves every other entry unjudged, never stale.
test("a partial run judges the reports it has: an applied entry is live, an unapplied one is unjudged beside each skipped report", () => {
  const applied: DeliberateEntry = { file: KEPT, home: "Kept", member: "here", reason: REASON };
  const idle: DeliberateEntry = { file: KEPT, home: "Kept", member: "spare", reason: REASON };
  const graph: ConsumerReport = { path: "reports/unwired/graph.json", run: { ...CURRENT, applied: [deliberateLabel(applied)] } };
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
  // the control: once the qualifying report applies every entry, the skipped ones leave nothing unjudged
  const both: ConsumerReport = { path: graph.path, run: { ...CURRENT, applied: [applied, idle].map(deliberateLabel) } };
  expect(excusedNothing([applied, idle], [both, ...skipped], CURRENT)).toMatchObject({ stale: [], unjudged: [] });
});

test("a report from a commit only prose separates from HEAD is judged; one a scanned file changed since is not", { timeout: 60_000 }, async ({
  plantedTree,
}) => {
  const applied: DeliberateEntry = { file: KEPT, home: "Kept", member: "here", reason: REASON };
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
  const reports: readonly ConsumerReport[] = [{ path: "reports/unwired/graph.json", run: { root, head: ran, applied: [deliberateLabel(applied)] } }];
  writeFileSync(join(root, "docs/notes.md"), "# Notes\n\nMore.\n");
  writeFileSync(join(root, "README.md"), "# Readme\n");
  const prose = commit("docs");
  expect(excusedNothing([applied], reports, { root, head: prose })).toEqual({ stale: [], unjudged: [], skipped: [] });
  writeFileSync(join(root, KEPT), "export interface Kept { readonly here: string; readonly there: string }\n");
  const source = commit("source");
  expect(excusedNothing([applied], reports, { root, head: source })).toEqual({
    stale: [],
    unjudged: [deliberateLabel(applied)],
    skipped: [{ path: "reports/unwired/graph.json", why: "head-moved" }],
  });
});
