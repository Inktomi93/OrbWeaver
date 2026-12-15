// A graph session says what it is doing while it runs (tooling/src/unwired/engine/watch.ts): a start and an end line per
// phase and scan, a heartbeat that beats inside a synchronous world batch, Node's CPU profile on disk before the run
// ends, the collector's passes, and per-scan costs in the session report.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import type { APIRequestGenerator } from "@typescript/native/sync";
import { vi } from "vitest";
import {
  ASK_KINDS,
  allGraph,
  HEAP_HIGH_WARNING,
  HEARTBEAT_MS,
  HELD_PASSES,
  NativeWorld,
  OFF_HEAP_WARNING,
  OPEN_PASSES,
  PassSpans,
  RunWatch,
  runUnwired,
  STALL_INTERVALS,
  STALL_WARNING,
  WATCH,
} from "../../../tooling/src/unwired/index.ts";
import { cycledLensTree, HOOK_LEVELS, hookedLensTree, scaledLensTree } from "./_lens-cost.ts";
import { lensRun, WORLD } from "./_planted.ts";

const PROFILED = (dir: string): { readonly profile: { readonly kinds: readonly ("wall" | "cpu" | "gc")[]; readonly dir: string } } => ({
  profile: { kinds: ["wall", "cpu", "gc"], dir },
});
const WATCH_SOURCE = resolve(import.meta.dirname, "../../../tooling/src/unwired/engine/watch.ts");
const NO_COMPILER = (): null => null;

test("a profiled scan logs its phases and itself, and records its steps and compiler totals", { timeout: 240_000 }, async ({ plantedTree, scratch }) => {
  const lines: string[] = [];
  const dom = await lensRun("dom", await plantedTree(hookedLensTree(0)), { log: (line) => lines.push(line), options: PROFILED(join(scratch, "profile")) });
  const starts = lines.filter((line) => line.includes(" start ")).map((line) => line.split(" ").slice(0, 3).join(" "));
  expect(starts).toEqual([
    `${WATCH} scan build`,
    `${WATCH} phase open`,
    `${WATCH} phase walk`,
    `${WATCH} scan dom`,
    `${WATCH} phase analyse`,
    ...[HELD_PASSES.names, HELD_PASSES.testIds, HELD_PASSES.typed, HELD_PASSES.filters].map((pass) => `${WATCH} phase ${pass}`),
  ]);
  expect(lines.filter((line) => line.startsWith(`${WATCH} phase walk end`))).toEqual([expect.stringMatching(/compiler requests=\d+ .* program nodes=\d+/u)]);
  // the held names are followed when the dom scan first reads the walk's hooks, so the scan carries their steps
  expect(dom.session.scans.map(({ name, steps, compiler }) => ({ name, held: steps["held steps"], compiler: (compiler?.requests ?? 0) > 0 }))).toEqual([
    { name: "build", held: 0, compiler: true },
    { name: "dom", held: dom.counts.steps, compiler: true },
  ]);
});

test("an unprofiled scan still records its cost, with no compiler totals", { timeout: 120_000 }, async ({ plantedTree }) => {
  const dom = await lensRun("dom", await plantedTree(hookedLensTree(0)));
  expect(
    dom.session.scans.map(({ name, steps, compiler, rounds, sent, ms }) => ({
      name,
      held: steps["held steps"],
      compiler,
      positive: ms > 0 && rounds > 0 && sent > 0,
    })),
  ).toEqual([
    { name: "build", held: 0, compiler: null, positive: true },
    { name: "dom", held: dom.counts.steps, compiler: null, positive: true },
  ]);
  expect(dom.held).toBeNull();
});

