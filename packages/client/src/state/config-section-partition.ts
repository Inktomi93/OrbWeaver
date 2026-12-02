// S2 — the settings KEY PARTITION (SET-SEAMS §2.3). N sections saving into ONE `UserSettings` namespace is
// only safe because each patch is KEY-MINIMAL (S1): the server's read-merge-write is per-key
// (`deepMergePlain`) and serialized per user, so DISJOINT patches commute. This assertion is what turns
// that convention into a proof — it runs ONCE at the door, over the whole config-section registry, against
// the contract defaults, and THROWS (the `createContributorRegistry` duplicate-id posture).
//
// The gap arm is scoped to CLAIMED namespaces: a namespace no section claims is still owned WHOLE by its
// group's welded form (pre-SET-SEAMS-stage-1), which is not a partition violation — it is the migration
// state the stage table describes. The instant one section claims a key in a namespace, that namespace is
// under the partition and every remaining key must be claimed or CITED. So each stage that decomposes a
// group brings its namespace under the pin automatically, and no stage can half-claim a namespace silently.
// The APP tier runs the OVERLAP arm only (including the nesting arm — its claims may be leaf paths), never
// a gap arm: a key can be edited by a non-contributed surface, so this registry cannot judge "an
// AppSettings key with no admin editor" (D107).

import type { UserSettings, UserSettingsSection } from "@orb/contracts/settings";
import { SETTINGS_OVERRIDE_MAP_ENTRIES } from "@orb/contracts/settings";
import type { ContributorRegistry } from "#lib";
import { settingsValueAtPath } from "#lib";
import type { ConfigSectionContribution } from "./config-section-registry.ts";

/** One cited exemption from the gap arm — a key inside a CLAIMED namespace that has no client editor.
 *  Self-cleaning in BOTH directions (the D50 producer-coverage DEFERRED discipline): a key that GAINS a section
 *  REDs its stale entry, and a cite for a key that no longer exists (or for a namespace no section claims)
 *  REDs too. */
interface UnclaimedSettingsKey {
  readonly section: UserSettingsSection;
  readonly key: string;
  /** WHY there is no editor — an unclaimed knob is the settings-side twin of a dead switch (D107). */
  readonly reason: string;
}

// The cited gap-arm exemptions. Keep it SHORT — every entry is a knob a user cannot reach.
const UNCLAIMED_SETTINGS_KEYS: readonly UnclaimedSettingsKey[] = [
  {
    section: "databank",
    key: "chunk",
    reason: "ingest-time chunking params (size/overlap) — set at import, never edited after; the databank section deliberately round-trips them untouched.",
  },
  {
    section: "seeds",
    key: "defaultPersonaId",
    reason: "written by the persona library's default action, not a config section.",
  },
  {
    section: "seeds",
    key: "currentPersonaId",
    reason: "written by the persona switcher, not a config section.",
  },
  {
    section: "seeds",
    key: "welcomeAssistantCharacterId",
    reason: "written by the first-run welcome seed, not a config section.",
  },
  {
    section: "seeds",
    key: "defaultPresetId",
    reason: "written by the preset library's default action, not a config section.",
  },
  {
    section: "buddy",
    key: "hatchPrompt",
    reason: "written by the hatch prompt's Not now and Don't ask again answers, not a config section.",
  },
];

/** `defaults[section]` as a plain key bag, or undefined when the namespace is not an object. */
function namespaceKeys(defaults: UserSettings, section: UserSettingsSection): readonly string[] | undefined {
  const value: unknown = defaults[section];
  return typeof value === "object" && value !== null && !Array.isArray(value) ? Object.keys(value) : undefined;
}

function claimKey(tier: string, section: string, key: string): string {
  return `${tier}:${section}.${key}`;
}

/** A claim id back as its human `<section>.<key>` half (the tier prefix is scaffolding for the map). */
function claimLabel(id: string): string {
  return id.slice(id.indexOf(":") + 1);
}

