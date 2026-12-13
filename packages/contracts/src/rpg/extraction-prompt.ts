// @orb/contracts/rpg/extraction-prompt — the PER-PLANE PROMPT-FRAGMENT REGISTRY. Pure data + pure fragment
// builders (no I/O, no domain) — homed WITH the extraction shapes
// they teach, beside the schema they enforce (`./extraction`, `./config`, `./tools`).
//
// WHY A REGISTRY, NOT TWO TEMPLATE LITERALS: `plot`, `widgets`,
// per-npc `customFields`/`emoji`, the structured `day` counter were renderable + schema-writable planes the
// model was NEVER PROMPTED for, because the plane prose was hand-composed in two monolithic system-prompt
// strings (the structured extraction + the cheap tool round) that drifted from the schema. Home the teaching fragment
// WITH its plane: BOTH system prompts COMPOSE from this ONE table, so a plane can't be schema-writable but
// prompt-silent — and a NEW plane is a ROW.
//
// THE RULE: every top-level
// `rpgExtractionSchema` key has a registry row, or a new writable plane is prompt-silent; `everyRow` makes a missing
// row a `tsc` error.
//
// THE DECEPTION CLAUSE: on a DECEPTION-ACTIVE game every fragment is prefixed with
// the surface-only standing clause — the tracker records the players' SURFACE reality, never a hidden truth,
// so the hidden layer lives only in the reasoning channel + the host's reveal-eye (member-safe by
// construction). Deception-gated — a non-deception game composes
// byte-identically to the ungated per-plane prose.
//
// THE BYTES ARE DATA. Every model-facing string of this module is a slot row in `./prose.ts`, resolved against `ExtractionPromptContext.prose` — the GM PRESET's
// `promptConfig.prose`, authored in the preset Templates tab. What stays here is the ASSEMBLY: which clause
// fires for which config, what the per-game tokens expand to, and the composition order. An ABSENT override
// resolves to the shipped default, so a game whose host has edited nothing composes byte-identically to the
// unedited prompt.
//
// THE STATE-TRACKING GUIDE — the "be thorough, the panel should reflect the FULL richness of the narration"
// addendum, the per-turn coverage lifter — is the `rpg.extract.stateTrackingGuide` slot, pushed by
// `composePlaneTeaching` — so it rides BOTH write surfaces (the structured extraction + the cheap tool round,
// and with them the host resync) and NEITHER narration prompt. Its bytes are FROZEN: a measurement against
// reworded text measures the rewording, not the guide.
import type { ProseOverrides } from "#prose-slot";
import type { RpgGameConfig } from "./config.ts";

/** The context a fragment builder reads: the game config (feature gates, cast-field defs + hints, dateMode)
 *  and the turn's resolved PROSE overrides. A fragment
 *  returns `null` when its plane is OFF for this game (the feature-gated arm) — the composer drops a null row. */
export interface ExtractionPromptContext {
  readonly config: RpgGameConfig;
  /** The GM PRESET's model-facing overrides for the extraction seam, threaded
   *  whole exactly as `LiteReminderInput.prose` is. Every string below resolves through it, so a host edit in
   *  the preset Templates tab lands on the write surface. ABSENT ⇒ `{}` ⇒ every fragment is byte-identical to
   *  the shipped default, which is what keeps `RPG_BASELINE_TOOL_DESCRIPTIONS` (built at module load,
   *  with no game and therefore no preset in scope) and every hand-built test context honest. */
  readonly prose?: ProseOverrides | undefined;
}

// ══════════════════════════════════════════════════════════════════════════════════════════════════════════
// The enriched TOOL DESCRIPTIONS, as TEMPLATES.
// ══════════════════════════════════════════════════════════════════════════════════════════════════════════
// The strings must be TEMPLATES: a static "poolDeltas: spend/restore named pools like
// Mana/Stamina" teaches a vocabulary this game may not have and stays silent about the one it does. So each
// description is BUILT per game, interpolating that game's own tracker defs BY NAME AND HOST GLOSS.
//
// ONE HOME, two consumers: the per-call WIRE tools (the tool round + the folded turn, which build against a
// resolved game) and the tool-use REGISTRY defs (which have no game in scope and take the empty-config
// baseline). A drift between "what the tool says" and "what the plane teaching says" is the class this
// registry exists to make impossible.
