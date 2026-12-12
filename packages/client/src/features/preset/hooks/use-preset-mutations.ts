// The preset CRUD mutations (the Presets rail section — W10 Panel A), one `createEntityMutation` per verb
// (the module-scope factory pattern — use-connections-mutations.ts precedent). Preset writes are per-USER
// entity changes; each carries its own `invalidates` refetching `preset.list` (the LIBRARY read) and, for
// update/reset, `preset.get` (the open editor). The tRPC input types are inferred (never re-declared —
// `no-client-wire-redeclare`).

import type { inferInput, inferOutput } from "@trpc/tanstack-react-query";
import type { SectionPatchVars, Trpc } from "#data";
import { createEntityMutation } from "#data";
import { refusalOr } from "#lib";

/** Create a new (empty-default or seeded) preset. Refetches the library list; resolves to the created row
 *  (its id) so the caller can open it. */
export const useCreatePreset = createEntityMutation<inferInput<Trpc["preset"]["create"]>, inferOutput<Trpc["preset"]["create"]>>({
  options: (trpc) => trpc.preset.create.mutationOptions(),
  invalidates: (trpc) => [trpc.preset.list.pathFilter()],
  errorToast: "Couldn't create the preset.",
});

/** Persist an edited preset (name/config). Refetches the list (name/updatedAt) + the open editor row.
 *  RESOLVES to the written `PresetDetail` — load-bearing: editing the locked built-in COWs server-side into a
 *  NEW owned fork, and the response id is the ONLY signal of that (`preset/verbs/update.ts`). The editor
 *  retargets its save target + the selection off it; a caller that drops the response re-forks on every save. */
export const useUpdatePreset = createEntityMutation<inferInput<Trpc["preset"]["update"]>, inferOutput<Trpc["preset"]["update"]>>({
  options: (trpc) => trpc.preset.update.mutationOptions(),
  invalidates: (trpc) => [trpc.preset.list.pathFilter(), trpc.preset.get.pathFilter()],
  errorToast: "Couldn't save the preset.",
});

/** Delete a preset. Refetches the library list. */
export const useRemovePreset = createEntityMutation<inferInput<Trpc["preset"]["remove"]>, unknown>({
  options: (trpc) => trpc.preset.remove.mutationOptions(),
  invalidates: (trpc) => [trpc.preset.list.pathFilter()],
  errorToast: "Couldn't delete the preset.",
});

/** What importing one preset file does, read by the server from the file and a dry run of the import. It writes
 *  nothing, so it reconciles nothing; the import dialog states a failed read inline. */
export const usePreviewPresetFile = createEntityMutation<inferInput<Trpc["preset"]["previewFile"]>, inferOutput<Trpc["preset"]["previewFile"]>>({
  options: (trpc) => trpc.preset.previewFile.mutationOptions(),
  invalidates: () => [],
  failureShownInline: "the preset import dialog",
});

/** Import ONE preset file (G6), an `orb.preset` export or a SillyTavern preset with its own regex scripts — the thin
 *  door over the bundle's own `ImportPresets` op, so the collision rule is the bundle's: an equal preset is reused,
 *  a same-named different one lands beside it under a free name. Refetches the library list (a create adds a row);
 *  the server's `regexChanged` covers the scripts. It RESOLVES rather than throws for a malformed file
 *  (`{ok:false, error}`), so the dialog reads the outcome; `errorToast` covers only a transport failure. */
export const useImportPresetFile = createEntityMutation<inferInput<Trpc["preset"]["importFile"]>, inferOutput<Trpc["preset"]["importFile"]>>({
  options: (trpc) => trpc.preset.importFile.mutationOptions(),
  invalidates: (trpc) => [trpc.preset.list.pathFilter()],
  errorToast: refusalOr("Couldn't import the preset."),
});

/** Reset a preset's config back to the starter arrangement. Refetches the list + the open editor row, and
 *  RESOLVES to the freshly-reset PresetDetail so the editor's `reseed` can baseline off the response row
 *  directly (D78 L1 §5 — never a post-invalidation cache read). */
export const useResetPreset = createEntityMutation<inferInput<Trpc["preset"]["resetToDefault"]>, inferOutput<Trpc["preset"]["resetToDefault"]>>({
  options: (trpc) => trpc.preset.resetToDefault.mutationOptions(),
  invalidates: (trpc) => [trpc.preset.list.pathFilter(), trpc.preset.get.pathFilter()],
  errorToast: "Couldn't reset the preset.",
});

/** Set (or clear) the ACTIVE-for-generation preset — patches the `seeds` section's `defaultPresetId`
 *  (the `seeds` section of `packages/contracts/src/settings/index.ts`), the SAME live-flip seam persona identity uses (`useSetPersonaSeed`). A settings
 *  write, not a preset write: the preset rows never change, only which one the runner picks. `busDriven` —
 *  `updateUserSettingsSection` emits `settingsChanged` UNCONDITIONALLY and `USER_BUS_FILTERS.settingsChanged`
 *  covers `getUserSettings` (the LIST dropdown + CONTEXT Usage tab both read it), so the echo reconciles the
 *  acting device with no self-invalidate double-refetch (the persona-seed precedent). `null` clears the seed
 *  (the active-preset delete guard nulls it so a stale pointer never survives). */
export const useSetDefaultPreset = createEntityMutation<SectionPatchVars<"seeds">, unknown>({
  options: (trpc) => trpc.settings.updateUserSettingsSection.mutationOptions(),
  busDriven: true,
  errorToast: "Couldn't set the active preset.",
});
