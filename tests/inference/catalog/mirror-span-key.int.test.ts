// @subject packages/inference/src/catalog/mirror.ts
// A mirror's key can carry its endpoint's URL, and some proxies take the connection's key in the URL path. Every span
// event the mirror annotates names the key scrubbed of the warm's credentials, as its log lines do, because span events
// reach the trace ring and the debug trace route. The real mirror runs over a scripted snapshot store and fetch.
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { CACHE_EVENT, createMirror } from "#inference/catalog/mirror.ts";
import { resolvedScrubSet } from "#inference/contract/sanitize.ts";

const KEY_IN_PATH = "orchard-lantern-quill";
const KEY = `catalog:https://proxy.example/${KEY_IN_PATH}/v1`;
const UNCANCELLED = new AbortController().signal;
const ROWS = [{ id: "live" }];

const rowsSchema = z.array(z.object({ id: z.string() }));
type Rows = z.infer<typeof rowsSchema>;

test("each span event of a warm, a hit and a failure names the cache key without the credential its URL carries", async () => {
  const events: { readonly name: string; readonly cache: unknown }[] = [];
  const store = new Map<string, string>();
  const mirror = createMirror<Rows>({
    key: KEY,
    schema: rowsSchema,
    deps: {
      fetch: (): Promise<Response> => Promise.reject(new Error("the mirror case dials nothing")),
      now: () => 0,
      addSpanEvent: (name, attributes) => {
        events.push({ name, cache: attributes["cache"] });
      },
      snapshotStore: {
        read: (key) => Promise.resolve(store.get(key) ?? null),
        write: (key, value) => {
          store.set(key, value);
          return Promise.resolve();
        },
        deletePrefix: () => Promise.resolve(),
      },
      warn: () => undefined,
      onRevised: () => Promise.resolve(),
    },
  });
  const secrets = resolvedScrubSet({ credential: { secret: KEY_IN_PATH }, transport: null });

  await mirror.warm(UNCANCELLED, () => Promise.resolve({ complete: ROWS }), secrets);
  await mirror.warm(UNCANCELLED, () => Promise.resolve({ complete: ROWS }), secrets);
  mirror.invalidate();
  await mirror.warm(UNCANCELLED, () => Promise.reject(new Error("the server is down")), secrets);

  expect(events.map(({ name }) => name)).toEqual([CACHE_EVENT.miss, CACHE_EVENT.warm, CACHE_EVENT.hit, CACHE_EVENT.miss, CACHE_EVENT.warm]);
  for (const { cache } of events) {
    expect(cache).toEqual(expect.stringContaining("https://proxy.example/"));
    expect(cache).not.toEqual(expect.stringContaining(KEY_IN_PATH));
  }
});
