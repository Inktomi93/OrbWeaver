// The user seed's ONE manifest (D263): every item an account is seeded with, keyed and kinded. The seed is
// content, never a conversation, so no room or transcript appears here. Each key is recorded once in the
// account's seed ledger, so an item the user deleted is never seeded again and an item a later build adds
// here reaches existing accounts on their next boot.

import { brandedId } from "@orb/kit/ids";
import type { SeedManifestItem } from "./contract/index.ts";

const CHARACTER_HANDLE = brandedId("CharacterHandle");

function character(handle: string): SeedManifestItem {
  return { kind: "character", key: `character:${handle}`, handle: CHARACTER_HANDLE.parse(handle) };
}

type RosterItem = Extract<SeedManifestItem, { readonly kind: "rosterPreset" }>;

function roster(slug: string, name: string, description: string, handles: readonly string[]): RosterItem {
  return {
    kind: "rosterPreset",
    key: `roster:${slug}`,
    name,
    description,
    characters: handles.map((handle) => CHARACTER_HANDLE.parse(handle)),
    startsGame: false,
  };
}

/** A roster whose start is an RPG campaign: the room is born with its game. */
function campaign(slug: string, name: string, description: string, handles: readonly string[]): RosterItem {
  return { ...roster(slug, name, description, handles), startsGame: true };
}

/** The effects the shipped slop phrases' weights map to: multipliers from 1/32 to about 1/2. Each list holds different
 *  phrases, so the three are one set. Their names count "N of 3" in push-down order so the library sorts them that way. */
const SLOP_EFFECTS = { strong: -3, medium: -2, mild: -1 } as const;

/** One shipped Word list at one effect: the source's phrases whose weight maps to `effect` (`word-lists.ts`). */
function wordList(slug: string, name: string, description: string, effect: number): SeedManifestItem {
  return { kind: "wordList", key: `wordList:${slug}`, name, description, effect };
}

// What every shipped slop list says after its own line: the three are one set, split only by how hard they push.
const SLOP_SET_LINE =
  "It is one of a set of three slop lists that hold different phrases. Attach all three to a preset together to push down every phrase in the set.";

/** Every seeded item, in seed order: characters before the roster presets that seat them. */
export const SEED_MANIFEST: readonly SeedManifestItem[] = [
  character("charlotte"),
  character("jfc-coder"),
  character("niko"),
  character("hana"),
  character("morgatha"),
  character("sabine"),
  character("birdie"),
  character("kohaku"),
  character("calamity"),
  character("elias"),
  { kind: "persona", key: "persona:default" },
  roster("ashen-spire", "The Ashen Spire", "A dark lady, the knight she hired, and a sword with opinions.", ["morgatha", "sabine", "calamity"]),
  roster("midnight-run", "Midnight Run", "Two night owls, one convenience store, and a cursed apartment.", ["niko", "kohaku"]),
  roster("second-opinion", "Second Opinion", "Charlotte drafts it, JFC tears it down.", ["charlotte", "jfc-coder"]),
  campaign(
    "storm-the-spire",
    "Storm the Spire",
    "An RPG campaign: you and a sellsword knight take the contract on the Ashen Spire, and its undying queen is expecting you.",
    ["sabine", "morgatha"],
  ),
  wordList(
    "antislop-sampler-strong",
    "Slop 1 of 3: the most overused phrases, pushed down hardest",
    `The phrases models overuse most in roleplay, pushed down hardest. ${SLOP_SET_LINE}`,
    SLOP_EFFECTS.strong,
  ),
  wordList(
    "antislop-sampler-medium",
    "Slop 2 of 3: often overused phrases, pushed down firmly",
    `Phrases models often overuse in roleplay, pushed down firmly. ${SLOP_SET_LINE}`,
    SLOP_EFFECTS.medium,
  ),
  wordList(
    "antislop-sampler-mild",
    "Slop 3 of 3: less overused phrases, pushed down lightly",
    `Phrases models overuse less often in roleplay, pushed down lightly. ${SLOP_SET_LINE}`,
    SLOP_EFFECTS.mild,
  ),
];