// The compiler API is synchronous, so a world batch runs no timer: the heartbeat beats from inside the batch's rounds,
// and writes Node's CPU profile so far, so a run killed mid-batch has it on disk. The dom scan's analyse phase is the
// held-name follow, whose first pass is one world batch the heartbeat names with each ask's steps and the place of
// the ask that took the most.
test("--heartbeat beats inside the dom scan's synchronous batch and leaves the CPU profile on disk", { timeout: 120_000 }, async ({ plantedTree, scratch }) => {
  const root = await plantedTree(hookedLensTree(0));
  let written = "";
  const write = vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    written += chunk.toString();
    return true;
  });
  try {
    expect(await runUnwired(["all", "--lenses=dom", `--root=${root}`, `--out-dir=${scratch}`, "--profile=cpu", "--heartbeat=0.001"])).toBe(0);
  } finally {
    write.mockRestore();
  }
  const lines = written.split("\n");
  const beats = lines.filter((line) => line.startsWith(`${WATCH} heartbeat phase=${HELD_PASSES.names} scan=dom`));
  expect(
    nonEmpty(beats).every((line) =>
      / rounds=\d+ .* held steps=\d+ held asks=\d+ held steps\/ask=\d+ held most=\d+ held most set=\d+ held most open=\d+ held most rounds=\d+ .*held most at=\S+ held bounded at=\S+$/u.test(
        line,
      ),
    ),
  ).toBe(true);
  // the largest ask so far is named by its place, so a run that never ends still names the ask that climbs
  expect(beats.filter((line) => /held most at=packages\/\S+\.tsx?:\d+ /u.test(line))).not.toEqual([]);
  await expect(async () => await runUnwired(["all", "--lenses=dom", `--root=${root}`, "--heartbeat=0"])).rejects.toThrow("--heartbeat=0: expected a positive");
  // one part on disk however many beats wrote one, and a summary that folds them all
  // an all run given --out-dir profiles into that directory
  const dir = join(scratch, "graph.profile");
  const parts = readdirSync(dir).filter((name) => name.endsWith(".cpuprofile"));
  expect(parts).toHaveLength(1);
  const [summary] = readdirSync(dir).filter((name) => name.endsWith(".summary.json"));
  expect(JSON.parse(readFileSync(join(dir, summary ?? ""), "utf8"))).toMatchObject({
    path: join(dir, parts[0] ?? ""),
    parts: lines.filter((line) => line.startsWith(`${WATCH} heartbeat`)).length + 1,
  });
});

// A ring of wrappers costs its ask many steps, and a name read once, asked after it, costs a few: the gauge after both
// holds the ring's ask, since the largest ask is kept, never the latest.
const RING_SIZE = 40;
const RING_FILE = "packages/a/src/ring.ts";
const RING_TREE = {
  ...hookedLensTree(0),
  [RING_FILE]: [
    "declare const cond: boolean;",
    ...Array.from(
      { length: RING_SIZE },
      (_, at) => `function r${String(at)}(): string { return cond ? "data-ring-${String(at)}" : r${String((at + 1) % RING_SIZE)}(); }`,
    ),
    'export const stampRing = (el: HTMLElement): void => { el.setAttribute(r0(), ""); };',
  ].join("\n"),
  // a test id's value is asked in a pass after the names, so its small ask runs after the ring's
  ...Object.fromEntries(
    ["packages/a/src/aa-small.ts", "packages/a/src/zz-small.ts"].map((file) => [
      file,
      'declare const cond: boolean;\nfunction small(): string { return cond ? "data-small" : "data-tiny"; }\nexport const stampSmall = (el: HTMLElement): void => { el.setAttribute("data-testid", small()); };',
    ]),
  ),
};

test("the held most gauge keeps the ask that took the most steps, not the latest one", { timeout: 120_000 }, async ({ plantedTree }) => {
  const dom = await lensRun("dom", await plantedTree(RING_TREE));
  const scan = dom.session.scans.find(({ name }) => name === "dom");
  expect(scan?.steps["held most"] ?? 0).toBeGreaterThanOrEqual(RING_SIZE);
});

