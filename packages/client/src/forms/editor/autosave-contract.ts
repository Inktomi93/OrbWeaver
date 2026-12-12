// Browser/editor contract for createAutosaveEntityForm; composes state-owned draft types and the pure autosave lifecycle.

import type { ReactNode } from "react";
import type { EntityDraftStore } from "#state";
import type { AutosaveSaveState } from "../create-autosave-entity-form-model.ts";
import type { AppFormInstance, AppFormOptions } from "./use-app-form.ts";

/** The AppForm surface the session hands its body, `reset` type-removed (calling it re-baselines defaults,
 *  which on a live autosave draft is the isDirty loop). */
export type AutosaveForm<TValues extends object> = Omit<AppFormInstance<TValues>, "reset">;

/** The per-render surface a boundary hands its render-prop body. One session = one entity epoch. */
export interface AutosaveSession<TValues extends object> {
  /** The widened AppForm surface (same as the old factory's), minus `reset` at the type level. */
  readonly form: AutosaveForm<TValues>;
  /** The DISPLAYED save lifecycle for `AutosaveStatus`, per SESSION (resets on entity switch / reseed). It
   *  is a FOLD, not the raw driver state (`foldSaveState` in the pure autosave model owns the order): an invalid form
   *  reads `blocked`, because the driver is holding that write and a status line saying "Saved" over it is
   *  simply false; a declared read-only mount that is somehow dirty reads `blocked` at the same seam; and a
   *  form carrying an edit the driver has not written yet reads `saving`, never "Saved" (side-eye #81 P0 —
   *  the whole debounce window used to claim success over text that lived only in the box). A consumer
   *  renders this verbatim: there is no per-surface dirty fold to remember, and none to forget. */
  readonly saveState: AutosaveSaveState;
  /** The session seeded a surviving draft that differs from the server values, and no save has confirmed it yet.
   *  The clean server echo is held off while this is true, so a surface that says "Saved" over it would be false. */
  readonly restored: boolean;
  /** What `AutosaveStatus` renders: `saveState`, except a restored draft that no save has confirmed reads `restored`
   *  instead of `saved`. The one fold every editor status line takes, so none re-derives it. */
  readonly status: AutosaveSaveState | "restored";
  /** Explicit user retry (the AutosaveStatus affordance) — submits the current values unconditionally. */
  readonly retrySave: () => void;
  /**
   * The ONE reset path (§5): tear the session down WITHOUT the teardown flush and remount seeded from
   * `next` (a mutation-response row or a contract default — NEVER a post-invalidation cache read, which
   * races the refetch). Discard-flagged so the pre-reseed edit is dropped, not written back.
   */
  readonly reseed: (next: TValues) => void;
}

/** What the session tells a seam beside the values it is to store. */
interface AutosaveSeam<TValues extends object> {
  /** The values last stored when this save began. A seam that writes field by field sends only the fields that differ
   *  from these, so a field another writer changed meanwhile is not sent back with the form's older value. */
  readonly saved: TValues;
  /**
   * Report the values now stored, before the save resolves, when only part of the snapshot was stored.
   *
   * @remarks A seam that gates its write (a confirm the user can cancel, a check the server can refuse) may store only
   * part of the snapshot. The session baselines on the reported values, not on the snapshot, and puts each declined field
   * back unless the user changed it since, so a declined edit is neither shown as saved nor sent again by the teardown
   * flush. A seam that stores the whole snapshot never calls it.
   */
  readonly stored: (persisted: TValues) => void;
}

/** The persistence seam: store `values`. */
export type AutosaveSave<TValues extends object> = (values: TValues, seam: AutosaveSeam<TValues>) => Promise<unknown>;

