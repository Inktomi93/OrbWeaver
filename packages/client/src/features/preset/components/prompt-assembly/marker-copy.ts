// Plain-language per-marker copy for the Assembly — a `Record<MarkerType, …>` keyed exhaustively off the
// `MarkerType` enum, so adding a marker and forgetting its copy is a tsc error here, not a blank row in
// production. `label` names the rack row/drill-in header; `oneLiner` explains the marker; `subtitle` is
// the terser rack-row source hint.
//
// CARRIER_ATTRIBUTION is the second map: a PLAIN marker carries no
// `template` field in the schema — that absence IS the carrier distinction — so its drill-in body slot
// renders a SOURCE-ATTRIBUTION panel instead of a textarea, naming where the substance flows from and
// (where one exists) the library that manages it. Keyed off the derived plain-marker union, so a new
// plain marker is a tsc error here rather than an empty body slot.

import type { DEFAULT_MARKER_TEMPLATES, MarkerType } from "@orb/contracts/preset";
import { NARRATOR_MAIN_PROMPT_TEMPLATE } from "@orb/contracts/preset";
import type { ConfigGroupId } from "@orb/contracts/settings-catalog";
import type { LucideIcon } from "@orb/ui/icons";
import { BookOpen, CircleUser, Drama, FileText, History, Library, MapPin, MessagesSquare, Scroll, ScrollText, Sparkles, Zap } from "@orb/ui/icons";
import { CHARACTER_PROMPT_SLOT_LABELS, DATABANK_SECTION_LABEL } from "#lib";
import { PRESET_CHAT_HISTORY_LABEL } from "#src/features/preset/lib/preset-names.ts";

export interface MarkerCopy {
  readonly label: string;
  readonly oneLiner: string;
  readonly subtitle: string;
  /** The rack row's TYPE GLYPH. Per-MARKER, not per-kind (side-eye F-17): a kind glyph made nine of the
   *  twelve default rows identical sparkle discs — the loudest column in the pane carrying near-zero
   *  information. The mock draws a distinct glyph per slot, and the glyph is the only thing that lets the
   *  eye find "the character card's description" without reading. */
  readonly glyph: LucideIcon;
  /** A drill-in note about how this marker's TEMPLATE behaves, rendered under the body textarea beside the
   *  ghost/reset sentence. Present only where the mechanism would otherwise surprise the author — today
   *  exactly `main_prompt`, whose built-in default is MODE-AWARE (a narrator turn resolves a narrator-true
   *  framing, `assembly/assemble.ts` templateFor) while the field itself is ONE stored text that replaces
   *  the default on BOTH turn kinds. The ghost shows the per-speaker default, so without this line the
   *  narrator behaviour is invisible from the only surface that edits it. */
  readonly templateNote?: string;
  /** The BYTES {@link templateNote} is about, behind a disclosure under it (side-eye 2026-08-08 P2). The note
   *  said a narrator round "gets a narrator framing instead of this one" and then never showed it —
   *  `NARRATOR_MAIN_PROMPT_TEMPLATE` had ZERO client consumers, so the one arm the author cannot see was
   *  also the one arm nothing on any surface printed. Naming a text without showing it asks the reader to
   *  take the mechanism on faith on the surface whose whole job is making the prompt legible.
   *
   *  It is DISCLOSED, not inlined: the per-speaker default is already ghosted in the field above, and a
   *  second full paragraph at rest would double the note's weight for the minority of turns it describes.
   *  Meaningful only beside a `templateNote` — bytes with no explanation are the mirror of the same defect. */
  readonly templateNoteDetail?: { readonly label: string; readonly text: string };
  /** The ASSEMBLED PREVIEW's one-line pointer at {@link templateNote} (side-eye 2026-08-08 P2). The preview
   *  paints the built-in default verbatim — for `main_prompt` that is the PER-SPEAKER framing — so a reader
   *  who never opens the drill-in leaves believing the sentence on screen is the whole story. This cue is
   *  deliberately NOT the note: one home for the explanation stays the section body, and the preview block is
   *  already a click-through INTO that body, so the cue's job is to say "there is more here", nothing else.
   *  Meaningful only beside a `templateNote` — a pointer at an absent explanation is a dead end. */
  readonly previewCue?: string;
  /** A FIXED-BY-PRODUCT firing cue for the rack row (crunch item 16 / the mock's `⚡ steered turns`). Not
   *  the section's editable `trigger` list — this is a fact about the MARKER that no preset can change, so
   *  it belongs to the registry rather than to a stored field. Absent for every marker that fires on every
   *  generation (almost all of them); a marker with BOTH renders its own trigger list, since that is the
   *  half the user chose. */
  readonly firesCue?: string;
}

