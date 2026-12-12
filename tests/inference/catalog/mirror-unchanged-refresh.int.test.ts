// @subject packages/inference/src/catalog/mirror.ts
// A forced refresh that fetches the bytes the readable snapshot already holds publishes nothing: the snapshot is not
// rewritten, so what reads the store is not woken, and the held copy is still seeded. A refresh that fetches different
// bytes writes (the control), and a stored copy past the ceiling is written again. Only an answer whose bytes differ
// from the held one reports a change to the owners who read the mirror.

import { modelCatalogEntrySchema } from "@orb/contracts/inference";
import { MS_PER_DAY, MS_PER_WEEK } from "@orb/kit/time";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { createMirror } from "#inference/catalog/mirror.ts";
import { fetchOpenRouterCatalog } from "#inference/catalog/readers/openrouter.ts";
import { mintCatalogDial } from "#inference/contract/catalog-dial.ts";
import { NO_PROVIDER_SECRETS } from "#inference/contract/sanitize.ts";

const CLOCK = createFrozenClock();

const KEY = "catalog:openrouter";
const BASE_URL = "https://catalog.test/api/v1";
const START = 1_000_000;

function body(rows: readonly Record<string, unknown>[]): typeof fetch {
  return () => Promise.resolve(Response.json({ data: rows }));
}

function row(id: string, prompt: string): Record<string, unknown> {
  return { id, pricing: { prompt, completion: "0.000002" }, architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] } };
}

function harness(): {
  readonly mirror: ReturnType<typeof createMirror<z.infer<typeof modelCatalogEntrySchema>[]>>;
  readonly writes: () => number;
  /** How many times the mirror reported a new answer. */
  readonly revised: () => number;
  readonly advance: (ms: number) => void;
  readonly refresh: (fetchImpl: typeof fetch) => Promise<number>;
} {
  const store = new Map<string, string>();
  let writes = 0;
  let revised = 0;
  let now = START;
  const mirror = createMirror({
    key: KEY,
    schema: z.array(modelCatalogEntrySchema),
    deps: {
      // Each refresh names the host it reads through, on the dial its warm hands it.
      fetch: (): Promise<Response> => Promise.reject(new Error("a refresh dials through its own host")),
      now: () => now,
      snapshotStore: {
        read: (key) => Promise.resolve(store.get(key) ?? null),
        write: (key, value) => {
          writes += 1;
          store.set(key, value);
          return Promise.resolve();
        },
        deletePrefix: () => Promise.resolve(),
      },
      warn: () => undefined,
      onRevised: (key) => {
        expect(key).toBe(KEY);
        revised += 1;
        return Promise.resolve();
      },
    },
  });
  return {
    mirror,
    writes: () => writes,
    revised: () => revised,
    advance: (ms): void => {
      now += ms;
    },
    // `catalogs.refresh` is invalidate, then warm over the live fetch.
    refresh: async (fetchImpl): Promise<number> => {
      mirror.invalidate();
      const warmed = await mirror.warm(
        new AbortController().signal,
        (dial) => fetchOpenRouterCatalog({ now: CLOCK.now, dial: mintCatalogDial(fetchImpl, dial.signal), baseUrl: BASE_URL, warn: () => undefined }),
        NO_PROVIDER_SECRETS,
      );
      return warmed.ok ? warmed.value.length : -1;
    },
  };
}

test("a refresh that fetches the stored bytes writes nothing and still holds the catalog", async () => {
  const held = harness();
  const rows = [row("vendor/a", "0.000001"), row("vendor/b", "0.000003")];

  // The control: the first fetch has no snapshot to equal, so it writes.
  expect(await held.refresh(body(rows))).toBe(2);
  expect(held.writes()).toBe(1);

  held.advance(MS_PER_DAY);
  expect(await held.refresh(body(rows))).toBe(2);
  expect(held.writes()).toBe(1);
  expect(held.revised()).toBe(1);
  expect(held.mirror.get()?.map((entry) => entry.id)).toEqual(["vendor/a", "vendor/b"]);
});

test("a refresh that fetches different bytes writes the new snapshot", async () => {
  const held = harness();
  await held.refresh(body([row("vendor/a", "0.000001")]));

  held.advance(MS_PER_DAY);
  await held.refresh(body([row("vendor/a", "0.000002")]));
  expect(held.writes()).toBe(2);
  expect(held.revised()).toBe(2);
  expect(held.mirror.get()?.[0]?.pricing?.inputPerMTok).toBeCloseTo(2, 9);
});

test("identical bytes are written again once the stored snapshot is past its ceiling", async () => {
  const held = harness();
  const rows = [row("vendor/a", "0.000001")];
  await held.refresh(body(rows));

  held.advance(MS_PER_WEEK);
  await held.refresh(body(rows));
  expect(held.writes()).toBe(2);
  // Written again to renew the stored copy, but the answer is the one held, so no owner is told.
  expect(held.revised()).toBe(1);
});
