// @subject packages/inference/src/catalog/mirror.ts
// The mirror shares one live fetch among a burst of warms, holds a failure for a short while, and never lets a fetch that
// an invalidate or a replaced credential outran re-seed what that change dropped. An amend rewrites the held copy and
// its snapshot in place. Each case drives the real mirror over a scripted snapshot store and a gated fetch.
import { MS_PER_WEEK } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { CACHE_EVENT, CACHE_WARM_OUTCOME, createMirror } from "#inference/catalog/mirror.ts";
import { NO_PROVIDER_SECRETS } from "#inference/contract/sanitize.ts";

const KEY = "catalog:races";
const START = 1_000_000;
/** A failed live fetch is answered from memory for this long. */
const FAILED_HOLD_MS = 10_000;
/** The words the scripted server fails with: the mirror holds them as the failure's reason, whatever else it says. */
const SERVER_DOWN = "the server is down";
/** The warm's own signal, which no case here cancels; the cancelled warm is `tests/inference/catalog/http-warm-abort.int.test.ts`. */
const UNCANCELLED = new AbortController().signal;
const OLD_ROWS = [{ id: "old" }];
const LIVE_ROWS = [{ id: "live" }];

const rowsSchema = z.array(z.object({ id: z.string() }));
type Rows = z.infer<typeof rowsSchema>;

interface Harness {
  readonly mirror: ReturnType<typeof createMirror<Rows>>;
  readonly store: Map<string, string>;
  /** Every span event the mirror named, as `name:outcome-or-nothing`. */
  readonly events: string[];
  readonly revised: string[];
  readonly deletes: string[];
  readonly advance: (ms: number) => void;
  /** Hold the next snapshot write until `release` runs; `started` resolves when the write begins. */
  readonly gateWrites: () => { readonly started: Promise<void>; readonly release: () => void };
  /** Hold the next snapshot read the same way. */
  readonly gateReads: () => { readonly started: Promise<void>; readonly release: () => void };
}

function harness(initial?: Rows): Harness {
  const store = new Map<string, string>(initial === undefined ? [] : [[KEY, JSON.stringify({ fetchedAt: START, value: initial })]]);
  const events: string[] = [];
  const revised: string[] = [];
  const deletes: string[] = [];
  let now = START;
  let writeGate: { readonly started: PromiseWithResolvers<void>; readonly open: PromiseWithResolvers<void> } | null = null;
  let readGate: { readonly started: PromiseWithResolvers<void>; readonly open: PromiseWithResolvers<void> } | null = null;
  const mirror = createMirror<Rows>({
    key: KEY,
    schema: rowsSchema,
    deps: {
      // The case's warms answer from a script and dial nothing.
      fetch: (): Promise<Response> => Promise.reject(new Error("the mirror case dials nothing")),
      now: () => now,
      addSpanEvent: (name, attributes) => {
        const outcome = attributes?.["outcome"];
        events.push(typeof outcome === "string" ? `${name}:${outcome}` : name);
      },
      snapshotStore: {
        read: async (key) => {
          const gate = readGate;
          readGate = null;
          if (gate !== null) {
            gate.started.resolve();
            await gate.open.promise;
          }
          return store.get(key) ?? null;
        },
        write: async (key, value) => {
          if (writeGate !== null) {
            writeGate.started.resolve();
            await writeGate.open.promise;
          }
          store.set(key, value);
        },
        deletePrefix: (prefix) => {
          deletes.push(prefix);
          for (const key of [...store.keys()].filter((stored) => stored.startsWith(prefix))) {
            store.delete(key);
          }
          return Promise.resolve();
        },
      },
      warn: () => undefined,
      onRevised: (key) => {
        revised.push(key);
        return Promise.resolve();
      },
    },
  });
  return {
    mirror,
    store,
    events,
    revised,
    deletes,
    advance: (ms): void => {
      now += ms;
    },
    gateReads: (): { readonly started: Promise<void>; readonly release: () => void } => {
      const gate = { started: Promise.withResolvers<void>(), open: Promise.withResolvers<void>() };
      readGate = gate;
      return {
        started: gate.started.promise,
        release: (): void => {
          gate.open.resolve();
        },
      };
    },
    gateWrites: (): { readonly started: Promise<void>; readonly release: () => void } => {
      const gate = { started: Promise.withResolvers<void>(), open: Promise.withResolvers<void>() };
      writeGate = gate;
      return {
        started: gate.started.promise,
        release: (): void => {
          gate.open.resolve();
        },
      };
    },
  };
}