/** An already-claimed key that NESTS with `id` — one is a dotted path INSIDE the other. A parent/child pair
 *  is an overlap in disguise: the parent's owner writes (and clears) the whole nested object, wiping the
 *  leaf owner's value. Returns the conflicting claim id + its owning section. */
function findNestedConflict(owners: ReadonlyMap<string, string>, id: string): readonly [string, string] | undefined {
  // The DOT is load-bearing: a claim that merely shares a name PREFIX (`rateLimitsExtra`) is a sibling key,
  // not a nested one.
  return [...owners].find(([claimed]) => claimed.startsWith(`${id}.`) || id.startsWith(`${claimed}.`));
}

/** Build the leaf-key → owning-section map, THROWING on the first overlap (two sections writing one key is
 *  a live lost-update: A's debounce carries its stale copy of B's value). */
function collectClaims(registry: ContributorRegistry<ConfigSectionContribution>): ReadonlyMap<string, string> {
  const owners = new Map<string, string>();
  for (const contribution of registry.list()) {
    const claim = contribution.owns;
    if (claim === undefined) {
      continue;
    }
    const section = claim.tier === "user" ? claim.section : "app";
    for (const key of claim.keys) {
      const id = claimKey(claim.tier, section, key);
      const firstOwner = owners.get(id);
      if (firstOwner !== undefined) {
        throw new Error(
          `assertSettingsKeyPartition: "${section}.${key}" is claimed by BOTH "${firstOwner}" and "${contribution.id}" — two sections writing one key is a lost update (SET-SEAMS §2.3 S2). Give the key exactly one owning section.`,
        );
      }
      const nested = findNestedConflict(owners, id);
      if (nested !== undefined) {
        throw new Error(
          `assertSettingsKeyPartition: "${section}.${key}" (claimed by "${contribution.id}") NESTS with "${claimLabel(nested[0])}" claimed by "${nested[1]}" — the outer claim's owner writes and CLEARS the whole nested object, wiping the inner one (SET-SEAMS §2.3 S2). Either split BOTH claims to disjoint leaves, or give the whole key to one section.`,
        );
      }
      owners.set(id, contribution.id);
    }
  }
  return owners;
}

/** THROWS on overlap (two sections write one key → clobber), on a GAP (a knob with no editor inside a
 *  claimed namespace → D107) that is not cited in {@link UNCLAIMED_SETTINGS_KEYS}, and on a STALE cite (a
 *  cited key that is now claimed, no longer exists, or sits in a namespace no section claims). Called once
 *  at the composition root, right after the config-section registry is assembled. */
export function assertSettingsKeyPartition(registry: ContributorRegistry<ConfigSectionContribution>, defaults: UserSettings): void {
  const owners = collectClaims(registry);
  const claimedSections = new Set<UserSettingsSection>();
  for (const contribution of registry.list()) {
    if (contribution.owns?.tier === "user") {
      claimedSections.add(contribution.owns.section);
    }
  }
  assertEntryClaims(registry);
  const cited = validateCites(UNCLAIMED_SETTINGS_KEYS, owners, claimedSections, defaults);
  assertNoGaps(claimedSections, defaults, owners, cited);
  assertLeafKeyBindings(registry, defaults);
}

/** The LEAF-KEY honesty arm (§3.4 row chrome, #866): a `ConfigSettingLeaf.key` binds the row's chrome —
 *  the modified stripe, Reset, About's default-vs-current — to a settings key, so a key OUTSIDE the
 *  owning contribution's user-tier claim would make the row read (and RESET) a value its section does not
 *  own. Declared bindings must be members of the claim; a leaf on a claim-less or app-tier contribution
 *  may not declare one at all (the app tier resets by clearing overrides — a different verb this chrome
 *  deliberately does not carry). And every bound key's DEFAULT must RESOLVE from the contract defaults —
 *  the ONE home (owner rider 2026-08-30: defaults are DERIVED, never mirrored; a key whose default
 *  resolves `undefined` would read as permanently modified and reset to a hole). */