// A generator that asks one warm request again and again steps without a round: no page goes out, so only the world's
// step count can beat. The count is far past the world's tick interval.
const MEMO_HITS = 100_000;

// A program apart from the session's world (the build's apart worlds, the judge's) is opened beside it and beats the
// same heartbeat, so the beat covers every program the run walks.
test("a batch that only hits the world's memo still beats, from its step count, in a world opened beside it too", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(hookedLensTree(0));
  using merged = NativeWorld.open(root, WORLD);
  const lines: string[] = [];
  using watch = new RunWatch((line) => lines.push(line), { cpuDir: null, heap: null, gcDir: null, reportDir: root, heartbeatMs: 1, compilerCpu: NO_COMPILER });
  watch.attach(merged);
  using beside = merged.openBeside(WORLD);
  const beats = (world: NativeWorld, phase: string): { readonly rounds: number; readonly beat: boolean } => {
    const [file] = world.files;
    if (file === undefined) {
      throw new Error("the planted world holds no file");
    }
    world.batch([world.checker.getTypeAtLocation.gen(file)]);
    function* asked(source: NonNullable<typeof file>): APIRequestGenerator<number> {
      let hits = 0;
      for (; hits < MEMO_HITS; hits += 1) {
        yield* world.checker.getTypeAtLocation.gen(source);
      }
      return hits;
    }
    const rounds = world.stats.rounds;
    expect(watch.phase(phase, () => world.batch([asked(file)]), 0)).toEqual([MEMO_HITS]);
    return { rounds: world.stats.rounds - rounds, beat: lines.some((line) => line.startsWith(`${WATCH} heartbeat phase=${phase}`)) };
  };
  expect({ merged: beats(merged, "walk"), beside: beats(beside, "apart") }).toEqual({ merged: { rounds: 0, beat: true }, beside: { rounds: 0, beat: true } });
});

// Off-heap memory past half of rss gets one warning line, the first time a watch line sees it: a buffer is outside the
// heap limit and every heap snapshot.
const OFF_HEAP_PAD = 64 * 1024 * 1024;

test("a watch line names off-heap memory and warns once when it passes half of rss", { timeout: 120_000 }, ({ scratch }) => {
  const lines: string[] = [];
  using watch = new RunWatch((line) => lines.push(line), {
    cpuDir: null,
    heap: null,
    gcDir: null,
    reportDir: scratch,
    heartbeatMs: HEARTBEAT_MS,
    compilerCpu: NO_COMPILER,
  });
  const held: Buffer[] = [];
  watch.phase("hold", () => held.push(Buffer.alloc(process.memoryUsage().rss + OFF_HEAP_PAD)), 0);
  watch.phase("again", () => held.length, 0);
  const warnings = lines.filter((line) => line.startsWith(`${WATCH} ${OFF_HEAP_WARNING} `));
  expect(warnings).toHaveLength(1);
  // the buffer, not memory the worker held before, passed the share
  expect(lines.indexOf(warnings[0] ?? "")).toBeGreaterThan(lines.findIndex((line) => line.startsWith(`${WATCH} phase hold start`)));
  expect(nonEmpty(lines.filter((line) => line.startsWith(`${WATCH} phase`))).every((line) => / external=\d+MB array-buffers=\d+MB/u.test(line))).toBe(true);
});

// A beat whose span passes STALL_INTERVALS heartbeats names the phase it stalled in, and every beat says how much of
// its span went to the collector, which a synchronous stretch would hide from a perf_hooks observer.
const STALL_BEAT_MS = 50;
const STALLED_MS = 400;
const CHURNED = 4_000_000;

