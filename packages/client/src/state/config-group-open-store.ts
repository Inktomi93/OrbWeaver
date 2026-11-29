// Config disclosure is device-local working posture, not a preference carried to another screen
// (#866). Groups start closed so one long library does not bury its siblings; the
// band is the map. The active group is always expanded, derived by the list rather than held independently
// here.
//
// The stored shape is an id list, not a total Record. The sanitizer keeps live ConfigGroupIds;
// retired/older ids are harmless dead entries dropped on the next toggle.

import type { ConfigGroupId } from "@orb/contracts/settings-catalog";
import { isConfigGroupId } from "@orb/contracts/settings-catalog";
import { isPlainObject } from "@orb/kit/guards";
import { createPersistedStore } from "./create-persisted-store.ts";

interface ConfigGroupOpenState {
  /** The EXPANDED groups. Absent from the list = collapsed (the default for every group). */
  readonly openIds: readonly ConfigGroupId[];
  /** The groups whose ADVANCED FOLD is expanded. Absent = collapsed; it outlives the pane's unmount, so a
   *  rail round-trip returns to the posture the reader left. */
  readonly foldOpenIds: readonly ConfigGroupId[];
}

const DEFAULT_STATE: ConfigGroupOpenState = { openIds: [], foldOpenIds: [] };

const PERSIST_VERSION = 1;

function sanitizeIds(v: unknown): readonly ConfigGroupId[] {
  return Array.isArray(v) ? v.filter(isConfigGroupId) : [];
}

function migrate(persisted: unknown): ConfigGroupOpenState {
  // v1 stored the list as `openKinds` (collection kinds only); the same ids are live group ids today.
  const raw = isPlainObject(persisted) ? persisted : {};
  return { openIds: sanitizeIds(raw["openIds"] ?? raw["openKinds"]), foldOpenIds: sanitizeIds(raw["foldOpenIds"]) };
}

const useConfigGroupOpenStore = createPersistedStore<ConfigGroupOpenState>("config-group-open", (): ConfigGroupOpenState => DEFAULT_STATE, {
  version: PERSIST_VERSION,
  migrate,
  partialize: (s): ConfigGroupOpenState => ({ openIds: s.openIds, foldOpenIds: s.foldOpenIds }),
  followSiblingTabs: true,
});

/** Reactive: is this group expanded? A boolean selector (no fresh object per render). */
export function useConfigGroupOpen(id: ConfigGroupId): boolean {
  return useConfigGroupOpenStore((s) => s.openIds.includes(id));
}

/** Reactive: is this group's Advanced fold expanded? */
export function useConfigGroupFoldOpen(id: ConfigGroupId): boolean {
  return useConfigGroupOpenStore((s) => s.foldOpenIds.includes(id));
}

/** Record the reader's answer for one group's Advanced fold. Idempotent. */
export function setConfigGroupFoldOpen(id: ConfigGroupId, open: boolean): void {
  const { foldOpenIds } = useConfigGroupOpenStore.getState();
  if (foldOpenIds.includes(id) === open) {
    return;
  }
  useConfigGroupOpenStore.setState({ foldOpenIds: open ? [...foldOpenIds, id] : foldOpenIds.filter((k) => k !== id) }, false, "configGroupOpen/fold");
}

/** Expand one group without collapsing anything — the deep-link arm (`openConfigTo`, a member selection)
 *  lands a caller ON the group it asked for, never on a closed door. Idempotent. */
export function openConfigGroup(id: ConfigGroupId): void {
  const { openIds } = useConfigGroupOpenStore.getState();
  if (openIds.includes(id)) {
    return;
  }
  useConfigGroupOpenStore.setState({ openIds: [...openIds, id] }, false, "configGroupOpen/open");
}
