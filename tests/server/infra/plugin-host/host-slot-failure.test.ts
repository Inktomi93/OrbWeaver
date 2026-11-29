// @subject packages/server/src/infra/plugin-host/module.ts
// A call whose result slot finds no WASM memory throws QuickJSHostAllocationFailed, whatever bytes sit at address 0.
// The wrapper once read the NULL slot as a value to ask whether it was an exception, so the answer came from address 0;
// it was right only while those bytes stayed zero
// (vendor/quickjs-emscripten/patches/0005-heap-slot-failure-holds-no-reference.patch).
import { expect, test } from "@orb/testkit/node";
import type { QuickJSContext, QuickJSHandle } from "quickjs-emscripten-core";
import { errors } from "quickjs-emscripten-core";
import { getPluginQuickJS } from "#server/infra/plugin-host/module.ts";

// Buffers that take the WASM memory to its maximum, then down to just past the arena's largest small block.
const FILL_BYTES = [1_048_576, 4096, 520];
// A buffer the call hands back as its only reference, so the failed result slot frees it, and with it room for a slot.
const RETURNED_BYTES = 2048;
// Far more slots than the wall leaves free, so the take ends by running out.
const SLOTS_TAKEN_MAX = 65_536;
// An exception value under the build's NaN boxing: tag 6 (JS_TAG_EXCEPTION) in the high word, little-endian.
const EXCEPTION_BYTES = [0, 0, 0, 0, 6, 0, 0, 0];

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

function call(ctx: QuickJSContext, fn: QuickJSHandle, arg: QuickJSHandle): boolean {
  try {
    using outcome = ctx.callFunction(fn, ctx.undefined, arg);
    return outcome.error === undefined;
  } catch (error) {
    if (error instanceof errors.QuickJSHostAllocationFailed) {
      return false;
    }
    throw error;
  }
}

test("a call whose result slot finds no memory throws, even with an exception's bytes at address 0", async () => {
  const quickjs = await getPluginQuickJS();
  // No guest limit: the buffers alone take the WASM memory to its maximum.
  const ctx = quickjs.newContext();
  ctx
    .evalCode(`globalThis.held = [];
globalThis.fill = (size) => { for (;;) { held.push(new Uint8Array(size)); } };
const box = [new Uint8Array(${RETURNED_BYTES})];
globalThis.handOver = () => box.pop();`)
    .dispose();
  const fill = ctx.getProp(ctx.global, "fill");
  const handOver = ctx.getProp(ctx.global, "handOver");
  const sizes = FILL_BYTES.map((size) => ctx.newNumber(size));
  let outOfMemory = 0;
  for (const size of sizes) {
    outOfMemory += call(ctx, fill, size) ? 0 : 1;
  }
  const filler: QuickJSHandle[] = [];
  while (filler.length < SLOTS_TAKEN_MAX && !outOfHostRoom(() => filler.push(ctx.newNumber(0)))) {
    // Each pass took one more slot.
  }
  // The positive controls for the wall: every fill ran out, and the host took every slot left.
  expect(outOfMemory).toBe(FILL_BYTES.length);
  expect(filler.length).toBeGreaterThan(0);
  expect(filler.length).toBeLessThan(SLOTS_TAKEN_MAX);

  const low = new Uint8Array(quickjs.getWasmMemory().buffer, 0, EXCEPTION_BYTES.length);
  const saved = low.slice();
  low.set(EXCEPTION_BYTES);
  try {
    expect(() => ctx.callFunction(handOver, ctx.undefined)).toThrow(errors.QuickJSHostAllocationFailed);
  } finally {
    low.set(saved);
  }

  for (const handle of [...filler, ...sizes, fill, handOver]) {
    handle.dispose();
  }
  expect(() => {
    ctx.dispose();
  }).not.toThrow();
});