test("a beat names the collector's share of its span and warns of a stall past three heartbeats", { timeout: 120_000 }, ({ scratch }) => {
  const lines: string[] = [];
  using watch = new RunWatch((line) => lines.push(line), {
    cpuDir: null,
    heap: null,
    gcDir: null,
    reportDir: scratch,
    heartbeatMs: STALL_BEAT_MS,
    compilerCpu: NO_COMPILER,
  });
  watch.phase(
    "stuck",
    () => {
      let kept: { readonly at: number }[] = [];
      for (let at = 0; at < CHURNED; at += 1) {
        kept = kept.length > 1000 ? [] : [...kept.slice(-1), { at }];
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, STALLED_MS);
      watch.tick();
      return kept.length;
    },
    0,
  );
  const beat = lines.find((line) => line.startsWith(`${WATCH} heartbeat phase=stuck`)) ?? "";
  expect(Number(/ gc=(\d+)%/u.exec(beat)?.[1] ?? Number.NaN)).toBeGreaterThan(0);
  expect(lines.filter((line) => line.startsWith(`${WATCH} ${STALL_WARNING} `))).toEqual([expect.stringContaining(" phase=stuck ")]);
  expect(STALLED_MS).toBeGreaterThan(STALL_INTERVALS * STALL_BEAT_MS);
});

// A run killed mid-walk shows what it was doing: each beat names the passes open now, and each outermost pass logs its
// end line with the process memory and its change over the pass as soon as it ends.
test("a beat names the open passes, and an outermost pass logs its memory as it ends", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(hookedLensTree(0));
  using world = NativeWorld.open(root, WORLD);
  const lines: string[] = [];
  using watch = new RunWatch((line) => lines.push(line), { cpuDir: null, heap: null, gcDir: null, reportDir: root, heartbeatMs: 1, compilerCpu: NO_COMPILER });
  watch.attach(world);
  const spans = new PassSpans(
    () => world,
    (line) => lines.push(line),
  );
  const [file] = world.files;
  if (file === undefined) {
    throw new Error("the planted world holds no file");
  }
  function* asked(source: NonNullable<typeof file>): APIRequestGenerator<number> {
    let hits = 0;
    for (; hits < MEMO_HITS; hits += 1) {
      yield* world.checker.getTypeAtLocation.gen(source);
    }
    return hits;
  }
  watch.phase("walk", () => spans.pass("outer", () => spans.pass("inner", () => world.batch([asked(file)]))), 0);
  expect(nonEmpty(lines.filter((line) => line.startsWith(`${WATCH} heartbeat`))).some((line) => line.includes(` ${OPEN_PASSES}=outer>inner`))).toBe(true);
  const ends = lines.filter((line) => line.startsWith(`${WATCH} pass-end`));
  expect(ends.map((line) => line.split(" ")[2])).toEqual(["outer"]);
  expect(ends[0]).toMatch(/ rss=\d+MB\([+-]\d+\) heap=\d+MB\([+-]\d+\) external=\d+MB\([+-]\d+\) array-buffers=\d+MB\([+-]\d+\)$/u);
});

// The lenses that step together in one batch are no walk pass, so a beat inside that batch names the lenses still
// stepping: a stall there says which lens held the run.
test("a beat inside the stepped lenses' batch names the lenses still stepping", { timeout: 120_000 }, async ({ plantedTree }) => {
  const lines: string[] = [];
  await allGraph({ root: await plantedTree(scaledLensTree(8)), ledger: [], log: (line) => lines.push(line) }, ["scan", "params", "brand-flow"], {
    heartbeatMs: 1,
  });
  const named = nonEmpty(lines.filter((line) => line.startsWith(`${WATCH} heartbeat`) && line.includes(" scan=lenses ")))
    .map((line) => new RegExp(` ${OPEN_PASSES}=lenses>(\\S+)`, "u").exec(line)?.[1] ?? "")
    .filter((open) => open !== "");
  expect(nonEmpty(named).every((open) => open.split(",").every((lens) => ["scan", "params", "brand-flow"].includes(lens)))).toBe(true);
});

