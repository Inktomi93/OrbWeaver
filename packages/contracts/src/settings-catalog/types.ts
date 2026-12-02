import type { AppSettings, UserSettingsSection } from "#settings";
import type { ConfigGroupId } from "./group-ids.ts";

/** A reference to another setting: the teaching "Related" link vocabulary. `setting` is required, so a ref always names a knob and never a section. */
export interface CatalogSettingRef {
  readonly group: ConfigGroupId;
  readonly sub: string;
  readonly setting: string;
}

/** What the app teaches about one setting or one section. Plain data: the in-app "Learn more" render and the scope doors that override a setting stay with the client. */
export interface CatalogTeach {
  /** The definition, one short paragraph in plain language. */
  readonly summary: string;
  /** What changes when the setting moves. */
  readonly affects: readonly string[];
  /** Other settings that interact with this one. */
  readonly related?: readonly CatalogSettingRef[];
}

/** One setting inside a section. Its id is its key in {@link CatalogSection.settings}. */
export interface CatalogLeaf {
  readonly label: string;
  readonly keywords?: readonly string[];
  /** The setting's wire key (dotted below a namespace). Absent when the row writes no single settings key. */
  readonly key?: string;
  /** The app setting an admin row's control writes. Kept apart from `key`, which binds the row's per-user chrome. */
  readonly appKey?: keyof AppSettings;
  /** Teaching, or the reason a row teaches nothing. A leaf with a `key` or an `appKey` must teach: `catalogTeachingGaps`
   *  refuses a `none`. */
  readonly teach: CatalogTeach | { readonly none: string };
}

/** One anchored section of a group. Its id is its key in the group's {@link CatalogGroup}. */
export interface CatalogSection {
  /** The section's name: its heading, and what search matches first. */
  readonly label: string;
  /** A shorter name for the list row only. */
  readonly navLabel?: string;
  readonly keywords?: readonly string[];
  readonly teach?: CatalogTeach;
  /** The user-settings namespace its leaves' `key`s are paths under. The pane a section sits in is not the settings
   *  section its keys live in (the Looks pane edits `theme`, chat-behavior edits `chat`), so a keyed leaf without this
   *  names a setting no door can address. Absent for a section with no keyed leaf. */
  readonly settingsSection?: UserSettingsSection;
  /** The section's settings, in pane order. Absent for a list-shaped section that teaches at section level. */
  readonly settings?: Readonly<Record<string, CatalogLeaf>>;
}

/** One group's sections by section id, in pane order. */
export type CatalogGroup = Readonly<Record<string, CatalogSection>>;
