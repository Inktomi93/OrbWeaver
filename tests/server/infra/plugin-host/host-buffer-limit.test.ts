// @subject packages/server/src/infra/plugin-host/module.ts
// A buffer the host hands the guest is fixed-length. Its memory comes from the module's libc, outside the runtime's
// accounting, so a guest that could grow it with `transfer` would hold more than the guest memory limit allows
// (vendor/quickjs-emscripten/patches/0001-quickjs-ng-0.18-engine-api.patch). No production path hands a guest a buffer
// today, so the test is the host: it makes the buffer on a raw context of the production module.
import { expect, test } from "@orb/testkit/node";
import { PLUGIN_MEMORY_LIMIT_BYTES } from "#server/infra/plugin-host/budgets.ts";
import { getPluginQuickJS } from "#server/infra/plugin-host/module.ts";

const HOST_BUFFER_BYTES = 1024;
const MEBIBYTE = 1_048_576;
// Past the guest limit and inside the module's memory, so only the limit's accounting decides.
const PAST_THE_LIMIT_BYTES = PLUGIN_MEMORY_LIMIT_BYTES + 4 * MEBIBYTE;

// What a guest expression evaluates to, as a string, or the error's name when it throws. A refusal at the memory limit
// is not one a guest can catch, so the error is read from the evaluation's result.
async function guestOutcome(expression: string): Promise<string> {
  const quickjs = await getPluginQuickJS();
  const ctx = quickjs.newContext();
  try {
    ctx.runtime.setMemoryLimit(PLUGIN_MEMORY_LIMIT_BYTES);
    using hostBuffer = ctx.newArrayBuffer(new ArrayBuffer(HOST_BUFFER_BYTES));
    ctx.setProp(ctx.global, "hostBuffer", hostBuffer);
    using result = ctx.evalCode(`String(${expression})`);
    if (result.error !== undefined) {
      using name = ctx.getProp(result.error, "name");
      return ctx.getString(name);
    }
    return ctx.getString(result.value);
  } finally {
    ctx.dispose();
  }
}

test("a guest cannot grow a host-made buffer past the guest memory limit", async () => {
  // The limit is what refuses a buffer of that size the guest makes itself.
  expect(await guestOutcome(`new ArrayBuffer(${PAST_THE_LIMIT_BYTES}).byteLength`)).toBe("InternalError");
  expect(await guestOutcome(`hostBuffer.transfer(${PAST_THE_LIMIT_BYTES}).byteLength`)).toBe("InternalError");
  // A transfer that keeps the length moves the same memory and still works.
  expect(await guestOutcome("hostBuffer.transfer().byteLength")).toBe(String(HOST_BUFFER_BYTES));
});