// A scan that opens a program beside its own (the build's apart worlds, the judge's) counts that program's work: its
// rounds and its compiler's requests reach the scan's record though the program is closed before the scan ends.
test("a scan's totals count the work of a world opened beside its own and closed inside it", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(hookedLensTree(0));
  using merged = NativeWorld.open(root, WORLD, new Set(), true);
  using watch = new RunWatch(() => undefined, { cpuDir: null, heap: null, gcDir: null, reportDir: root, heartbeatMs: HEARTBEAT_MS, compilerCpu: NO_COMPILER });
  watch.attach(merged);
  const done = await watch.scan("apart", async () => {
    using beside = merged.openBeside(WORLD);
    const [file] = beside.files;
    if (file === undefined) {
      throw new Error("the planted world holds no file");
    }
    beside.batch([beside.checker.getTypeAtLocation.gen(file)]);
    return await Promise.resolve({ rounds: beside.stats.rounds, requests: beside.timing().requestCount });
  });
  const [record] = watch.scans;
  expect(done.rounds).toBeGreaterThan(0);
  expect(done.requests).toBeGreaterThan(0);
  expect({ rounds: record?.rounds, requests: record?.compiler?.requests }).toEqual(done);
});

// A stepped share that opens a program beside its world between rounds carries what that program fetched: the scan
// judge opens the programs apart this way, and each open fetches the program's whole tree.
test("a stepped share that opens a program beside its world carries that program's fetches", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(hookedLensTree(0));
  using merged = NativeWorld.open(root, WORLD, new Set(), true);
  const [file] = merged.files;
  if (file === undefined) {
    throw new Error("the planted world holds no file");
  }
  function* opening(source: NonNullable<typeof file>): APIRequestGenerator<number> {
    yield* merged.checker.getTypeAtLocation.gen(source);
    using beside = merged.openBeside(WORLD);
    return beside.timing().nodesFetched;
  }
  const { results, costs } = merged.batchShares([opening(file)], 0);
  const [fetched] = results;
  expect(fetched).toBeGreaterThan(0);
  expect(costs[0]?.nodesFetched).toBeGreaterThanOrEqual(fetched ?? Number.POSITIVE_INFINITY);
});

// A SIGUSR2 mid-run writes the profiles so far and goes on: the compiler's profile is handed over and started again, so
// the session's own stop at the end finds it running.
test("SIGUSR2 mid-run writes both CPU profiles so far and a report, and the run ends whole", { timeout: 240_000 }, async ({ plantedTree, scratch }) => {
  const dir = join(scratch, "signal");
  const lines: string[] = [];
  const log = (line: string): void => {
    lines.push(line);
    if (line.startsWith(`${WATCH} phase analyse start`)) {
      process.emit("SIGUSR2");
    }
  };
  const dom = await lensRun("dom", await plantedTree(hookedLensTree(0)), { log, options: { profile: { kinds: ["wall", "cpu"], dir } } });
  expect(dom.session.profile?.compilers.filter(({ kind }) => kind === "cpu")).toHaveLength(2);
  expect(lines.filter((line) => line.startsWith(`${WATCH} SIGUSR2: analyse in dom`))).toHaveLength(1);
  const written = readdirSync(dir);
  expect({ node: written.some((name) => name.endsWith(".cpuprofile")), report: written.some((name) => name.startsWith("report-")) }).toEqual({
    node: true,
    report: true,
  });
});

