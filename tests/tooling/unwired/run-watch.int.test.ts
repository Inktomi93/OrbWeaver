// A graph session says what it is doing while it runs (tooling/src/unwired/graph/watch.ts): a start and an end line per
// phase and scan, a heartbeat that beats inside a synchronous world batch, Node's CPU profile on disk before the run
// ends, the collector's passes, and per-scan costs in the session report.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { ASK_KINDS } from "../../../tooling/src/unwired/graph/dom.ts";
import { cpuProfileText, RunWatch, WATCH } from "../../../tooling/src/unwired/graph/watch.ts";
import { domGraph } from "../../../tooling/src/unwired/index.ts";
import { NativeWorld } from "../../../tooling/src/unwired/native.ts";
import { hookedLensTree } from "./_lens-cost.ts";
import { WORLD } from "./_planted.ts";

const PROFILED = (dir: string): { readonly profile: { readonly kinds: readonly ("wall" | "cpu" | "gc")[]; readonly dir: string } } => ({
  profile: { kinds: ["wall", "cpu", "gc"], dir },
});

test("a profiled scan logs its phases and itself, and records its steps and compiler totals", { timeout: 240_000 }, async ({ plantedTree, scratch }) => {
  const lines: string[] = [];
  const dom = await domGraph(await plantedTree(hookedLensTree(0)), (line) => lines.push(line), PROFILED(join(scratch, "profile")));
  const starts = lines.filter((line) => line.includes(" start ")).map((line) => line.split(" ").slice(0, 3).join(" "));
  expect(starts).toEqual([`${WATCH} scan build`, `${WATCH} phase open`, `${WATCH} phase walk`, `${WATCH} scan dom`, `${WATCH} phase analyse`]);
  expect(lines.filter((line) => line.startsWith(`${WATCH} phase walk end`))).toEqual([expect.stringMatching(/compiler requests=\d+ .* program nodes=\d+/u)]);
  // the held names are followed when the dom scan first reads the walk's hooks, so the scan carries their steps
  expect(dom.session.scans.map(({ name, steps, compiler }) => ({ name, held: steps["held steps"], compiler: (compiler?.requests ?? 0) > 0 }))).toEqual([
    { name: "build", held: 0, compiler: true },
    { name: "dom", held: dom.counts.steps, compiler: true },
  ]);
});

test("an unprofiled scan still records its cost, with no compiler totals", { timeout: 120_000 }, async ({ plantedTree }) => {
  const dom = await domGraph(await plantedTree(hookedLensTree(0)), () => undefined);
  expect(dom.session.scans.map(({ name, compiler }) => ({ name, compiler }))).toEqual([
    { name: "build", compiler: null },
    { name: "dom", compiler: null },
  ]);
  expect(dom.held).toBeNull();
});

// The compiler API is synchronous, so a world batch runs no timer: the heartbeat beats from inside the batch's rounds,
// and writes Node's CPU profile so far, so a run killed mid-batch has it on disk.
test("the heartbeat beats inside one synchronous batch and leaves the CPU profile on disk", { timeout: 120_000 }, async ({ plantedTree, scratch }) => {
  const root = await plantedTree(hookedLensTree(0));
  const lines: string[] = [];
  const dir = join(scratch, "cpu");
  using world = NativeWorld.open(root, WORLD);
  using watch = new RunWatch((line) => lines.push(line), { cpuDir: dir, gcDir: null, reportDir: dir, heartbeatMs: 1 });
  watch.attach(world);
  const onDisk = watch.phase(
    "walk",
    () => {
      world.batch(world.files.map((source) => world.checker.getTypeAtLocation.gen(source)));
      return readdirSync(dir).filter((name) => name.endsWith(".cpuprofile"));
    },
    0,
  );
  expect(lines.some((line) => line.startsWith(`${WATCH} heartbeat phase=walk scan=none`) && / rounds=\d+ /u.test(line))).toBe(true);
  expect(onDisk.length).toBeGreaterThan(0);
  expect(JSON.parse(readFileSync(join(dir, onDisk[0] ?? ""), "utf8"))).toHaveProperty("nodes");
});