function assertLeafKeyBindings(registry: ContributorRegistry<ConfigSectionContribution>, defaults: UserSettings): void {
  for (const contribution of registry.list()) {
    for (const leaf of contribution.nav.settings ?? []) {
      if (leaf.key !== undefined) {
        assertOneLeafKeyBinding(contribution, { leafId: leaf.id, key: leaf.key }, defaults);
      }
      if (leaf.appKey !== undefined) {
        assertOneLeafAppKey(contribution, { leafId: leaf.id, key: leaf.appKey });
      }
    }
  }
}

/** A leaf's `appKey` names the app setting its control writes, and the buddy's instance settings allowlist reads it, so
 *  it must be a key its section's app-tier claim owns. */
function assertOneLeafAppKey(contribution: ConfigSectionContribution, bound: { readonly leafId: string; readonly key: string }): void {
  const at = `leaf "${contribution.nav.id}.${bound.leafId}" (section "${contribution.id}")`;
  const claim = contribution.owns;
  if (claim?.tier !== "app" || !claim.keys.some((key) => key === bound.key)) {
    throw new Error(`assertSettingsKeyPartition: ${at} declares appKey "${bound.key}", which its section's app-tier claim does not own.`);
  }
}

function assertOneLeafKeyBinding(
  contribution: ConfigSectionContribution,
  bound: { readonly leafId: string; readonly key: string },
  defaults: UserSettings,
): void {
  const at = `leaf "${contribution.nav.id}.${bound.leafId}" (section "${contribution.id}")`;
  const claim = contribution.owns;
  if (claim === undefined || claim.tier !== "user") {
    throw new Error(
      `assertSettingsKeyPartition: ${at} declares key "${bound.key}" but the contribution has no user-tier claim — a leaf binding needs an owned per-user key.`,
    );
  }
  // The catalog names the settings namespace a leaf's key is a path under; the claim names the section this section
  // writes. They are one fact in two homes (the leaf is the buddy's, the claim the patch's), so a disagreement is a
  // leaf whose key lives somewhere its pane does not say — the shape explain_setting refuses.
  if (contribution.nav.settingsSection !== claim.section) {
    throw new Error(
      `assertSettingsKeyPartition: ${at} declares key "${bound.key}" in settings section "${claim.section}", but its catalog section names "${contribution.nav.settingsSection ?? "none"}" — the leaf and the claim must name one section.`,
    );
  }
  const claimed = claim.keys.find((key) => bound.key === key || bound.key.startsWith(`${key}.`));
  if (claimed === undefined) {
    throw new Error(
      `assertSettingsKeyPartition: ${at} declares key "${bound.key}", which is NOT in the section's claim [${claim.keys.join(", ")}] — the row would read and RESET a value its section does not own.`,
    );
  }
  // An entry of an override map has no default of its own (unset means "follows the app's default"); every other bound
  // key, dotted or not, must resolve its OWN default or its row would read permanently unmodified and Reset a hole.
  if (!isOverrideMapEntry(`${claim.section}.${bound.key}`) && settingsValueAtPath(defaults, `${claim.section}.${bound.key}`) === undefined) {
    throw new Error(
      `assertSettingsKeyPartition: ${at} binds key "${claim.section}.${bound.key}", whose DEFAULT does not resolve from the contract defaults — the one home. The stripe would read permanently modified and Reset would write a hole; fix the key or the schema, never mirror a literal.`,
    );
  }
}

/** Is `path` (`<section>.<key>.<entry>`) a declared entry of an override map? Only a member of the map's closed tuple is. */
function isOverrideMapEntry(path: string): boolean {
  const maps: Readonly<Record<string, readonly string[]>> = SETTINGS_OVERRIDE_MAP_ENTRIES;
  return Object.entries(maps).some(([mapPath, entries]) => path.startsWith(`${mapPath}.`) && entries.includes(path.slice(mapPath.length + 1)));
}

/** A claim below an override map names one entry of its closed tuple: sections split such a map by entry (each owns its own
 *  kinds), and a made-up entry would own nothing the map can hold. */