/** A fetch the case releases by hand, counting how many times the mirror dialed it. */
type Fetched = Promise<{ readonly complete: Rows }>;

function gatedFetch(rows: Rows): { readonly fetch: () => Fetched; readonly dials: () => number; readonly release: () => void } {
  const gate = Promise.withResolvers<void>();
  let dials = 0;
  return {
    fetch: async (): Fetched => {
      dials += 1;
      await gate.promise;
      return { complete: rows };
    },
    dials: (): number => dials,
    release: (): void => gate.resolve(),
  };
}

const complete = (rows: Rows) => (): Fetched => Promise.resolve({ complete: rows });

test("a burst of warms shares one live fetch, and the next warm is a hit that dials nothing", async () => {
  const { mirror, events } = harness();
  const live = gatedFetch(LIVE_ROWS);
  const first = mirror.warm(UNCANCELLED, live.fetch, NO_PROVIDER_SECRETS);
  const second = mirror.warm(UNCANCELLED, live.fetch, NO_PROVIDER_SECRETS);
  live.release();
  expect(await Promise.all([first, second])).toEqual([
    { ok: true, value: LIVE_ROWS },
    { ok: true, value: LIVE_ROWS },
  ]);
  expect(live.dials()).toBe(1);
  expect(events.filter((event) => event === CACHE_EVENT.warmCoalesced)).toHaveLength(1);
  const third = await mirror.warm(UNCANCELLED, live.fetch, NO_PROVIDER_SECRETS);
  expect(third).toEqual({ ok: true, value: LIVE_ROWS });
  expect([live.dials(), events.at(-1)]).toEqual([1, CACHE_EVENT.hit]);
});

test("an invalidate during a live fetch hands the fetched rows to the read that asked and holds and stores nothing", async () => {
  const { mirror, store } = harness();
  const live = gatedFetch(LIVE_ROWS);
  const pending = mirror.warm(UNCANCELLED, live.fetch, NO_PROVIDER_SECRETS);
  mirror.invalidate();
  live.release();
  expect(await pending).toEqual({ ok: true, value: LIVE_ROWS });
  expect([mirror.get(), store.size]).toEqual([null, 0]);
  // The control: the next warm fetches under the new epoch and holds and stores its answer.
  await mirror.warm(UNCANCELLED, complete(LIVE_ROWS), NO_PROVIDER_SECRETS);
  expect([mirror.get(), store.size]).toEqual([LIVE_ROWS, 1]);
});

test("an invalidate while the snapshot write is in flight takes that write back, so a later failed fetch cannot serve it", async () => {
  const { mirror, store, deletes, gateWrites } = harness();
  const write = gateWrites();
  const pending = mirror.warm(UNCANCELLED, complete(LIVE_ROWS), NO_PROVIDER_SECRETS);
  await write.started;
  mirror.invalidate();
  write.release();
  await pending;
  expect([store.size, deletes]).toEqual([0, [KEY]]);
});

test("a complete fetch with no invalidate leaves its snapshot stored and takes nothing back", async () => {
  const { mirror, store, deletes } = harness();
  await mirror.warm(UNCANCELLED, complete(LIVE_ROWS), NO_PROVIDER_SECRETS);
  expect([JSON.parse(store.get(KEY) ?? "null"), deletes]).toEqual([{ fetchedAt: START, value: LIVE_ROWS }, []]);
});

test("a fetch whose credential was replaced is handed back, never held or stored, and says so", async () => {
  const { mirror, store, events } = harness();
  const denied = await mirror.warm(UNCANCELLED, complete(LIVE_ROWS), NO_PROVIDER_SECRETS, () => Promise.resolve(false));
  expect(denied).toEqual({ ok: true, value: LIVE_ROWS });
  expect([mirror.get(), store.size, events.at(-1)]).toEqual([null, 0, `${CACHE_EVENT.warm}:${CACHE_WARM_OUTCOME.superseded}`]);
  // The control: the same fetch under a credential that is still current is held and stored.
  await mirror.warm(UNCANCELLED, complete(LIVE_ROWS), NO_PROVIDER_SECRETS, () => Promise.resolve(true));
  expect([mirror.get(), store.size]).toEqual([LIVE_ROWS, 1]);
});

