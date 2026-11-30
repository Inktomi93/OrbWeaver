// @subject packages/server/src/infra/plugin-host/rejection-tracker.ts
// Rejections that land at the WASM memory wall are each reported or counted, and the context still disposes. A copy
// whose heap slot cannot be allocated once took its reference anyway, and JS_FreeRuntime aborted on the leak. A
// command cannot be steered to enter the guest with room for itself and none for the tracker, so the guest runs on a
// raw context of the production module, where the test is the host and sets the room the tracker finds.
import { PLUGIN_LOG_LINES_MAX } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";
import type { QuickJSContext, QuickJSHandle } from "quickjs-emscripten-core";
import { errors } from "quickjs-emscripten-core";
import { PLUGIN_MEMORY_LIMIT_BYTES } from "#server/infra/plugin-host/budgets.ts";
import { getPluginQuickJS } from "#server/infra/plugin-host/module.ts";
import { installRejectionTracker, releaseRejections, reportUnhandledRejections } from "#server/infra/plugin-host/rejection-tracker.ts";

// The guest keeps one string per arena of each small size class, so the arenas stay mapped while its live accounting
// drops, then fills what is left with buffers down to just past the arena's largest small block, which takes the WASM
// memory to its maximum. Each step is its own call because each fill ends in an out-of-memory no guest can catch.
const STRING_LENGTHS = [8, 16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96];
const PHASE_BYTES = PLUGIN_MEMORY_LIMIT_BYTES / 8;
const KEEP_EVERY = 16;
const FILL_BYTES = [1_048_576, 65_536, 4096, 1024, 600, 520];
// The host then takes every heap slot left and frees room for this many held rejections, each a promise and a reason
// copy, far fewer than the guest rejects, so the rest find no room whatever the heap's layout.
const HELD_ROOM = 64;
const SLOTS_PER_HELD = 2;
// Far more slots than the wall leaves free in any layout measured (at most about a thousand), so the take ends by
// running out, and a build that hands out address 0 instead of throwing cannot loop forever.
const SLOTS_TAKEN_MAX = 65_536;

const SOURCE = `
const settlers = [];
for (let i = 0; i < ${PLUGIN_LOG_LINES_MAX}; i++) { new Promise((_, reject) => { settlers.push(reject); }); }
const reason = new Error("at the wall");
const lengths = ${JSON.stringify(STRING_LENGTHS)};
const counts = lengths.map((length) => Math.floor(${PHASE_BYTES} / (length + 24)));
const staged = new Array(Math.max(...counts));
const kept = new Array(counts.reduce((sum, count) => sum + Math.ceil(count / ${KEEP_EVERY}), 0));
let keptCount = 0;
const held = [];
function thin() {
  for (let i = 0; i < staged.length; i++) {
    if (staged[i] !== undefined && i % ${KEEP_EVERY} === 0 && keptCount < kept.length) { kept[keptCount++] = staged[i]; }
    staged[i] = undefined;
  }
}
function fragment(index) {
  thin();
  for (let i = 0; i < counts[index]; i++) { staged[i] = "x".repeat(lengths[index]); }
  thin();
}
function fill(size) { for (;;) { held.push(new Uint8Array(size)); } }
globalThis.steps = lengths.map((_, index) => () => fragment(index)).concat(${JSON.stringify(FILL_BYTES)}.map((size) => () => fill(size)));
globalThis.rejectAll = () => { for (let i = 0; i < settlers.length; i++) { settlers[i](reason); } };`;

// Whether `run` found no WASM memory for a host allocation, which patch 0006 throws as its own error.
function outOfHostRoom(run: () => void): boolean {
  try {
    run();
    return false;
  } catch (error) {
    if (error instanceof errors.QuickJSHostAllocationFailed) {
      return true;
    }
    throw error;
  }
}

// Call a guest function at the wall: false when it ran out of memory, in the guest or for the host's result slot.
function ranClean(ctx: QuickJSContext, fn: QuickJSHandle): boolean {
  try {
    using outcome = ctx.callFunction(fn, ctx.undefined);
    return outcome.error === undefined;
  } catch (error) {
    if (error instanceof errors.QuickJSHostAllocationFailed) {
      return false;
    }
    throw error;
  }
}

