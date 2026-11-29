// A guest that drives its Worker's WASM memory to the wall: what the host runs there fails contained, no log line is
// read from a failed allocation, a host result with no room to cross is dropped, and the realm lives on in the same
// Worker. The guest keeps one string per arena of each small size class, so the arenas stay mapped while its live
// accounting drops, then fills what is left with buffers; each step ends in an out-of-memory no guest can catch. Each
// step first takes some room in a local array, which the engine frees as the step's frame unwinds from that
// out-of-memory, so the clean command after it can enter and the crash policy never disables the guest. Before the fix
// a failed handle allocation read address 0 as a value and leaked its reference, so the log showed garbage reasons and
// JS_FreeRuntime aborted the Worker at teardown; and a host result parsed at the wall threw out of the membrane's
// settle chain and ended the Worker. `rejection-tracker.test.ts` holds the tracker's own count at the wall.
// @subject packages/server/src/infra/plugin-host/rejection-tracker.ts
// @subject packages/server/src/infra/plugin-host/sandbox.ts
// @subject packages/server/src/infra/plugin-host/membrane.ts

import type { PluginCapability, PluginLogLevel } from "@orb/contracts/plugin";
import { PLUGIN_KV_VALUE_MAX_BYTES, PLUGIN_LOG_LINES_MAX } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { PLUGIN_MEMORY_LIMIT_BYTES } from "#server/infra/plugin-host/budgets.ts";
import { BASE_GRANTS, createPluginProcessEdge, installGuest, NATIVE_TIMEOUT_MS, NOOP_COMMAND } from "./process-runtime.fixtures.ts";

const MARKER = "near-wall-marker";
const ERROR: PluginLogLevel = "error";
// One string length per small arena size class, each phase holding an eighth of the guest limit at once.
const STRING_LENGTHS = [8, 16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96];
const PHASE_BYTES = PLUGIN_MEMORY_LIMIT_BYTES / 8;
// Every arena of these classes holds more blocks than this, so keeping one string in this many keeps each arena mapped.
const KEEP_EVERY = 16;
// Buffer sizes from a mebibyte down to just past the arena's largest small block, each filling the gaps the last left.
const FILL_BYTES = [1_048_576, 65_536, 4096, 1024, 600, 520];
// Fills that stop with every hole smaller than half a stored value's cap, then a value larger than any of those holes:
// the many smaller holes still serve the host's small allocations, and only the value's text has no room to cross.
const HOLE_FILL_BYTES = [1_048_576, 65_536, PLUGIN_KV_VALUE_MAX_BYTES / 2];
const STORED_CHARS = (PLUGIN_KV_VALUE_MAX_BYTES * 3) / 4;
const STORED_KEY = "stored";
// Held buffers go in arrays of this length, so a full heap never leaves a hole larger than one array's growth.
const HELD_CHUNK = 1024;
// The room a step frees as it unwinds, in blocks past the arena sizes so the host's own allocations can use them.
const ROOM_BYTES = 1024;
const ROOM_BLOCKS = 64;
// Enough for the next command to enter, far less than the tracker's copies of every rejection take.
const ENTRY_ROOM_BLOCKS = 2;

interface WallSteps {
  readonly fills: readonly number[];
  // Runs at the start of the last step, before its room is taken.
  readonly lastStep: string;
  // The room the last step frees as it unwinds, each block kept apart from the next so their holes stay small.
  readonly lastRoomBlocks: number;
}

function wallSource(prelude: string, { fills, lastStep, lastRoomBlocks }: WallSteps): string {
  return `const h = orb.host(1);
${NOOP_COMMAND}
const held = [];
let chunk = [];
function hold(value) {
  if (chunk.length === ${HELD_CHUNK}) { held.push(chunk); chunk = []; }
  chunk.push(value);
}
function takeRoom(count, apart) {
  const room = [];
  for (let i = 0; i < count; i++) {
    room.push(new Uint8Array(${ROOM_BYTES}));
    if (apart) { hold(new Uint8Array(${ROOM_BYTES})); }
  }
  return room;
}
${prelude}
const lengths = ${JSON.stringify(STRING_LENGTHS)};
const counts = lengths.map((length) => Math.floor(${PHASE_BYTES} / (length + 24)));
const staged = new Array(Math.max(...counts));
const kept = new Array(counts.reduce((sum, count) => sum + Math.ceil(count / ${KEEP_EVERY}), 0));
let keptCount = 0;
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
function fill(size) { for (;;) { hold(new Uint8Array(size)); } }
const fills = ${JSON.stringify(fills)};
const work = lengths.map((_, index) => () => fragment(index)).concat(fills.map((size) => () => fill(size)));
let next = 0;
h.ui.registerCommand({ name: "step", describe: "Next allocation step", onRun: () => {
  const last = next === work.length - 1;
  const step = work[next];
  next += 1;
  if (last) { ${lastStep} }
  const room = last ? takeRoom(${lastRoomBlocks}, true) : takeRoom(${ROOM_BLOCKS}, false);
  step();
  return room.length;
} });
h.ui.registerCommand({ name: "same_realm", describe: "Fails in any realm but the one that ran every step", onRun: () => {
  if (next !== work.length) { throw new Error("a fresh realm"); }
} });`;
}