test("a failed fetch is answered from memory for ten seconds and asked again after", async () => {
  const { mirror, events, advance } = harness();
  let dials = 0;
  const failing = (): Promise<never> => {
    dials += 1;
    return Promise.reject(new Error(SERVER_DOWN));
  };
  const first = await mirror.warm(UNCANCELLED, failing, NO_PROVIDER_SECRETS);
  expect(first).toMatchObject({ ok: false, reason: expect.stringContaining(SERVER_DOWN) });
  expect(await mirror.warm(UNCANCELLED, failing, NO_PROVIDER_SECRETS)).toEqual(first);
  expect([dials, events.at(-1)]).toEqual([1, CACHE_EVENT.warmHeldFailure]);
  advance(FAILED_HOLD_MS + 1);
  await mirror.warm(UNCANCELLED, failing, NO_PROVIDER_SECRETS);
  expect(dials).toBe(2);
});

test("an amend rewrites the held copy and its snapshot in place, keeps the fetch time, and tells the readers", async () => {
  const { mirror, store, revised, advance } = harness();
  await mirror.warm(UNCANCELLED, complete(LIVE_ROWS), NO_PROVIDER_SECRETS);
  advance(1000);
  await mirror.amend((rows) => [...rows, { id: "added" }]);
  expect(mirror.get()).toEqual([...LIVE_ROWS, { id: "added" }]);
  expect(JSON.parse(store.get(KEY) ?? "null")).toEqual({ fetchedAt: START, value: [...LIVE_ROWS, { id: "added" }] });
  // The warm's answer and the amend's are two new answers.
  expect(revised).toEqual([KEY, KEY]);
});

test("an amend that changes nothing writes no snapshot and tells no reader, and one that changes a row does", async () => {
  const { mirror, store, revised } = harness();
  await mirror.warm(UNCANCELLED, complete(LIVE_ROWS), NO_PROVIDER_SECRETS);
  // The store is emptied so a write, even of the same bytes, is seen.
  store.delete(KEY);
  await mirror.amend((rows) => rows.map((row) => ({ ...row })));
  expect([store.size, revised]).toEqual([0, [KEY]]);
  // The control: a changed row is written and announced.
  await mirror.amend((rows) => [...rows, { id: "added" }]);
  expect([store.size, revised]).toEqual([1, [KEY, KEY]]);
});

test("an amend before anything is held changes nothing and writes nothing", async () => {
  const { mirror, store, revised } = harness();
  await mirror.amend(() => [{ id: "ghost" }]);
  expect([mirror.get(), store.size, revised]).toEqual([null, 0, []]);
});

test("an amend that an invalidate outruns takes its own snapshot write back", async () => {
  const { mirror, store, deletes, gateWrites } = harness();
  await mirror.warm(UNCANCELLED, complete(LIVE_ROWS), NO_PROVIDER_SECRETS);
  const write = gateWrites();
  const amended = mirror.amend((rows) => [...rows, { id: "added" }]);
  await write.started;
  mirror.invalidate();
  write.release();
  await amended;
  expect([store.size, deletes]).toEqual([0, [KEY]]);
});

test("a snapshot is served without a dial until an invalidate, and the next warm after one skips it and fetches", async () => {
  const { mirror, advance } = harness(OLD_ROWS);
  let dials = 0;
  const live = (): Fetched => {
    dials += 1;
    return Promise.resolve({ complete: LIVE_ROWS });
  };
  expect(await mirror.warm(UNCANCELLED, live, NO_PROVIDER_SECRETS)).toEqual({ ok: true, value: OLD_ROWS });
  expect(dials).toBe(0);
  mirror.invalidate();
  expect(await mirror.warm(UNCANCELLED, live, NO_PROVIDER_SECRETS)).toEqual({ ok: true, value: LIVE_ROWS });
  expect(dials).toBe(1);
  // A copy past the ceiling is no snapshot: held rows lapse with it.
  advance(MS_PER_WEEK);
  expect(mirror.get()).toBeNull();
});

test("an invalidate while a fetched answer reads the stored snapshot stops the publish: nothing is held or written", async () => {
  const { mirror, store, gateReads } = harness();
  const armed = Promise.withResolvers<ReturnType<typeof gateReads>>();
  const pending = mirror.warm(
    UNCANCELLED,
    (): Fetched => {
      armed.resolve(gateReads());
      return Promise.resolve({ complete: LIVE_ROWS });
    },
    NO_PROVIDER_SECRETS,
  );
  // The warm's own snapshot read is past; the next read is the publish's, and the invalidate lands inside it.
  const gate = await armed.promise;
  await gate.started;
  mirror.invalidate();
  gate.release();
  expect(await pending).toEqual({ ok: true, value: LIVE_ROWS });
  expect([mirror.get(), store.size]).toEqual([null, 0]);
});
