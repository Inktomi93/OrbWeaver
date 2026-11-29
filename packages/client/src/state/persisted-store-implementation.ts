// Shared factory implementation; only the typed production door and private legacy seam may import it.
import { create } from "zustand";
import type { PersistOptions, PersistStorage, StateStorage } from "zustand/middleware";
import { createJSONStorage, devtools, persist, subscribeWithSelector } from "zustand/middleware";
import type { GatedSet, GatedStoreHook } from "./create-gated-store.ts";
import { STORE_DEVTOOLS_ENABLED } from "./create-gated-store.ts";
import { announceDurableLocalWrite, durableLocalKey, durableLocalWritesAllowed, registerDurableLocalStore, withoutPersisting } from "./durable-local.ts";
import { PERSISTED_STORE_PREFIX } from "./durable-local-keys.ts";

const registeredNames = new Set<string>();

export interface PersistedStoreOptions<T, TPersisted extends Partial<T>> {
  /** Bump when the persisted SHAPE changes; `migrate` decides what survives a bump. */
  readonly version: number;
  /** TOTAL sanitizer, run on EVERY rehydrate — not just version bumps. Zustand's `migrate` fires only on
   *  a version MISMATCH, so a same-version blob carrying stale/corrupt ids (e.g. a pre-rollback
   *  `activeSection` a shrunk section registry no longer knows) would otherwise flow through untouched and
   *  brick the app at the registry lookup. We wire this as the always-run `merge` seam so every persisted
   *  store's crash-proof `migrate` also self-heals a poisoned current-version blob (#11 autosave doctrine:
   *  an invalid persisted state is DISCARDED, never trusted, never allowed to crash). MUST be TOTAL:
   *  every unrecognized/older/corrupt persisted shape returns a valid default (never throws). */
  readonly migrate: (persisted: unknown, version: number) => T;
  /** The EXACT keys that persist — transient fields are excluded so they can't resurrect stale. */
  readonly partialize: (state: T) => TPersisted;
  /** Injectable storage (tests pin an in-memory Map). @defaultValue localStorage */
  readonly storage?: StateStorage;
  /** A sibling tab's write to this store's blob updates this tab's persisted fields, and this tab's own writes tell the
   *  siblings. Never set it on a store holding this tab's own position or typing: a sibling's write would move it. */
  readonly followSiblingTabs?: true;
}

/** The storage with every write announced to the sibling tabs under `storeName`. */
function announcingStorage<S>(storage: PersistStorage<S>, storeName: string): PersistStorage<S> {
  return {
    ...storage,
    setItem: (key, value): unknown => {
      const written = storage.setItem(key, value);
      announceDurableLocalWrite(storeName);
      return written;
    },
  };
}

/**
 * Mint a gated, persisted store hook. `name` becomes both the devtools connection label AND the
 * per-user-namespaced localStorage key (`orb:u/<userId>/<name>`, `durable-local.ts`) — unique across all
 * persisted stores (a duplicate THROWS at creation). The initializer's `set` requires the devtools action
 * label at every call.
 */
export function createPersistedStore<T, TPersisted extends Partial<T> = T>(
  name: string,
  initializer: (set: GatedSet<T>, get: () => T) => T,
  options: PersistedStoreOptions<T, TPersisted>,
): GatedStoreHook<T> {
  if (registeredNames.has(name)) {
    throw new Error(
      `createPersistedStore: duplicate store name "${name}" — two stores would clobber one localStorage key. Every persisted store needs a unique name.`,
    );
  }
  registeredNames.add(name);

  const storageKey = durableLocalKey(PERSISTED_STORE_PREFIX, name);
  const follows = options.followSiblingTabs === true;

  const hook = create<T>()(
    devtools(
      subscribeWithSelector(
        persist(
          (set, get): T =>
            initializer(
              ((...args: Parameters<GatedSet<T>>): void => {
                if (durableLocalWritesAllowed()) {
                  (set as GatedSet<T>)(...args);
                }
              }) as GatedSet<T>,
              get,
            ),
          {
            name: storageKey,
            version: options.version,
            migrate: options.migrate,
            // The always-run rehydrate seam. Zustand calls `migrate` ONLY on a version mismatch and `merge`
            // on EVERY rehydrate (version-matched blobs included) — so we run `migrate` here too, over the
            // (possibly already-migrated on a bump) persisted blob, to sanitize a same-version poisoned blob
            // before it reaches the store. `migrate` is TOTAL + idempotent, so the double-pass on a bump is a
            // no-op. We ignore zustand's default shallow-merge-with-current: a persisted store's identity is
            // its migrated persisted slice, and any transient field is (re)seeded by the initializer, not the
            // stale blob. `persisted` is `unknown` (zustand's own type) — `migrate` owns the validation.
            merge: (persisted: unknown, _current: T): T => options.migrate(persisted, options.version),
            partialize: (s): TPersisted => options.partialize(s),
            ...(options.storage === undefined ? {} : { storage: createJSONStorage(() => options.storage as StateStorage) }),
          } satisfies PersistOptions<T, T | TPersisted> & Required<Pick<PersistOptions<T, T | TPersisted>, "version" | "partialize" | "migrate">>,
        ),
      ),
      { name: storageKey, enabled: STORE_DEVTOOLS_ENABLED },
    ),
  );

  // Wrap whatever storage zustand resolved (the injected one, else the browser's), so every write tells the sibling tabs. A
  // browser with storage refused resolves none, so `persist` is absent and the store has nothing to announce.
  const persisting: { readonly persist?: typeof hook.persist } = hook;
  const resolved = persisting.persist?.getOptions().storage;
  if (follows && resolved !== undefined) {
    hook.persist.setOptions({ storage: announcingStorage(resolved, name) });
  }

  // A sibling tab wrote this store's blob: take its persisted fields and leave this tab's transient ones alone. The change is
  // in-memory only, so it neither writes the blob back nor announces itself, which would bounce between the tabs forever.
  async function adoptSiblingWrite(): Promise<void> {
    const { storage: live, name: key } = hook.persist.getOptions();
    const stored = key === undefined ? null : await live?.getItem(key);
    if (stored === null || stored === undefined) {
      return;
    }
    const persisted = options.partialize(options.migrate(stored.state, stored.version ?? options.version));
    withoutPersisting(hook, () => hook.setState(persisted, false, "durable-local/sibling-write"));
  }

  // Enrolment, not a second registry: `durable-local.ts` owns the key scheme, so the rebind at identity
  // resolution reaches every mint without any store knowing an identity exists.
  registerDurableLocalStore({
    prefix: PERSISTED_STORE_PREFIX,
    name,
    api: hook,
    reset: (): void => {
      hook.setState(hook.getInitialState(), true);
    },
    ...(follows ? { adoptSiblingWrite } : {}),
  });

  return hook;
}
