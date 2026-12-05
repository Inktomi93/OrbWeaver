// The production draft door admits only canonical device-local names.
import type { DeviceLocalStoreName } from "./device-local-registry.ts";
import type { EntityDraftStoreConfig as RawConfig, EntityDraftStore as RawStore } from "./entity-draft-store-implementation.ts";
import { createEntityDraftStore as implementation } from "./entity-draft-store-implementation.ts";
export type EntityDraftStoreConfig<TInput> = Omit<RawConfig<TInput>, "name"> & { readonly name: DeviceLocalStoreName };

/** Mint a classified draft store; raw fixture names remain private to the legacy test seam. */
export const createEntityDraftStore: <TInput, TKey extends string>(config: EntityDraftStoreConfig<TInput>) => RawStore<TInput, TKey> = implementation;

/** The store the factory mints; the implementation stays behind this door (policy `client-persisted-draft-implementation`). */
export type EntityDraftStore<TInput, TKey extends string> = ReturnType<typeof createEntityDraftStore<TInput, TKey>>;