test("SIGUSR2 writes the CPU profile so far and a diagnostic report", { timeout: 60_000 }, ({ scratch }) => {
  const lines: string[] = [];
  const dir = join(scratch, "signal");
  using watch = new RunWatch((line) => lines.push(line), { cpuDir: dir, gcDir: null, reportDir: dir });
  watch.phase("walk", () => process.emit("SIGUSR2"), 0);
  const written = readdirSync(dir);
  expect({ cpu: written.some((name) => name.endsWith(".cpuprofile")), report: written.some((name) => name.startsWith("report-")) }).toEqual({
    cpu: true,
    report: true,
  });
  expect(lines.some((line) => line.startsWith(`${WATCH} SIGUSR2: walk in no scan`))).toBe(true);
});

test("a gc profile records the collector's passes beside Node's CPU profile summary", { timeout: 240_000 }, async ({ plantedTree, scratch }) => {
  const dom = await domGraph(await plantedTree(hookedLensTree(0)), () => undefined, PROFILED(join(scratch, "gc")));
  const { gc, nodeCpu } = dom.session.profile ?? { gc: null, nodeCpu: null };
  expect(existsSync(gc?.path ?? "")).toBe(true);
  expect(JSON.parse(readFileSync(gc?.path ?? "", "utf8"))).toHaveProperty("statistics");
  expect(nodeCpu?.samples).toBeGreaterThan(0);
  expect(nonEmpty(nodeCpu?.parts ?? []).every((part) => existsSync(part))).toBe(true);
});

// The hook chain's asks each walk up the callers the asks before them walked: an answer one ask proved final is one a
// later ask computes again, and the profile counts those.
test("a profiled dom scan measures its held-name asks by kind, with the answers a memo across asks would keep", { timeout: 240_000 }, async ({
  plantedTree,
  scratch,
}) => {
  const dom = await domGraph(await plantedTree(hookedLensTree(0)), () => undefined, PROFILED(join(scratch, "held")));
  const held = dom.held;
  expect(Object.keys(held?.byKind ?? {})).toEqual([...ASK_KINDS]);
  expect(held?.byKind["site-name"]).toEqual({ asks: 24, steps: dom.counts.steps });
  expect({ final: held?.final, partial: held?.partial }).toEqual({ final: dom.counts.steps, partial: 0 });
  expect(held?.reusable).toBe(dom.counts.steps - (held?.finalAnswers ?? 0));
  expect(held?.top[0]?.at).toMatch(/hooks\.ts:24$/u);
});

// A run that nears Node's heap limit leaves a heap snapshot in the diagnostic directory it was started with, which the
// CLI makes: a child armed as the CLIs arm themselves fills a small heap until it dies.
test("a run that nears the heap limit writes a heap snapshot into its diagnostic directory", { timeout: 60_000 }, ({ scratch }) => {
  const dir = join(scratch, "diagnostics");
  const watch = resolve(import.meta.dirname, "../../../tooling/src/unwired/graph/watch.ts");
  const fill = `const { armHeapSnapshot } = await import(${JSON.stringify(watch)}); armHeapSnapshot(); const held = []; for (;;) held.push(new Array(100000).fill(held.length));`;
  spawnSync(process.execPath, [`--diagnostic-dir=${dir}`, "--max-old-space-size=64", "--input-type=module", "-e", fill], { stdio: "ignore" });
  expect(readdirSync(dir).filter((name) => name.endsWith(".heapsnapshot"))).toHaveLength(1);
});

// V8 writes a regular expression's source into its frame's name verbatim, so a quote or a backslash in it breaks the
// profile's JSON; every part is written as valid JSON with the name intact. The raw text is V8's own form of such a frame.
test("a CPU profile part with a regular expression's frame is written as valid JSON", () => {
  const source = String.raw`\b(set)Attribute\(\s*["'](data-[a-z][\w-]*)`;
  const raw = `{"nodes":[{"id":1,"hitCount":2,"callFrame":{"functionName":"RegExp: ${source}","lineNumber":-1,"url":""}}]}`;
  expect(() => JSON.parse(raw)).toThrow(SyntaxError);
  expect(JSON.parse(cpuProfileText(raw))).toEqual({
    nodes: [{ id: 1, hitCount: 2, callFrame: { functionName: `RegExp: ${source}`, lineNumber: -1, url: "" } }],
  });
});