// No SIGTERM listener: one would wait for the event loop to turn, which a synchronous phase never does. The child
// ticks the watch from a loop that never yields, as a world's rounds do, and is killed after its first beat.
test("SIGTERM mid-phase ends the run at once and leaves the CPU profile on disk", { timeout: 60_000 }, async ({ scratch }) => {
  const dir = join(scratch, "term");
  const spin = [
    `const { RunWatch } = await import(${JSON.stringify(WATCH_SOURCE)});`,
    `const watch = new RunWatch((line) => process.stderr.write(line + "\\n"), { cpuDir: ${JSON.stringify(dir)}, heap: null, gcDir: null, reportDir: ${JSON.stringify(dir)}, heartbeatMs: 1, compilerCpu: () => null });`,
    'watch.phase("walk", () => { for (;;) { watch.tick(); } }, 0);',
  ].join("\n");
  const child = spawn(process.execPath, ["--input-type=module", "-e", spin], { stdio: ["ignore", "ignore", "pipe"] });
  const ended = new Promise<NodeJS.Signals | null>((done) => child.on("exit", (_code, signal) => done(signal)));
  let seen = "";
  child.stderr.on("data", (chunk: Buffer) => {
    seen += chunk.toString();
    if (seen.includes(`${WATCH} heartbeat`)) {
      child.kill("SIGTERM");
    }
  });
  expect(await ended).toBe("SIGTERM");
  const [part] = readdirSync(dir).filter((name) => name.endsWith(".cpuprofile"));
  expect(JSON.parse(readFileSync(join(dir, part ?? ""), "utf8"))).toHaveProperty("nodes");
});

test("a gc profile records the collector's passes beside Node's CPU profile summary", { timeout: 240_000 }, async ({ plantedTree, scratch }) => {
  const dom = await lensRun("dom", await plantedTree(hookedLensTree(0)), { options: PROFILED(join(scratch, "gc")) });
  const { gc, nodeCpu } = dom.session.profile ?? { gc: null, nodeCpu: null };
  expect(existsSync(gc?.path ?? "")).toBe(true);
  expect(JSON.parse(readFileSync(gc?.path ?? "", "utf8"))).toHaveProperty("statistics");
  expect(nodeCpu?.samples).toBeGreaterThan(0);
  expect(existsSync(nodeCpu?.path ?? "")).toBe(true);
});

// The hook chain's asks each walk up the callers the asks before them walked: an answer one ask proved final is kept for
// the later asks, so each (node, position) is computed once over the whole chain and the later asks read it.
test("a profiled dom scan measures its held-name asks by kind, and computes each final answer once across them", { timeout: 240_000 }, async ({
  plantedTree,
  scratch,
}) => {
  const dom = await lensRun("dom", await plantedTree(hookedLensTree(0)), { options: PROFILED(join(scratch, "held")) });
  const held = dom.held;
  expect(Object.keys(held?.byKind ?? {})).toEqual([...ASK_KINDS]);
  expect(held?.byKind["site-name"]).toEqual({ asks: HOOK_LEVELS, steps: dom.counts.steps });
  expect({ final: held?.final, partial: held?.partial }).toEqual({ final: dom.counts.steps, partial: 0 });
  expect({ finalAnswers: held?.finalAnswers, memoHits: (held?.memoHits ?? 0) > 0 }).toEqual({ finalAnswers: dom.counts.steps, memoHits: true });
  // each ask computes its own level, its parameter and the argument its caller hands it, and reads the rest of the chain
  // from the asks beside it: the chain costs its length, never its length squared
  expect({ steps: dom.counts.steps, most: Math.max(...nonEmpty(held?.top ?? []).map(({ steps }) => steps)) }).toEqual({ steps: HOOK_LEVELS * 2 - 1, most: 2 });
});

// The answers inside the cycle read each other, so they settle together in rounds: every computation of them is partial,
// and the rest settle alone.
test("a held name handed around a cycle settles its answers together, in rounds", { timeout: 240_000 }, async ({ plantedTree, scratch }) => {
  const dom = await lensRun("dom", await plantedTree(cycledLensTree()), { options: PROFILED(join(scratch, "cycle")) });
  expect(dom.held?.cuts).toBeGreaterThan(0);
  expect(dom.held?.partial).toBeGreaterThan(0);
  expect((dom.held?.final ?? 0) + (dom.held?.partial ?? 0)).toBe(dom.counts.steps);
});