/** The plain-language copy for every marker slot. Exhaustive over `MarkerType` by construction. */
export const MARKER_COPY: Record<MarkerType, MarkerCopy> = {
  ["main_prompt"]: {
    label: "Main prompt",
    oneLiner: "Your top-level system instruction. The character's card can replace it in place.",
    subtitle: "your core system instruction",
    glyph: Sparkles,
    templateNote:
      "The built-in default adapts to the turn: a narrator round gets a narrator framing instead of this one. Anything you write here replaces it on every turn, narrator and per-character alike.",
    templateNoteDetail: { label: "See the narrator framing", text: NARRATOR_MAIN_PROMPT_TEMPLATE },
    previewCue: "Adapts on narrator turns. Open it for what changes.",
  },
  ["char_description"]: {
    label: CHARACTER_PROMPT_SLOT_LABELS.description,
    oneLiner: "The active character's description, wrapped by this prompt's framing.",
    subtitle: "from the character card",
    glyph: BookOpen,
  },
  ["char_personality"]: {
    label: CHARACTER_PROMPT_SLOT_LABELS.personality,
    oneLiner: "The active character's personality summary.",
    subtitle: "from the character card",
    glyph: Drama,
  },
  ["scenario"]: {
    label: CHARACTER_PROMPT_SLOT_LABELS.scenario,
    oneLiner: "The scene or setting the character card declares.",
    subtitle: "from the character card",
    glyph: MapPin,
  },
  ["dialogue_examples"]: {
    label: CHARACTER_PROMPT_SLOT_LABELS.exampleMessages,
    oneLiner: "Example exchanges that teach the character's voice.",
    subtitle: "from the character card",
    glyph: ScrollText,
  },
  ["post_history"]: {
    label: CHARACTER_PROMPT_SLOT_LABELS.postHistoryInstructions,
    oneLiner: "A reminder placed after the conversation. The character's card can replace it in place.",
    subtitle: "reminder after the conversation",
    glyph: Sparkles,
  },
  ["persona"]: {
    label: "Persona",
    oneLiner: "Who YOU are in the scene. Your persona's description, then the other people in the room.",
    subtitle: "from your persona",
    glyph: CircleUser,
  },
  ["memory"]: {
    label: "Memory",
    oneLiner: "Long-term notes carried forward from earlier in the chat.",
    subtitle: "remembered past events",
    glyph: History,
  },
  ["databank"]: {
    label: DATABANK_SECTION_LABEL,
    oneLiner: "Passages retrieved from the documents attached to this chat, matched to what was just said.",
    subtitle: "from attached documents",
    glyph: FileText,
    // Retrieval runs every turn but delivers only on a HIT: no attached documents, or nothing above the
    // relevance floor, and the section renders nothing at all. Cued for the same reason
    // `guided_instruction` is — a row that reads "always on" while contributing nothing on most turns
    // misleads exactly the author trying to account for their context.
    firesCue: "when a document matches",
  },
  ["compact_summary"]: {
    label: "Summary",
    oneLiner: "The running summary of the conversation so far (from /compact).",
    subtitle: "conversation summary",
    glyph: Scroll,
  },
  ["guided_instruction"]: {
    label: "Guided instruction",
    oneLiner: "The wrapper that lands when you steer a generation (see Guided actions).",
    subtitle: "your steer, wrapped",
    glyph: Zap,
    // The assembler renders this slot ONLY when a guided steer resolved (`assemble.ts` →
    // `SERVER_MARKER_VALUE`'s `ctx.guidedInstruction`), so on an ordinary turn the row costs nothing and
    // contributes nothing. That is the one row where "always on" would misread, hence the cue.
    firesCue: "steered turns",
  },
  ["chat_history"]: {
    label: PRESET_CHAT_HISTORY_LABEL,
    oneLiner: "The conversation itself: the pivot everything sits before or after.",
    subtitle: "the conversation",
    glyph: MessagesSquare,
  },
  ["world_info_before"]: {
    label: "World info (before)",
    oneLiner: "World book entries positioned to sit before the conversation.",
    subtitle: "world book: before",
    glyph: Library,
  },
  ["world_info_after"]: {
    label: "World info (after)",
    oneLiner: "World book entries positioned to sit after the conversation.",
    subtitle: "world book: after",
    glyph: Library,
  },
};

/** The "manage it over there" door. Every carrier whose substance is authored elsewhere is authored in a
 *  Configuration-workspace COLLECTION (world info left the rail at R2), so the door carries a collection KIND
 *  and the consumer fires `openConfigTo`, which lands the reader on that library with its group already
 *  open rather than on a closed door. If a carrier's source is ever a rail SECTION again, this becomes a
 *  kinded union in the feature's `contract/` — not a second field here. */
interface CarrierManageDoor {
  readonly label: string;
  /** The collection's config GROUP id (`CONFIG_GROUP_IDS`, owner fork F-1) — spelled here because a
   *  cross-feature import of the owning feature's constant is dep-cruiser RED (every landed `openConfigTo`
   *  call site does the same); the closed union is what makes the spelling a compile fact. */
  readonly collection: ConfigGroupId;
}

/** Where a CARRIER's substance comes from, and where you go to manage it. `manage` is absent when the
 *  source is the conversation itself — there is nowhere to navigate, and a link to nothing is worse than
 *  none (§16 row 30: the link is a cross-SURFACE navigation echo, never a route fork). */
export interface CarrierAttribution {
  /** What flows in, stated as the reason this body is not editable here. */
  readonly sentence: string;
  readonly manage?: CarrierManageDoor | undefined;
}

/** The world-info library's collection kind (see {@link CarrierManageDoor.collection}). */
const WORLD_INFO_COLLECTION = "worldInfo";

/** The PLAIN markers — exactly the `MarkerType`s with no `template` field (the schema's own branch is the
 *  authority; no flag is invented). Derived, so a new plain marker fails `tsc` at the map below. */
type PlainMarker = Exclude<MarkerType, keyof typeof DEFAULT_MARKER_TEMPLATES>;

export const CARRIER_ATTRIBUTION: Record<PlainMarker, CarrierAttribution> = {
  ["chat_history"]: {
    sentence: "This is the conversation itself. Every message in the chat, spliced in at this point. There is nothing to write here.",
  },
  ["world_info_before"]: {
    sentence:
      "This content is pulled from World info and cannot be edited here, which entries are active is decided per chat, as the conversation triggers them.",
    manage: { label: "Manage in World info", collection: WORLD_INFO_COLLECTION },
  },
  ["world_info_after"]: {
    sentence:
      "This content is pulled from World info and cannot be edited here, which entries are active is decided per chat, as the conversation triggers them.",
    manage: { label: "Manage in World info", collection: WORLD_INFO_COLLECTION },
  },
};
