// A guest that drives its Worker's WASM memory to the wall and queues rejections nothing handles: whatever the host can
// still run there fails contained, no log line is read from a failed allocation, and the Worker tears down cleanly. The
// guest keeps one string per arena of each small size class, so the arenas stay mapped while its live accounting drops,
// then fills what is left with buffers; each fill ends in a contained out-of-memory, and a clean command between them
// keeps the crash policy from disabling it first. Before the fix a failed handle allocation read address 0 as a value
// and leaked its reference, so the log showed garbage reasons and JS_FreeRuntime aborted the Worker at teardown.
// `rejection-tracker.test.ts` holds the tracker's own count at the wall.
// @subject packages/server/src/infra/plugin-host/rejection-tracker.ts
// @subject packages/server/src/infra/plugin-host/sandbox.ts

import type { PluginLogLevel } from "@orb/contracts/plugin";
import { PLUGIN_LOG_LINES_MAX } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { PLUGIN_MEMORY_LIMIT_BYTES } from "#server/infra/plugin-host/budgets.ts";
import { createPluginProcessEdge, installGuest, NATIVE_TIMEOUT_MS, NOOP_COMMAND } from "./process-runtime.fixtures.ts";

const MARKER = "near-wall-marker";
const ERROR: PluginLogLevel = "error";
// One string length per small arena size class, each phase holding an eighth of the guest limit at once.
const STRING_LENGTHS = [8, 16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96];
const PHASE_BYTES = PLUGIN_MEMORY_LIMIT_BYTES / 8;
// Every arena of these classes holds more blocks than this, so keeping one string in this many keeps each arena mapped.
const KEEP_EVERY = 16;
// Buffer sizes from a mebibyte down to just past the arena's largest small block, each filling the gaps the last left.
const FILL_BYTES = [1_048_576, 65_536, 4096, 1024, 600, 520];

const SOURCE = `const h = orb.host(1);
${NOOP_COMMAND}
const settlers = [];
for (let i = 0; i < ${PLUGIN_LOG_LINES_MAX}; i++) { new Promise((_, reject) => { settlers.push(reject); }); }
const reason = new Error(${JSON.stringify(MARKER)});
function rejectAll() { for (let i = 0; i < settlers.length; i++) { settlers[i](reason); } }
const lengths = ${JSON.stringify(STRING_LENGTHS)};
const counts = lengths.map((length) => Math.floor(${PHASE_BYTES} / (length + 24)));
const staged = new Array(Math.max(...counts));
const kept = new Array(counts.reduce((sum, count) => sum + Math.ceil(count / ${KEEP_EVERY}), 0));
let keptCount = 0;
const held = [];
// Thin out what is staged, including what a phase that ran out of memory left behind.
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
const fills = ${JSON.stringify(FILL_BYTES)};
const steps = lengths.map((_, index) => () => fragment(index))
  .concat(fills.slice(0, -1).map((size) => () => fill(size)))
  .concat([() => { Promise.resolve().then(rejectAll); fill(fills[fills.length - 1]); }]);
let next = 0;
h.ui.registerCommand({ name: "step", describe: "Next allocation step", onRun: () => { const step = steps[next]; next += 1; step(); } });`;

async function settles(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch {
    return false;
  }
}

test("a guest at the WASM memory wall with queued rejections logs no unread reason and its Worker tears down cleanly", {
  timeout: NATIVE_TIMEOUT_MS,
  tags: ["slow"],
}, async () => {
  const edge = createPluginProcessEdge();
  await using root = await createServerHarness({ pluginSpawn: edge.spawn });
  const guest = await installGuest(root, "near-wall", SOURCE, ["ui.surface"]);
  expect((await guest.enable()).status).toBe("enabled");

  let outOfMemory = 0;
  for (const _ of [...STRING_LENGTHS, ...FILL_BYTES]) {
    if (!(await settles(() => guest.invoke("step")))) {
      outOfMemory += 1;
    }
    // A clean command between steps keeps the crash policy from disabling the guest; at the wall it may fail contained.
    await settles(() => guest.invoke("noop"));
  }
  // The positive control for the wall: every buffer fill ran out of memory.
  expect(outOfMemory).toBeGreaterThanOrEqual(FILL_BYTES.length);

  for (const { level, message } of (await guest.log()).filter((line) => line.level === ERROR)) {
    expect({ level, message }).toEqual({ level, message: expect.stringContaining(`Error: ${MARKER}`) });
  }

  // Teardown at the wall is clean, and the same plugin runs again in a fresh Worker on the same broker.
  await guest.disable();
  expect((await guest.enable()).status).toBe("enabled");
  await expect(guest.invoke("noop")).resolves.toEqual({ toasts: [] });
  expect(edge.children).toHaveLength(1);
});