// The last step's job runs in the next command's pump with only that command's entry room free, so the tracker's copies
// find the heap full; it frees the spares after the rejections, so their report has room to read the reasons.
const REJECTIONS_SOURCE = wallSource(
  `const settlers = [];
for (let i = 0; i < ${PLUGIN_LOG_LINES_MAX}; i++) { new Promise((_, reject) => { settlers.push(reject); }); }
const reason = new Error(${JSON.stringify(MARKER)});
let spares = [];`,
  {
    fills: FILL_BYTES,
    lastStep: `Promise.resolve().then(() => { for (let i = 0; i < settlers.length; i++) { settlers[i](reason); } spares = []; });
  spares = takeRoom(${ROOM_BLOCKS}, true);`,
    lastRoomBlocks: ENTRY_ROOM_BLOCKS,
  },
);

// The read's result lands after the last step, in a heap whose largest hole is far smaller than its text.
const HOST_RESULT_SOURCE = wallSource(
  `h.ui.registerCommand({ name: "store", describe: "Store a large value", onRun: () => h.storage.set(${JSON.stringify(STORED_KEY)}, "x".repeat(${STORED_CHARS})) });`,
  { fills: HOLE_FILL_BYTES, lastStep: `h.storage.get(${JSON.stringify(STORED_KEY)});`, lastRoomBlocks: ROOM_BLOCKS },
);

type Guest = Awaited<ReturnType<typeof installGuest>>;

async function settles(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch {
    return false;
  }
}

interface WallCase {
  readonly source: string;
  readonly fills: readonly number[];
  readonly capabilities: readonly PluginCapability[];
  readonly beforeWall?: (guest: Guest) => Promise<void>;
  readonly atWall?: (guest: Guest) => Promise<void>;
}

async function wallCase({ source, fills, capabilities, beforeWall, atWall }: WallCase): Promise<void> {
  const edge = createPluginProcessEdge();
  await using root = await createServerHarness({ pluginSpawn: edge.spawn });
  const guest = await installGuest(root, "near-wall", source, capabilities);
  expect((await guest.enable()).status).toBe("enabled");
  await beforeWall?.(guest);

  let outOfMemory = 0;
  for (let step = 0; step < STRING_LENGTHS.length + fills.length; step += 1) {
    if (!(await settles(() => guest.invoke("step")))) {
      outOfMemory += 1;
    }
    await expect(guest.invoke("noop")).resolves.toEqual({ toasts: [] });
  }
  // The positive control for the wall: every buffer fill ran out of memory.
  expect(outOfMemory).toBeGreaterThanOrEqual(fills.length);
  // The realm that reached the wall is still the one that answers.
  await expect(guest.invoke("same_realm")).resolves.toEqual({ toasts: [] });
  await atWall?.(guest);

  // Teardown at the wall is clean, and the same plugin runs again in a fresh Worker on the same broker.
  await guest.disable();
  expect((await guest.enable()).status).toBe("enabled");
  await expect(guest.invoke("noop")).resolves.toEqual({ toasts: [] });
  expect(edge.children).toHaveLength(1);
}

test("a guest at the WASM memory wall with queued rejections logs only their own reasons and its Worker tears down cleanly", {
  timeout: NATIVE_TIMEOUT_MS,
  tags: ["slow"],
}, async () => {
  await wallCase({
    source: REJECTIONS_SOURCE,
    fills: FILL_BYTES,
    capabilities: ["ui.surface"],
    atWall: async (guest) => {
      const errors = (await guest.log()).filter((line) => line.level === ERROR);
      // The rejections reach the log, and each one carries the guest's own reason, never bytes read from address 0.
      expect(errors.length).toBeGreaterThan(0);
      for (const { level, message } of errors) {
        expect({ level, message }).toEqual({ level, message: expect.stringContaining(`Error: ${MARKER}`) });
      }
    },
  });
});

test("a host result with no room to cross at the WASM memory wall is dropped, and the realm lives on in its Worker", {
  timeout: NATIVE_TIMEOUT_MS,
  tags: ["slow"],
}, async () => {
  await wallCase({
    source: HOST_RESULT_SOURCE,
    fills: HOLE_FILL_BYTES,
    capabilities: BASE_GRANTS,
    beforeWall: async (guest) => {
      await guest.invoke("store");
      expect(await guest.read(STORED_KEY)).toBe("x".repeat(STORED_CHARS));
    },
  });
});