/** Everything a mint config carries EXCEPT the persistence seam — the seam decides the arm (below). */
interface AutosaveEntityBoundaryConfigBase<TValues extends object, TKey extends string = string> {
  readonly defaultValues: TValues;
  /** Exclude draft-local metadata from saved truth, equality and baseline identity. */
  readonly canonicalValues?: (values: TValues) => object;
  /** Admit a seed or replacement. Previous values exist only for an accepted clean external rebase. */
  readonly admitValues?: (values: TValues, previousAdmitted: TValues | undefined) => TValues;
  /** The crash-survival mirror. Omit only for genuinely ephemeral panels. */
  readonly draft?: EntityDraftStore<TValues, TKey>;
  /** @defaultValue 500 */
  readonly debounceMs?: number;
  readonly options?: Partial<Omit<AppFormOptions<TValues>, "defaultValues" | "onSubmit">>;
}

/** A config that carries the persistence seam at MINT time — the per-instance `save` prop is then an
 *  optional OVERRIDE (it still wins). */
export interface AutosaveEntityBoundaryConfigWithSave<TValues extends object, TKey extends string = string>
  extends AutosaveEntityBoundaryConfigBase<TValues, TKey> {
  /** Persist the values (fire-and-forget from the save driver). */
  readonly save: AutosaveSave<TValues>;
}

/** A config that does NOT carry the seam — the overwhelmingly common shape, because a module-scope
 *  factory can't reach the runtime tRPC client. The returned boundary then REQUIRES a declared arm. */
export interface AutosaveEntityBoundaryConfigWithoutSave<TValues extends object, TKey extends string = string>
  extends AutosaveEntityBoundaryConfigBase<TValues, TKey> {
  readonly save?: never;
}

/** The mint config, either arm. Its `save` PRESENCE decides the returned boundary's props (the overloads
 *  on `createAutosaveEntityForm`), which is how "the seam is declared exactly once" became a compile fact. */
export type AutosaveEntityBoundaryConfig<TValues extends object, TKey extends string = string> =
  | AutosaveEntityBoundaryConfigWithSave<TValues, TKey>
  | AutosaveEntityBoundaryConfigWithoutSave<TValues, TKey>;

interface AutosaveBoundaryPropsBase<TValues extends object, TKey extends string = string> {
  /** The entity under edit — keys the Session; a change is a full teardown/remount seeded from server. */
  readonly entityId: TKey;
  /** The server row (undefined while loading). A structural change while clean re-baselines (§5). */
  readonly serverValues: TValues | undefined;
  /** The body — a render prop given the live session (form + saveState + retrySave + reseed). */
  readonly children: (session: AutosaveSession<TValues>) => ReactNode;
}

/** Props of a boundary minted WITH `config.save`: the per-instance seam is an optional override. */
export interface AutosaveBoundaryProps<TValues extends object, TKey extends string = string> extends AutosaveBoundaryPropsBase<TValues, TKey> {
  /**
   * Per-instance persist fn closing over the live tRPC client the surface holds. Wins over `config.save`.
   */
  readonly save?: AutosaveSave<TValues>;
}

// A writable boundary without a factory save must receive its persistence seam.
interface AutosaveBoundaryPropsPersisting<TValues extends object, TKey extends string = string> extends AutosaveBoundaryPropsBase<TValues, TKey> {
  /** Per-instance persist fn closing over the live tRPC client the surface holds. */
  readonly save: AutosaveSave<TValues>;
  readonly readOnly?: never;
}

// Read-only boundaries cannot carry a persistence seam.
interface AutosaveBoundaryPropsReadOnly<TValues extends object, TKey extends string = string> extends AutosaveBoundaryPropsBase<TValues, TKey> {
  readonly save?: never;
  readonly readOnly: true;
}

/** The props of a boundary minted WITHOUT `config.save` — persist or explicitly read-only, no third state. */
export type AutosaveBoundaryPropsSeamRequired<TValues extends object, TKey extends string = string> =
  | AutosaveBoundaryPropsPersisting<TValues, TKey>
  | AutosaveBoundaryPropsReadOnly<TValues, TKey>;

/** The implementation-side widening of every public arm — what the closure component destructures. A
 *  consumer never sees it: the overloads hand out the arms above, which is where the seam law is spelled. */
export interface AutosaveBoundaryImplProps<TValues extends object, TKey extends string = string> extends AutosaveBoundaryPropsBase<TValues, TKey> {
  readonly save?: AutosaveSave<TValues> | undefined;
  readonly readOnly?: boolean | undefined;
}
