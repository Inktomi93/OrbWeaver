// The draft store's shape, apart from its implementation, which only the factory door may import
// (policy `client-persisted-draft-implementation`).

/** A draft store is keyed by the id of the entity its form edits, so each store names that brand as `TKey`. */
export interface EntityDraftStore<TInput, TKey extends string> {
  /** Reactive read — returns the frozen `EMPTY` (stable ref) when no draft exists. Unwraps the envelope
   *  to `values`; does NOT baseline-gate (a live reactive observer, not the mount-seed gate). */
  readonly useDraft: (id: TKey) => Readonly<Partial<TInput>>;
  readonly useHasDraft: (id: TKey) => boolean;
  /** Reactive: the ids among `ids`, in order, that hold a draft passing the model validator. A list that numbers
   *  or counts its drafted rows reads this, so it follows every set and clear. */
  readonly useDraftedIds: (ids: readonly TKey[]) => readonly TKey[];
  /**
   * Non-hook read for factory seeding (the autosave form seeds draft-over-server at mount). Returns the
   * draft ONLY when it validates against the model AND its stamped baseline matches `baselineHash`; a
   * stale/unverifiable draft is DISCARDED (its dead slot cleared) and `undefined` returned.
   */
  readonly readDraft: (id: TKey, baselineHash?: string) => Readonly<Partial<TInput>> | undefined;
  /** Read provenance only, without clearing/restamping or claiming freshness against a server row. */
  readonly readDraftBaseline: (id: TKey) => string | undefined;
  /** Shallow-merge a patch into the id's draft, stamping the current schema version + `baselineHash`. */
  readonly setDraft: (id: TKey, patch: Partial<TInput>, baselineHash?: string) => void;
  readonly clearDraft: (id: TKey) => void;
  readonly hasDraft: (id: TKey) => boolean;
}
