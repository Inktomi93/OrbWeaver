// The catalog MIRROR: an in-memory copy of a persisted snapshot, read synchronously by the resolve path,
// warmed on demand cheapest-first (snapshot → live fetch), single-flighted so a burst of turns shares ONE
// fetch, and BEST-EFFORT by construction — a provider being unreachable never fails a turn; the resolve
// continues on a capability whose window MARKS ITSELF estimated. The TTL (a week) is a very-stale sanity CEILING,
// never a freshness gate: capability flags are stable for far longer than a day, and a TTL shorter than the daily
// refresh would let a restarted process silently lose every advertised capability.
// A PARTIAL fetch (a catalog that lost one of its lists) is handed to the read that asked and never held or
// stored: held, it would read as the whole catalog for the snapshot's week-long life, and the resolve path would
// lose every row of the missing list. The earlier snapshot stays for the next warm.
// A complete fetch is held and stored only while the credential it dialed with is still its key's (`current`). The epoch
// alone cannot see a replaced secret: a replace rotates the key before it invalidates, so a warm that read the old
// secret can start after the invalidate.

import { parseJsonText } from "@orb/kit/json";
import { MS_PER_WEEK } from "@orb/kit/time";
import { z } from "zod";
import { quotedText, scrubbedCause } from "#backends/http";
import { scrubbedReason } from "#backends/wire";
import type { Mirror, MirrorDeps } from "../contract/catalog.ts";
import type { CatalogDial } from "../contract/catalog-dial.ts";
import { mintCatalogDial } from "../contract/catalog-dial.ts";
import type { ProviderScrubSet } from "../contract/errors.ts";
import type { MirrorFetch, MirrorWarm } from "../contract/runtime.ts";
import type { ScrubbedText } from "../contract/scrubbed.ts";

/** How long a failed live fetch is answered from memory. The several resolves of one connection write, or a burst of
 *  turns, then share one wait on a dead server instead of each dialing it again; past it the next warm asks again. */
export const FAILED_WARM_HOLD_MS = 10_000;

/** The span events the mirror adds, one name each. */
export const CACHE_EVENT = {
  hit: "cache.hit",
  miss: "cache.miss",
  warm: "cache.warm",
  warmHeldFailure: "cache.warm.held-failure",
  warmCoalesced: "cache.warm.coalesced",
} as const;

/** How a warm ended, the `outcome` of a {@link CACHE_EVENT.warm} event. */
export const CACHE_WARM_OUTCOME = {
  superseded: "superseded",
  unchanged: "unchanged",
  fetch: "fetch",
  snapshot: "snapshot",
  partial: "partial",
  failed: "failed",
} as const;

const snapshotSchema = z.object({ fetchedAt: z.number(), value: z.unknown() }).strip();