// A heap-profiled run that nears Node's heap limit leaves a heap snapshot in the diagnostic directory it was started
// with, which arming makes: a child armed as such a session arms itself fills a small heap until it dies.
test("a run that nears the heap limit writes a heap snapshot into its diagnostic directory", { timeout: 60_000 }, ({ scratch }) => {
  const dir = join(scratch, "diagnostics");
  const fill = `const { armHeapSnapshot } = await import(${JSON.stringify(WATCH_SOURCE)}); armHeapSnapshot(); const held = []; for (;;) held.push(new Array(100000).fill(held.length));`;
  spawnSync(process.execPath, [`--diagnostic-dir=${dir}`, "--max-old-space-size=64", "--input-type=module", "-e", fill], { stdio: "ignore" });
  expect(readdirSync(dir).filter((name) => name.endsWith(".heapsnapshot"))).toHaveLength(1);
});

// A heap-profiled run that dies out of memory leaves Node's heap profile from just before: the watch writes it as the
// heap passes its share of the limit, inside the synchronous stretch whose rounds tick it, and logs its top sites.
// The heap limit counts the young generation too, which a small heap would make most of the margin; one semi-space
// megabyte keeps the limit near the old space the child fills, as it is at a real run's size.
test("a heap-profiled run that dies out of memory leaves its Node heap profile and names the crossing", { timeout: 60_000 }, ({ scratch }) => {
  const dir = join(scratch, "heap-high");
  const fill = [
    `const { RunWatch } = await import(${JSON.stringify(WATCH_SOURCE)});`,
    `const watch = new RunWatch((line) => process.stderr.write(line + "\\n"), { cpuDir: null, heap: { dir: ${JSON.stringify(dir)}, lines: ({ path }) => ["top of " + path] }, gcDir: null, reportDir: ${JSON.stringify(dir)}, heartbeatMs: 60000, compilerCpu: () => null });`,
    "const held = [];",
    'watch.phase("walk", () => { for (;;) { held.push(new Array(10000).fill(held.length)); watch.tick(); } }, 0);',
  ].join("\n");
  const child = spawnSync(process.execPath, ["--max-old-space-size=128", "--max-semi-space-size=1", "--input-type=module", "-e", fill], { encoding: "utf8" });
  expect(child.status === 0, "the child fills its heap until it dies").toBe(false);
  const [part] = readdirSync(dir).filter((name) => name.endsWith(".heapprofile"));
  expect(JSON.parse(readFileSync(join(dir, part ?? ""), "utf8"))).toHaveProperty("head.children");
  expect(child.stderr).toContain(`${WATCH} ${HEAP_HIGH_WARNING} `);
  expect(child.stderr).toContain(`${WATCH} top of ${join(dir, part ?? "")}`);
});

// V8 writes a regular expression's source into its frame's name verbatim, so a quote or a backslash in it would break
// the part's JSON: a part written while such an expression runs hot reads back whole, the frame named.
test("a CPU profile part written while a regular expression runs hot reads back with the expression's frame", { timeout: 60_000 }, ({ scratch }) => {
  const dir = join(scratch, "regexp");
  const hot = /\."[a-z]+"\\/u;
  using watch = new RunWatch(() => undefined, { cpuDir: dir, heap: null, gcDir: null, reportDir: dir, heartbeatMs: HEARTBEAT_MS, compilerCpu: NO_COMPILER });
  watch.phase(
    "walk",
    () => {
      const text = `${"x".repeat(4096)}."quoted"\\`;
      const matches = Array.from({ length: 20_000 }, () => hot.test(text));
      expect(nonEmpty(matches).every(Boolean)).toBe(true);
    },
    0,
  );
  const { cpu } = watch.finish();
  expect(cpu?.top.some(({ name }) => name.startsWith(`RegExp: ${hot.source}`))).toBe(true);
  expect(JSON.parse(readFileSync(cpu?.path ?? "", "utf8"))).toHaveProperty("nodes");
});