function assertEntryClaims(registry: ContributorRegistry<ConfigSectionContribution>): void {
  const maps: Readonly<Record<string, readonly string[]>> = SETTINGS_OVERRIDE_MAP_ENTRIES;
  for (const contribution of registry.list()) {
    const claim = contribution.owns;
    if (claim?.tier !== "user") {
      continue;
    }
    for (const key of claim.keys) {
      const path = `${claim.section}.${key}`;
      const inside = Object.keys(maps).some((mapPath) => path.startsWith(`${mapPath}.`));
      if (inside && !isOverrideMapEntry(path)) {
        throw new Error(`assertSettingsKeyPartition: section "${contribution.id}" claims "${path}", which is not an entry of an override map.`);
      }
    }
  }
}

/** The STALE-CITE arms — a cite that is now claimed, sits in an unclaimed (still group-owned) namespace, or
 *  names a key the contract no longer has. Returns the validated cite ids. */
function validateCites(
  exemptions: readonly UnclaimedSettingsKey[],
  owners: ReadonlyMap<string, string>,
  claimedSections: ReadonlySet<UserSettingsSection>,
  defaults: UserSettings,
): ReadonlySet<string> {
  const cited = new Set<string>();
  for (const exemption of exemptions) {
    const id = claimKey("user", exemption.section, exemption.key);
    const owner = owners.get(id);
    if (owner !== undefined) {
      throw new Error(
        `assertSettingsKeyPartition: "${exemption.section}.${exemption.key}" is cited in UNCLAIMED_SETTINGS_KEYS but section "${owner}" now claims it — delete the stale cite (SET-SEAMS §2.3).`,
      );
    }
    if (!claimedSections.has(exemption.section)) {
      throw new Error(
        `assertSettingsKeyPartition: UNCLAIMED_SETTINGS_KEYS cites "${exemption.section}.${exemption.key}", but no section claims any key in "${exemption.section}" — the namespace is still group-owned, so the cite is inert. Delete it (SET-SEAMS §2.3).`,
      );
    }
    if (!(namespaceKeys(defaults, exemption.section)?.includes(exemption.key) ?? false)) {
      throw new Error(
        `assertSettingsKeyPartition: UNCLAIMED_SETTINGS_KEYS cites "${exemption.section}.${exemption.key}", which is not a key of DEFAULT_USER_SETTINGS.${exemption.section} — delete the stale cite (SET-SEAMS §2.3).`,
      );
    }
    cited.add(id);
  }
  return cited;
}

/** An override map is owned when every entry of its closed tuple is claimed by some section. */
function everyEntryClaimed(section: UserSettingsSection, key: string, owners: ReadonlyMap<string, string>): boolean {
  const maps: Readonly<Record<string, readonly string[]>> = SETTINGS_OVERRIDE_MAP_ENTRIES;
  const entries = maps[`${section}.${key}`];
  return entries?.every((entry) => owners.has(claimKey("user", section, `${key}.${entry}`))) ?? false;
}

/** The GAP arm — every key of a CLAIMED namespace is owned by a section or cited as editor-less. */
function assertNoGaps(
  claimedSections: ReadonlySet<UserSettingsSection>,
  defaults: UserSettings,
  owners: ReadonlyMap<string, string>,
  cited: ReadonlySet<string>,
): void {
  for (const section of claimedSections) {
    for (const key of namespaceKeys(defaults, section) ?? []) {
      const id = claimKey("user", section, key);
      if (!(owners.has(id) || cited.has(id) || everyEntryClaimed(section, key, owners))) {
        throw new Error(
          `assertSettingsKeyPartition: "${section}.${key}" has no owning section — the namespace is under the partition (another section claims part of it), so this knob has no editor (D107). Claim it in a section's \`owns\`, or cite it in UNCLAIMED_SETTINGS_KEYS with a reason (SET-SEAMS §2.3).`,
        );
      }
    }
  }
}
