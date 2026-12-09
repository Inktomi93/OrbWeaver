// @subject packages/inference/src/backends/openai-compat/reachability.ts
// The sleep check reads the sleeping state under the key the row's declared pair names. A row that declares none reads
// vLLM's `is_sleeping` and no other key, so a body another server speaks under a different key is never read as asleep
// on the strength of vLLM's spelling.

import type { DeclaredPath } from "@orb/contracts/inference";
import { declaredPathSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createReachabilityProber } from "#inference/backends/openai-compat/reachability.ts";

const CHECK = declaredPathSchema.parse("/status");
const WAKE = declaredPathSchema.parse("/wake");

const noTimer = (): (() => void) => (): void => undefined;

async function asleepWhenReplying(body: Record<string, unknown>, sleepingKey: string | undefined): Promise<boolean> {
  const prober = createReachabilityProber({
    fetch: () => Promise.resolve(Response.json(body)),
    now: () => 0,
    scheduleTimeout: noTimer,
  });
  const sleep: { readonly isSleepingPath: DeclaredPath; readonly wakePath: DeclaredPath; readonly sleepingKey?: string } = {
    isSleepingPath: CHECK,
    wakePath: WAKE,
    ...(sleepingKey === undefined ? {} : { sleepingKey }),
  };
  return await prober.asleep({ baseUrl: "http://8.8.8.8:9999/v1", secret: null, headers: undefined, sleep }, new AbortController().signal);
}

test("a pair that declares a sleeping key reads the reply under that key", async () => {
  expect(await asleepWhenReplying({ ["engine_asleep"]: true }, "engine_asleep")).toBe(true);
  expect(await asleepWhenReplying({ ["engine_asleep"]: false }, "engine_asleep")).toBe(false);
});

test("a declared key is the only key read: vLLM's own spelling beside it does not read asleep", async () => {
  expect(await asleepWhenReplying({ ["is_sleeping"]: true, ["sleeping"]: true }, "engine_asleep")).toBe(false);
});

test("a pair that declares no key reads vLLM's `is_sleeping` and no other key", async () => {
  expect(await asleepWhenReplying({ ["is_sleeping"]: true }, undefined)).toBe(true);
  expect(await asleepWhenReplying({ sleeping: true }, undefined)).toBe(false);
});
