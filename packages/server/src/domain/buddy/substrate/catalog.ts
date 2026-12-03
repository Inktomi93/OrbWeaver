// domain/buddy/substrate/catalog — the buddy's read of the settings catalog (`@orb/contracts/settings-catalog`): its
// panes, sections and settings with the app's own teaching copy, filtered to what the buddy's human may see.
//
// SECURITY: visibility is the catalog's own role data (`CATALOG_ROLE_GATES`) answered by `allows`, which the caller
// binds to the authorization kernel for the human's principal as read at that moment. A place the human may not see
// answers exactly as a place that does not exist, so the buddy learns nothing of an admin pane from a refusal.

import type { GlobalAction } from "@orb/contracts/identity";
import type { UserSettingsSection } from "@orb/contracts/settings";
import type { CatalogSection, CatalogServedSetting, CatalogTeach } from "@orb/contracts/settings-catalog";
import { CONFIG_CATALOG, catalogLeavesOf, catalogRequiredAction } from "@orb/contracts/settings-catalog";

/** Whether the human the buddy acts for holds a global action, asked of the kernel. */
export type AllowsGlobal = (action: GlobalAction) => boolean;

type PaneId = keyof typeof CONFIG_CATALOG;

/** A place in the settings: a pane, one of its sections, and one of that section's settings. */
export interface CatalogAddress {
  readonly group: PaneId;
  readonly sub: string;
  readonly setting?: string;
}

/** What the catalog holds at one visible address. */
export interface CatalogPlace {
  readonly address: CatalogAddress;
  readonly label: string;
  /** The settings key the place writes, below its settings namespace; absent for a place that writes no single key. */
  readonly key?: string;
  /** The app's teaching copy; `null` for a place the catalog records as teaching nothing. */
  readonly teach: CatalogTeach | null;
}

const isPaneId = (value: string): value is PaneId => Object.hasOwn(CONFIG_CATALOG, value);

const PANE_IDS: readonly PaneId[] = Object.keys(CONFIG_CATALOG).filter(isPaneId);

function sectionsOf(group: PaneId): Readonly<Record<string, CatalogSection>> {
  return CONFIG_CATALOG[group];
}

function sees(allows: AllowsGlobal, group: PaneId, sub: string): boolean {
  const action = catalogRequiredAction(group, sub);
  return action === null || allows(action);
}

function visibleSections(allows: AllowsGlobal, group: PaneId): readonly (readonly [string, CatalogSection])[] {
  return Object.entries(sectionsOf(group)).filter(([sub]) => sees(allows, group, sub));
}

/** One visible section of a pane, as `list_pane` shows it. */
export interface PaneSection {
  readonly sub: string;
  readonly label: string;
  readonly summary: string | null;
  /** The settings namespace its leaves' keys are paths under; absent for a section with no keyed leaf. */
  readonly settingsSection?: UserSettingsSection;
  readonly settings: readonly { readonly setting: string; readonly label: string; readonly key?: string }[];
}

/** Every pane that holds a section the human may see, with those sections' names. */
export function visiblePanes(allows: AllowsGlobal): readonly { readonly group: PaneId; readonly sections: readonly string[] }[] {
  return PANE_IDS.flatMap((group) => {
    const sections = visibleSections(allows, group).map(([, section]) => section.label);
    return sections.length === 0 ? [] : [{ group, sections }];
  });
}

/** The visible sections of `group`, or `undefined` for a pane that does not exist or shows the human nothing. */
export function visiblePane(allows: AllowsGlobal, group: string): readonly PaneSection[] | undefined {
  if (!isPaneId(group)) {
    return undefined;
  }
  const sections = visibleSections(allows, group).map(
    ([sub, section]): PaneSection => ({
      sub,
      label: section.label,
      summary: section.teach?.summary ?? null,
      ...(section.settingsSection === undefined ? {} : { settingsSection: section.settingsSection }),
      settings: Object.entries(section.settings ?? {}).map(([setting, leaf]) => ({
        setting,
        label: leaf.label,
        ...(leaf.key === undefined ? {} : { key: leaf.key }),
      })),
    }),
  );
  return sections.length === 0 ? undefined : sections;
}

/** The visible place at an address, or `undefined` when the catalog holds no such place or the human may not see it. */
export function visiblePlace(allows: AllowsGlobal, group: string, sub: string, setting?: string): CatalogPlace | undefined {
  const section = isPaneId(group) && Object.hasOwn(sectionsOf(group), sub) && sees(allows, group, sub) ? sectionsOf(group)[sub] : undefined;
  if (section === undefined || !isPaneId(group)) {
    return undefined;
  }
  if (setting === undefined) {
    return { address: { group, sub }, label: section.label, teach: section.teach ?? null };
  }
  const leaf = section.settings?.[setting];
  if (leaf === undefined) {
    return undefined;
  }
  return {
    address: { group, sub, setting },
    label: leaf.label,
    ...(leaf.key === undefined ? {} : { key: leaf.key }),
    teach: "none" in leaf.teach ? null : leaf.teach,
  };
}

/** The visible place that writes the user setting `section.key`, or `undefined` when no visible leaf writes it. */
export function visiblePlaceOf(allows: AllowsGlobal, setting: CatalogServedSetting): CatalogPlace | undefined {
  const [at] = catalogLeavesOf(CONFIG_CATALOG, setting);
  return at === undefined ? undefined : visiblePlace(allows, at.group, at.sub, at.setting);
}

/** One visible leaf that names a settings key, with the settings namespace its section declares. Registration refuses a
 *  keyed leaf whose section declares no namespace (`catalogKeyGaps`), so every leaf here carries one. */
export interface CatalogKeyedLeaf {
  readonly address: CatalogAddress;
  readonly settingsSection: UserSettingsSection;
  readonly key: string;
}

/** Every visible leaf under `group` whose wire key is `key`, in pane order. A section the human may not see is absent
 *  exactly as a place that does not exist is, so a seat resolved through here never leaks an admin pane. A section with
 *  no settings namespace contributes no leaf: its keys would name nothing addressable. */
export function visibleKeyedLeaves(allows: AllowsGlobal, group: string, key: string): readonly CatalogKeyedLeaf[] {
  if (!isPaneId(group)) {
    return [];
  }
  return visibleSections(allows, group).flatMap(([sub, section]) => {
    const settingsSection = section.settingsSection;
    if (settingsSection === undefined) {
      return [];
    }
    return Object.entries(section.settings ?? {}).flatMap(([setting, leaf]): CatalogKeyedLeaf[] =>
      leaf.key === key ? [{ address: { group, sub, setting }, settingsSection, key: leaf.key }] : [],
    );
  });
}
