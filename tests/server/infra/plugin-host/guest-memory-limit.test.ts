// @subject packages/server/src/infra/plugin-host/sandbox.ts
// A guest's live allocations stop at the QuickJS memory limit whatever their block size. Under Emscripten the engine
// once counted a block past its arena sizes as eight bytes, so a guest holding 1 MiB blocks ran on to the WASM wall
// (vendor/quickjs-emscripten/patches/0004-guest-limit-counts-large-blocks.patch).
import { expect, test } from "@orb/testkit/node";
import { PLUGIN_MEMORY_LIMIT_BYTES } from "#server/infra/plugin-host/budgets.ts";
import { Sandbox } from "#server/infra/plugin-host/sandbox.ts";

// These guests run to their own end; nothing gives up on them.
const NEVER_CANCELLED = new AbortController().signal;

const MEBIBYTE = 1_048_576;

test("a guest holding 1 MiB blocks stops at the guest memory limit, and one block just under the limit still fits", async ({ clock }) => {
  using sandbox = await Sandbox.create({ nowEpochMs: clock.now, nextRandom: () => 0, mintId: () => "guest-memory-limit" });

  const bomb = await sandbox.evalGuest(
    `globalThis.blocks = 0; (() => { const held = []; for (;;) { held.push(new Uint8Array(${MEBIBYTE})); globalThis.blocks += 1; } })()`,
    NEVER_CANCELLED,
  );
  expect(bomb).toMatchObject({ ok: false, error: { name: "InternalError" } });
  const blocks = await sandbox.evalGuest("globalThis.blocks", NEVER_CANCELLED);
  expect(blocks.ok).toBe(true);
  const heldBytes = Number(blocks.value) * MEBIBYTE;
  expect(heldBytes).toBeLessThan(PLUGIN_MEMORY_LIMIT_BYTES);

  // The bomb's blocks went with its frame, and the limit is not tighter than it claims.
  const nearLimit = PLUGIN_MEMORY_LIMIT_BYTES - MEBIBYTE;
  expect(await sandbox.evalGuest(`new Uint8Array(${nearLimit}).length`, NEVER_CANCELLED)).toMatchObject({ ok: true, value: String(nearLimit) });
});
