// @subject packages/server/src/infra/plugin-host/rejection-tracker.ts
// Rejections that land at the WASM memory wall are each reported or counted, and the context still disposes. A copy
// whose heap slot cannot be allocated once took its reference anyway, and JS_FreeRuntime aborted on the leak. A
// command cannot be steered to enter the guest with room for itself and none for the tracker, so the guest runs on a
// raw context of the production module, where host calls need no handles of their own.
import { PLUGIN_LOG_LINES_MAX } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";
import { PLUGIN_MEMORY_LIMIT_BYTES } from "#server/infra/plugin-host/budgets.ts";
import { getPluginQuickJS } from "#server/infra/plugin-host/module.ts";
import { installRejectionTracker, releaseRejections, reportUnhandledRejections } from "#server/infra/plugin-host/rejection-tracker.ts";

// The guest keeps one string per arena of each small size class, so the arenas stay mapped while its live accounting
// drops, then fills what is left with buffers down to just past the arena's largest small block. Each step is its own
// call because each fill ends in an out-of-memory no guest can catch; the rejections run last, at the wall.
const STRING_LENGTHS = [8, 16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96];
const PHASE_BYTES = PLUGIN_MEMORY_LIMIT_BYTES / 8;
const KEEP_EVERY = 16;
const FILL_BYTES = [1_048_576, 65_536, 4096, 1024, 600, 520];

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
globalThis.steps = lengths.map((_, index) => () => fragment(index))
  .concat(${JSON.stringify(FILL_BYTES)}.map((size) => () => fill(size)))
  .concat([() => { for (let i = 0; i < settlers.length; i++) { settlers[i](reason); } }]);
globalThis.release = () => { held.length = 0; kept.fill(undefined); staged.fill(undefined); settlers.length = 0; };
steps.length`;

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

  const counted = ctx.evalCode(SOURCE).unwrap();
  const stepCount = ctx.getNumber(counted);
  const stepsHandle = ctx.getProp(ctx.global, "steps");
  // Every step's handle is taken before any fill, while the heap still has room for it.
  const steps = Array.from({ length: stepCount }, (_, index) => ctx.getProp(stepsHandle, index));
  stepsHandle.dispose();
  let outOfMemory = 0;
  for (const step of steps) {
    const outcome = ctx.callFunction(step, ctx.undefined);
    outOfMemory += outcome.error === undefined ? 0 : 1;
    outcome.dispose();
    step.dispose();
  }
  ctx.runtime.executePendingJobs().dispose();
  reportUnhandledRejections(ctx);

  // The positive control for the wall: every buffer fill ran out of memory, and some copies found no room.
  expect(outOfMemory).toBeGreaterThanOrEqual(FILL_BYTES.length);
  expect(unheld).toBeGreaterThan(0);
  expect(reported + unheld).toBe(PLUGIN_LOG_LINES_MAX);

  counted.dispose();
  ctx.evalCode("release()").dispose();
  releaseRejections(ctx);
  expect(() => {
    ctx.dispose();
  }).not.toThrow();
});