export function createMirror<T, Missing = unknown>(args: {
  readonly key: string;
  readonly schema: z.ZodType<T>;
  readonly deps: MirrorDeps;
}): Mirror<T, Missing> {
  const { key, schema, deps } = args;
  const ttl = MS_PER_WEEK;
  let cache: { readonly at: number; readonly value: T } | null = null;
  let inFlight: Promise<MirrorWarm<T, Missing>> | null = null;
  let failed: { readonly at: number; readonly warm: MirrorWarm<T, Missing> } | null = null;
  let skipSnapshotOnce = false;
  // Bumped by every invalidate. A warm publishes (cache + snapshot) only if the epoch it started under is still
  // current, so a fetch that was in flight when the connection changed cannot re-seed what the invalidate dropped.
  let epoch = 0;

  // The bytes of the last answer held. A snapshot load records its bytes without reporting a change: it is what the
  // process held before, not a new answer.
  let heldBytes: string | null = null;

  const get = (): T | null => (cache !== null && deps.now() - cache.at < ttl ? cache.value : null);
  const seed = async (value: T, at: number, bytes: string): Promise<void> => {
    cache = { at, value };
    if (heldBytes !== bytes) {
      heldBytes = bytes;
      await deps.onRevised(key);
    }
  };

  // The persisted snapshot as the next warm would accept it: parseable (text that is not JSON is no snapshot), readable through the schema and inside the
  // ceiling. `bytes` is the value as stored, so a fetch compares against what is on disk and not against a re-parse.
  const storedSnapshot = async (): Promise<{ readonly fetchedAt: number; readonly bytes: string; readonly value: T } | null> => {
    const raw = await deps.snapshotStore.read(key);
    if (raw === null) {
      return null;
    }
    const parsed = snapshotSchema.safeParse(parseJsonText(raw));
    if (!parsed.success) {
      return null;
    }
    const value = schema.safeParse(parsed.data.value);
    if (!value.success || deps.now() - parsed.data.fetchedAt >= ttl) {
      return null;
    }
    return { fetchedAt: parsed.data.fetchedAt, bytes: JSON.stringify(parsed.data.value), value: value.data };
  };

  const readSnapshot = async (startedAt: number): Promise<boolean> => {
    const stored = await storedSnapshot();
    if (stored === null || epoch !== startedAt) {
      return false;
    }
    cache = { at: stored.fetchedAt, value: stored.value };
    heldBytes ??= stored.bytes;
    return true;
  };

  // Hold a failed or partial answer so a burst shares it, unless an invalidate superseded the warm or its own cancel ended
  // it: a cancel says nothing about the server, so holding it would serve the next caller a failure nobody saw.
  const holdFailure = (warm: MirrorWarm<T, Missing>, startedAt: number, signal: AbortSignal): MirrorWarm<T, Missing> => {
    if (epoch === startedAt && !signal.aborted) {
      failed = { at: deps.now(), warm };
    }
    return warm;
  };

  // A key can carry an endpoint's own URL, so a log line or a span event quotes it scrubbed of the warm's credentials.
  const shownKey = (secrets: ProviderScrubSet): ScrubbedText => quotedText(key, secrets);

  // Hold and store a complete fetch, unless an invalidate superseded the warm that fetched it. A fetch whose bytes
  // equal the readable snapshot already stored is held and never written, so a refresh of an unchanged catalog
  // neither rewrites the snapshot nor wakes what reads the store. The snapshot's own age still bounds this: past
  // the ceiling the stored copy is unreadable, so identical bytes are written again.
  const publish = async (
    value: T,
    startedAt: number,
    current: (() => Promise<boolean>) | undefined,
    secrets: ProviderScrubSet,
  ): Promise<MirrorWarm<T, Missing>> => {
    if (epoch !== startedAt) {
      return { ok: true, value };
    }
    // Every later step re-reads the epoch, so a replace that rotates after this read is caught by its invalidate.
    if (current !== undefined && !(await current())) {
      deps.addSpanEvent?.(CACHE_EVENT.warm, { cache: shownKey(secrets), outcome: CACHE_WARM_OUTCOME.superseded });
      return { ok: true, value };
    }
    const at = deps.now();
    const stored = await storedSnapshot();
    if (epoch !== startedAt) {
      return { ok: true, value };
    }
    const bytes = JSON.stringify(value);
    await seed(value, at, bytes);
    if (stored?.bytes === bytes) {
      deps.addSpanEvent?.(CACHE_EVENT.warm, { cache: shownKey(secrets), outcome: CACHE_WARM_OUTCOME.unchanged });
      return { ok: true, value };
    }
    await deps.snapshotStore.write(key, JSON.stringify({ fetchedAt: at, value }));
    if (epoch !== startedAt) {
      // Invalidated while the write was in flight: the invalidation's snapshot delete may have run first, so
      // this write would outlive it and a later failed fetch would serve it. Take our own write back.
      await deps.snapshotStore.deletePrefix(key);
      return { ok: true, value };
    }
    deps.addSpanEvent?.(CACHE_EVENT.warm, { cache: shownKey(secrets), outcome: CACHE_WARM_OUTCOME.fetch });
    return { ok: true, value };
  };

  const warmOnce = async (
    signal: AbortSignal,
    fetch: (dial: CatalogDial) => Promise<MirrorFetch<T, Missing>>,
    secrets: ProviderScrubSet,
    current: (() => Promise<boolean>) | undefined,
  ): Promise<MirrorWarm<T, Missing>> => {
    const startedAt = epoch;
    // A failure is warned and returned as `{ ok: false, reason }`, never thrown: the model-list read reports `listed: false`
    // and the resolve degrades on it; `failed` holds it so a burst shares it.
    try {
      const readSnapshotFirst = !skipSnapshotOnce;
      skipSnapshotOnce = false;
      const snapshot = readSnapshotFirst && (await readSnapshot(startedAt)) ? get() : null;
      if (snapshot !== null) {
        deps.addSpanEvent?.(CACHE_EVENT.warm, { cache: shownKey(secrets), outcome: CACHE_WARM_OUTCOME.snapshot });
        return { ok: true, value: snapshot };
      }
      const fetched = await fetch(mintCatalogDial(deps.fetch, signal));
      if ("complete" in fetched) {
        return await publish(fetched.complete, startedAt, current, secrets);
      }
      deps.addSpanEvent?.(CACHE_EVENT.warm, { cache: shownKey(secrets), outcome: CACHE_WARM_OUTCOME.partial });
      const reason = scrubbedReason(fetched.reason, secrets);
      deps.warn(
        { cache: shownKey(secrets), reason },
        "inference: catalog warm answered part of its lists — served to the read that asked, never held or stored",
      );
      return holdFailure({ ok: false, reason, partial: fetched.partial, missing: fetched.missing }, startedAt, signal);
    } catch (err) {
      deps.addSpanEvent?.(CACHE_EVENT.warm, { cache: shownKey(secrets), outcome: CACHE_WARM_OUTCOME.failed });
      deps.warn(
        { cache: shownKey(secrets), err: scrubbedCause(err, secrets) },
        "inference: catalog cold-warm failed — capability degrades to the marked-estimated fallback",
      );
      return holdFailure({ ok: false, reason: scrubbedReason(err, secrets), partial: null, missing: [] }, startedAt, signal);
    }
  };

  const amend = async (update: (value: T) => T): Promise<void> => {
    const held = cache;
    if (held === null || get() === null) {
      return;
    }
    const startedAt = epoch;
    const value = update(held.value);
    const bytes = JSON.stringify(value);
    // An amend that changes no byte leaves the held copy, the snapshot and its readers alone, as `publish` does.
    if (bytes === heldBytes) {
      return;
    }
    await seed(value, held.at, bytes);
    await deps.snapshotStore.write(key, JSON.stringify({ fetchedAt: held.at, value }));
    if (epoch !== startedAt) {
      await deps.snapshotStore.deletePrefix(key);
    }
  };

  const hydrate = async (): Promise<T | null> => {
    // An invalidated mirror's next warm skips the snapshot, so its facts are not held until that warm fetches.
    if (get() !== null || skipSnapshotOnce) {
      return get();
    }
    return (await readSnapshot(epoch)) ? get() : null;
  };

  return {
    key,
    get,
    hydrate,
    amend,
    invalidate: (): void => {
      cache = null;
      failed = null;
      skipSnapshotOnce = true;
      epoch += 1;
      // The next warm must fetch under the new epoch, not coalesce onto a warm that will not publish.
      inFlight = null;
    },
    warm: async (signal, fetch, secrets, current): Promise<MirrorWarm<T, Missing>> => {
      const hit = get();
      if (hit !== null) {
        deps.addSpanEvent?.(CACHE_EVENT.hit, { cache: shownKey(secrets) });
        return { ok: true, value: hit };
      }
      if (failed !== null && deps.now() - failed.at < FAILED_WARM_HOLD_MS) {
        deps.addSpanEvent?.(CACHE_EVENT.warmHeldFailure, { cache: shownKey(secrets) });
        return failed.warm;
      }
      deps.addSpanEvent?.(CACHE_EVENT.miss, { cache: shownKey(secrets) });
      if (inFlight !== null) {
        deps.addSpanEvent?.(CACHE_EVENT.warmCoalesced, { cache: shownKey(secrets) });
        return await inFlight;
      }
      const run: Promise<MirrorWarm<T, Missing>> = warmOnce(signal, fetch, secrets, current).finally(() => {
        if (inFlight === run) {
          inFlight = null;
        }
      });
      inFlight = run;
      return await run;
    },
  };
}
