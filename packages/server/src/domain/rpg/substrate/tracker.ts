import type { RpgTrackerCarrier, RpgTrackerDef, RpgTrackerWriteGroup, rpgTrackerAppliesToSchema } from "@orb/contracts/rpg";
import { sortTrackers } from "@orb/contracts/rpg";
import type { z } from "zod";

type RpgTrackerAppliesTo = z.infer<typeof rpgTrackerAppliesToSchema>;

// Does a carrier CLASS (or explicit key list) cover this carrier, BEFORE grants/revokes? An explicit list
// matches by the ONE `actorRefKey` projection (never by name — a rename must not orphan a carrier).
function trackerAppliesToCarrier(appliesTo: RpgTrackerAppliesTo, carrier: RpgTrackerCarrier): boolean {
  if (Array.isArray(appliesTo)) {
    return appliesTo.includes(carrier.actorKey);
  }
  return appliesTo === "everyone" || appliesTo === carrier.kind;
}

// THE carrier predicate: `resolve(appliesTo) + grants − revokes`. A REVOKE beats everything (it is the
//  host saying "not this one, not on them"); a GRANT reaches an actor the class/list missed (the one-off
//  ad-hoc arm). A `subject:"game"` tracker has no carriers at all — it is one value on the snapshot.
function carriesTracker(def: RpgTrackerDef, carrier: RpgTrackerCarrier): boolean {
  if (def.subject === "game") {
    return false;
  }
  if (carrier.revokes.includes(def.key)) {
    return false;
  }
  return carrier.grants.includes(def.key) || trackerAppliesToCarrier(def.appliesTo, carrier);
}

/** Every tracker ONE actor effectively carries, in `sort` then declaration order (the actor-side read — "what
 *  does Kael have?"). This is what the panel renders per row AND what the per-actor write schema offers. */
export function trackersForCarrier(defs: readonly RpgTrackerDef[], carrier: RpgTrackerCarrier): readonly RpgTrackerDef[] {
  return sortTrackers(defs.filter((def) => carriesTracker(def, carrier)));
}

/** The game-subject trackers, in render order. */
export function gameTrackers(defs: readonly RpgTrackerDef[]): readonly RpgTrackerDef[] {
  return sortTrackers(defs.filter((def) => def.subject === "game"));
}

/** The writable trackers for one carrier: carried AND not `locked` (prevent-at-schema). */
function writableTrackersFor(defs: readonly RpgTrackerDef[], carrier: RpgTrackerCarrier): readonly RpgTrackerDef[] {
  return trackersForCarrier(defs, carrier).filter((def) => !def.locked);
}

/** Build the per-call write-surface groups. Carriers whose writable sets are identical collapse into one
 *  group (keyed by the ordered key signature), preserving first-seen order so the projected schema is stable
 *  across calls — a per-call schema that reshuffles is a prompt-cache and xgrammar-compile miss for nothing. */
export function buildTrackerWriteGroups(defs: readonly RpgTrackerDef[], carriers: readonly RpgTrackerCarrier[]): readonly RpgTrackerWriteGroup[] {
  const bySignature = new Map<string, { deltaKeys: readonly string[]; setKeys: readonly string[]; targetRefs: string[] }>();
  for (const carrier of carriers) {
    const writable = writableTrackersFor(defs, carrier);
    const deltaKeys = writable.filter((d) => d.write === "delta").map((d) => d.key);
    const setKeys = writable.filter((d) => d.write === "set").map((d) => d.key);
    const signature = `${deltaKeys.join(" ")}\u0000${setKeys.join(" ")}`;
    const group = bySignature.get(signature);
    if (group === undefined) {
      bySignature.set(signature, { deltaKeys, setKeys, targetRefs: [carrier.name] });
      continue;
    }
    group.targetRefs.push(carrier.name);
  }
  return [...bySignature.values()];
}

/** The ACTOR-subject write surface for the whole GAME — every unlocked actor tracker any carrier could hold,
 *  split by the `write` axis. Config-derived ONLY: it never reads the live carriers, so the same game answers
 *  the same keys on every turn. This is the CACHE-STABLE superset of {@link buildTrackerWriteGroups}'s per-actor
 *  sets (`cacheStableExtractionRefs` binds it on the folded turn, whose tool payload sits inside a cached
 *  prompt prefix); a `locked` tracker stays absent from it, so prevent-at-schema survives the widening. */
export function actorTrackerWriteKeys(defs: readonly RpgTrackerDef[]): { readonly deltaKeys: readonly string[]; readonly setKeys: readonly string[] } {
  const writable = sortTrackers(defs.filter((def) => def.subject === "actor" && !def.locked));
  return {
    deltaKeys: writable.filter((d) => d.write === "delta").map((d) => d.key),
    setKeys: writable.filter((d) => d.write === "set").map((d) => d.key),
  };
}

/** The game-subject write surface: the unlocked game trackers split by the `write` axis. */
export function gameTrackerWriteKeys(defs: readonly RpgTrackerDef[]): { readonly deltaKeys: readonly string[]; readonly setKeys: readonly string[] } {
  const writable = gameTrackers(defs).filter((def) => !def.locked);
  return {
    deltaKeys: writable.filter((d) => d.write === "delta").map((d) => d.key),
    setKeys: writable.filter((d) => d.write === "set").map((d) => d.key),
  };
}

/** ONE tracker's VOCABULARY gloss — `Corruption (how corrupted someone is.)`, the hint omitted when empty.
 *  The `attributeGloss` twin (same `label (hint)` grammar, same reason): the MEANING is taught ONCE per turn,
 *  and each carrier's line then carries only the `label value/max` {@link trackerReading}. Teaching the hint
 *  per carrier multiplied the host's prose by the party size, and — worse — a carrier with no reading yet
 *  glossed to nothing at all, so a freshly-defined tracker reached the model NOWHERE. */
export function trackerVocabulary(def: RpgTrackerDef): string {
  return def.hint === "" ? def.label : `${def.label} (${def.hint})`;
}
