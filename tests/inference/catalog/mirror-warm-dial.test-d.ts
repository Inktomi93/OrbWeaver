// @subject packages/inference/src/contract/catalog-dial.ts
// @subject packages/inference/src/catalog/mirror.ts
// A warm's read dials only through the dial the mirror hands it, minted on the warm's own cancel: the readers take a
// dial, never a bare signal or fetch; a dial is nominal, so a read cannot pair its fetch with a cancel it was not handed;
// and only the dial's own module can construct one, so a read cannot mint a fresh dial on another cancel. A read shared
// by every caller dials on a cancel no caller holds; the verbs that run it hand out no dial, and the mirrors a warm is
// built over hold none.
import type { ModelCatalogEntry, ModelKind } from "@orb/contracts/inference";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import { expectTypeOf, test } from "vitest";
import { detectServer } from "#inference/catalog/detect.ts";
import { fetchOpenRouterCatalog } from "#inference/catalog/readers/openrouter.ts";
import type { DetectArgs, Mirror } from "#inference/contract/catalog.ts";
import { CatalogDial } from "#inference/contract/catalog-dial.ts";
import type { DetectedServer } from "#inference/contract/runtime.ts";
import type { CatalogMirrors } from "#inference/roles/catalog-mirrors.ts";
import type { SharedCatalogReads } from "#inference/roles/shared-catalog-reads.ts";

declare const detected: Mirror<DetectedServer>;
declare const catalog: Mirror<ModelCatalogEntry[], ModelKind>;
declare const warmSignal: AbortSignal;
declare const otherSignal: AbortSignal;
declare const scheduleTimeout: ScheduleOp;
declare const now: Clock;
declare const secrets: Parameters<Mirror<DetectedServer>["warm"]>[2];

const server: Omit<DetectArgs, "dial"> = { scheduleTimeout, now, baseUrl: "http://box.local", secret: null };

test("a warm reads through the dial it is handed", async () => {
  await detected.warm(warmSignal, async (dial) => ({ complete: await detectServer({ ...server, dial }) }), secrets);
  await catalog.warm(warmSignal, (dial) => fetchOpenRouterCatalog({ dial, now, baseUrl: "http://router.local", warn: () => undefined }), secrets);
  expectTypeOf<Parameters<Parameters<Mirror<DetectedServer>["warm"]>[1]>[0]>().toEqualTypeOf<CatalogDial>();
});

test("a warm cannot dial under a cancel it was not handed", async () => {
  await detected.warm(
    warmSignal,
    // @ts-expect-error a reader takes a dial, never a bare signal and fetch
    async () => ({ complete: await detectServer({ ...server, fetch, signal: otherSignal }) }),
    secrets,
  );
  await catalog.warm(
    warmSignal,
    (dial) =>
      fetchOpenRouterCatalog({
        // @ts-expect-error a dial is nominal: the handed dial's fetch beside another cancel is not a dial
        dial: { fetch: dial.fetch, signal: otherSignal },
        now,
        baseUrl: "http://router.local",
        warn: () => undefined,
      }),
    secrets,
  );
  await catalog.warm(
    warmSignal,
    () =>
      fetchOpenRouterCatalog({
        // @ts-expect-error only the dial's own module mints one: the constructor takes a key no caller holds
        dial: new CatalogDial(fetch, otherSignal),
        now,
        baseUrl: "http://router.local",
        warn: () => undefined,
      }),
    secrets,
  );
  expectTypeOf<DetectArgs>().not.toHaveProperty("signal");
  expectTypeOf<DetectArgs>().not.toHaveProperty("fetch");
});

test("a dial's cancel is read, never replaced", () => {
  const swap = (dial: CatalogDial): void => {
    // @ts-expect-error the signal is the one the dial was minted on
    dial.signal = otherSignal;
  };
  expectTypeOf(swap).toBeFunction();
  expectTypeOf<CatalogDial["signal"]>().toEqualTypeOf<AbortSignal>();
});

test("a warm cannot reach the shared dial: neither the mirrors nor the shared reads hand one out", () => {
  expectTypeOf<CatalogMirrors>().not.toHaveProperty("sharedDial");
  type SharedVerbReturn = { [K in keyof SharedCatalogReads]: ReturnType<SharedCatalogReads[K]> }[keyof SharedCatalogReads];
  expectTypeOf<SharedVerbReturn>().not.toExtend<CatalogDial>();
  expectTypeOf<SharedCatalogReads>().not.toHaveProperty("sharedDial");
});