test("rejections at the WASM memory wall are each reported or counted, and the context still disposes", async () => {
  const quickjs = await getPluginQuickJS();
  const ctx = quickjs.newContext();
  ctx.runtime.setMemoryLimit(PLUGIN_MEMORY_LIMIT_BYTES);
  let reported = 0;
  let unheld = 0;
  installRejectionTracker(ctx, {
    rejected: () => {
      reported += 1;
    },
    untracked: () => {
      throw new Error("no rejection past the held count was expected");
    },
    unheld: (count) => {
      unheld += count;
    },
  });

  ctx.evalCode(SOURCE).unwrap().dispose();
  // Every handle the walk calls is taken first, while the heap still has room for it.
  const stepsHandle = ctx.getProp(ctx.global, "steps");
  const steps = Array.from({ length: STRING_LENGTHS.length + FILL_BYTES.length }, (_, index) => ctx.getProp(stepsHandle, index));
  stepsHandle.dispose();
  const rejectAll = ctx.getProp(ctx.global, "rejectAll");
  let outOfMemory = 0;
  for (const step of steps) {
    outOfMemory += ranClean(ctx, step) ? 0 : 1;
    step.dispose();
  }

  // The host takes every slot left, then frees exactly the room the held rejections may use.
  const filler: QuickJSHandle[] = [];
  while (filler.length < SLOTS_TAKEN_MAX && !outOfHostRoom(() => filler.push(ctx.newNumber(0)))) {
    // Each pass took one more slot.
  }
  const taken = filler.length;
  for (const handle of filler.splice(0, HELD_ROOM * SLOTS_PER_HELD)) {
    handle.dispose();
  }
  // The rejections take that room, so the call's own result may find none; either way they ran.
  ranClean(ctx, rejectAll);
  rejectAll.dispose();
  for (const handle of filler) {
    handle.dispose();
  }
  ctx.runtime.executePendingJobs().dispose();
  reportUnhandledRejections(ctx);

  // The positive controls for the wall: every buffer fill ran out of memory, and the host ran out of slots.
  expect(outOfMemory).toBeGreaterThanOrEqual(FILL_BYTES.length);
  expect(taken).toBeGreaterThan(0);
  expect(taken).toBeLessThan(SLOTS_TAKEN_MAX);
  expect(reported).toBeLessThanOrEqual(HELD_ROOM);
  expect(unheld).toBeGreaterThan(0);
  expect(reported + unheld).toBe(PLUGIN_LOG_LINES_MAX);

  releaseRejections(ctx);
  expect(() => {
    ctx.dispose();
  }).not.toThrow();
});

// More rejections than the tracker holds: the last `OVERFLOW` of them reject past the held count, and a reaction is then
// attached to the first `handled` of those. Only the ones still without a reaction are unhandled.
const OVERFLOW = 40;

test.for([0, 10, OVERFLOW])("%i of the rejections past the held count are handled, and only the rest are counted unreported", async (handled) => {
  const quickjs = await getPluginQuickJS();
  const ctx = quickjs.newContext();
  let reported = 0;
  let untracked = 0;
  installRejectionTracker(ctx, {
    rejected: () => {
      reported += 1;
    },
    untracked: (count) => {
      untracked += count;
    },
    unheld: () => {
      throw new Error("the guest's memory was not expected to be full");
    },
  });
  ctx
    .evalCode(
      `const promises = [];
const rejects = [];
for (let i = 0; i < ${PLUGIN_LOG_LINES_MAX + OVERFLOW}; i++) { promises.push(new Promise((_, reject) => { rejects.push(reject); })); }
for (const reject of rejects) { reject(new Error("unhandled")); }
for (const promise of promises.slice(${PLUGIN_LOG_LINES_MAX}, ${PLUGIN_LOG_LINES_MAX + handled})) { promise.catch(() => {}); }`,
    )
    .unwrap()
    .dispose();
  ctx.runtime.executePendingJobs().dispose();
  reportUnhandledRejections(ctx);

  expect(reported).toBe(PLUGIN_LOG_LINES_MAX);
  expect(untracked).toBe(OVERFLOW - handled);
  releaseRejections(ctx);
  expect(() => {
    ctx.dispose();
  }).not.toThrow();
});
