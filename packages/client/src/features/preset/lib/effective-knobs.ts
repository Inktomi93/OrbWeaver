// The params deck's GHOST model — the pure half that turns the
// server's effective profile into what a KnobRow renders when a knob is left INHERITED.
//
// The values here are the funnel's own (`preset.resolveEffective`, D5) — the exact `resolveChat(params,
// capability)` a turn runs, labelled server-side by rung. This file re-derives NOTHING: it maps a
// provenance label onto its display gloss and picks which number the ghost thumb sits at. A client
// re-derivation of quality→knob defaults is the drift `capability-panel-model.ts` already bans (a
// `QUALITY_SAMPLING` import in `features/preset` is the review flag, §12).
//
// The row shapes below are the MINIMAL structural mirror of the tRPC read (the `PresetForkRow` idiom —
// tRPC-inferred at the call site, never a re-declared contract): the effective wire view lives in
// `@orb/contracts/preset`.

import type { DeclaredRouteKey, GenerationCapability } from "@orb/contracts/inference";
import { describeDeclaredRoute } from "@orb/contracts/inference";
import type { EffectiveKnob, ResponseCacheSettings } from "@orb/contracts/preset";
import { EFFECTIVE_PROVENANCES } from "@orb/contracts/preset";
import { modelDisplayName } from "@orb/kit/model-name";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { PRESET_EFFORT_LABEL } from "./preset-names.ts";
import type { SAMPLING_KNOB_CATALOG } from "./sampling-knob-catalog.ts";
import { SAMPLING_FLAG_LABELS, SAMPLING_KNOBS } from "./sampling-knob-catalog.ts";

export type EffectiveProfileRow = Pick<
  inferOutput<Trpc["preset"]["resolveEffective"]>,
  "cache" | "cacheWarnings" | "carriage" | "model" | "knobs" | "outputCoversThinking" | "qualityMapping" | "route"
>;

/** The client-supplied rung for Max context on a route whose window the request sends: unset, the resolved window
 *  is the value sent, so it is a plain default rather than the model's full window. */
export const SENT_WINDOW_PROVENANCE = "sentWindow";

/** The ONE other client-supplied rung (`params-limits.tsx`): `maxContextTokens` is OUR history soft-cap, not a wire
 *  knob, so it never enters `resolveChat` and the honest ghost is the model's own window off the capability. Named as
 *  its own rung so it can never be read as a funnel claim. */
export const FULL_WINDOW_PROVENANCE = "window";

/** Every rung a ghost or a readout row can name: the funnel's own, then the two the client supplies for Max context. */
const GHOST_PROVENANCES = [...EFFECTIVE_PROVENANCES, FULL_WINDOW_PROVENANCE, SENT_WINDOW_PROVENANCE] as const;
type GhostProvenance = (typeof GHOST_PROVENANCES)[number];

/** The ghost also accepts client-only window provenance; its value still derives the actual wire reading. */
export type EffectiveKnobRow = Pick<WireKnobReading, "value"> & { readonly provenance: GhostProvenance };

type WireKnobReading = NonNullable<EffectiveProfileRow["knobs"][keyof EffectiveProfileRow["knobs"]]>;

export const RESPONSE_REPLAY_CHOICES = ["inherit", "off", "on"] as const;
export const RESPONSE_REPLAY_LABELS: Readonly<Record<(typeof RESPONSE_REPLAY_CHOICES)[number], string>> = {
  inherit: "Inherit connection settings",
  off: "Off",
  on: "Request replay",
};

/** Unset preserves intentional connection-header opt-in; explicit off is a different intent. */
export function responseReplayChoice(settings: ResponseCacheSettings | undefined): (typeof RESPONSE_REPLAY_CHOICES)[number] {
  if (settings === undefined) {
    return "inherit";
  }
  return settings.enabled ? "on" : "off";
}

/** A resolved knob the deck's sampling catalog does not name, and the Context row the readout adds. */
type LabelledKnob = Exclude<EffectiveKnob, keyof typeof SAMPLING_KNOB_CATALOG | keyof typeof SAMPLING_FLAG_LABELS> | "maxContextTokens";

/** The DISPLAY name for one resolved knob the deck does not name. The read is keyed by SCHEMA names
 *  (`maxOutputTokens`), and a readout that prints those is showing the eye a wire identifier instead of a datum label.
 *  A total record, so a new effective knob fails `tsc` until it has a name. ONE home: the readout rows and the
 *  quality-mapping gloss both read it, so the surfaces cannot drift on what a knob is called. */
const KNOB_LABELS: Readonly<Record<LabelledKnob, string>> = {
  effort: PRESET_EFFORT_LABEL,
  thinkingBudgetTokens: "Thinking budget",
  thinkingDisplay: "Reasoning display",
  maxOutputTokens: "Max output",
  maxContextTokens: "Context",
  verbosity: "Verbosity",
  replyMedia: "Reply pictures",
};

/** What a knob's row says while the server's Mirostat branch replaces it: the value still rides, and nothing runs it. */
export const MIROSTAT_SKIPPED_GLOSS = "not run while Mirostat is on";

/** The knobs the server will not run this turn because the effective Mirostat mode is on: the capability's own
 *  list for this server (`sampling.mirostatSkips`), read against the funnel's resolved mode. */
export function mirostatSkipped(effective: EffectiveProfileRow | undefined, skips: readonly string[] | undefined): ReadonlySet<string> {
  const mode = effective?.knobs["mirostatMode"]?.value;
  return typeof mode === "number" && mode > 0 ? new Set(skips ?? []) : new Set();
}

const SERVER_DEFAULT_GLOSS = "server default";

/** A sampling knob reads as the deck names it; the rest read as {@link KNOB_LABELS}; a key the read carries that
 *  neither names prints itself. Sentence case: this is a row label. */
export function knobLabel(knob: string): string {
  const deck = SAMPLING_KNOBS.find((spec) => spec.key === knob)?.label ?? (isFlagKnob(knob) ? SAMPLING_FLAG_LABELS[knob] : undefined);
  return deck ?? (isLabelledKnob(knob) ? KNOB_LABELS[knob] : knob);
}

function isLabelledKnob(knob: string): knob is LabelledKnob {
  return Object.hasOwn(KNOB_LABELS, knob);
}

/** The same knob name inside a running sentence or list (`effort high · temp 1.0`): lowercased, except an
 *  unmapped key, which prints itself. */
function knobWord(knob: string): string {
  const label = knobLabel(knob);
  return label === knob ? knob : label.toLowerCase();
}

function isFlagKnob(knob: string): knob is keyof typeof SAMPLING_FLAG_LABELS {
  return Object.hasOwn(SAMPLING_FLAG_LABELS, knob);
}

/** Sampling-capability keys that state a fact about other knobs rather than name one (`exclusive` pairs knobs a
 *  model refuses together; `mirostatSkips` lists knobs Mirostat replaces), so the honors list never prints them. */
const SAMPLING_CONSTRAINT_KEYS: ReadonlySet<string> = new Set(["exclusive", "mirostatSkips"] satisfies (keyof GenerationCapability["sampling"])[]);

/** The Capability card's `honors …` list: one knob word per sampling key the capability advertises. */
export function honoredKnobLabels(sampling: Readonly<Record<string, unknown>>): readonly string[] {
  return Object.keys(sampling)
    .filter((key) => !SAMPLING_CONSTRAINT_KEYS.has(key))
    .map((knob) => knobWord(knob));
}

/** What a KnobRow needs to paint its inherited state: the number to ghost at + the provenance gloss. */
export interface KnobGhost {
  /** The effective value the ghost thumb sits at (and the twin shows as its placeholder). */
  readonly value: number;
  /** The terse provenance line under the track — `null` when there is nothing non-obvious to say. */
  readonly gloss: string | null;
  /** `false` when the request sends this default itself, so the model does not pick it. */
  readonly modelDecides: boolean;
}

/** The clamp gloss for an EXPLICIT knob the capability moved — decision-load-bearing, so it stays VISIBLE
 *  (never behind a hover hint, §4.1). `null` when the stored value survived the funnel intact. */
export function clampGloss(effective: EffectiveKnobRow | undefined, bounds: { readonly min: number; readonly max: number }): string | null {
  if (effective === undefined || effective.provenance !== "clamped" || typeof effective.value !== "number") {
    return null;
  }
  const at = effective.value;
  if (at === bounds.max) {
    return `clamped to ${at}: this model's max`;
  }
  if (at === bounds.min) {
    return `clamped to ${at}: this model's min`;
  }
  return `clamped to ${at}`;
}

/** The ghost for an UNSET knob: the funnel's own value + the rung that produced it, in the deck's terse
 *  vocabulary. `null` when the funnel emits nothing for this knob on this model — the honest empty (there
 *  is no default to show, so the row simply carries no ghost rather than inventing one). */
export function knobGhost(effective: EffectiveKnobRow | undefined, quality: string | undefined): KnobGhost | null {
  if (effective === undefined || typeof effective.value !== "number") {
    return null;
  }
  return { value: effective.value, gloss: ghostGloss(effective.provenance, quality), modelDecides: !REQUEST_SENT_PROVENANCES.has(effective.provenance) };
}

/** The rungs whose value the request itself sends, so the model does not pick it: the sent window, and the floor a
 *  blank Max output materializes into the turn. */
const REQUEST_SENT_PROVENANCES: ReadonlySet<GhostProvenance> = new Set<GhostProvenance>([SENT_WINDOW_PROVENANCE, "floor"]);

/** The deck's provenance line per rung, given the dial's level. `explicit`/`clamped` on an UNSET row means the profile
 *  is one debounce behind the edit that cleared it (the §4.4 settle-live lag): ghost the value it still resolves to,
 *  but claim no rung for it. */
const GHOST_GLOSSES: Readonly<Record<GhostProvenance, (quality: string | undefined) => string | null>> = {
  explicit: () => null,
  clamped: () => null,
  quality: (quality) => (quality === undefined ? "← quality" : `← quality (${quality})`),
  modelDefault: () => "model default",
  floor: () => "default",
  [SENT_WINDOW_PROVENANCE]: () => "default",
  // Not sent: the server runs its own advertised value for an unset knob.
  serverDefault: () => SERVER_DEFAULT_GLOSS,
  [FULL_WINDOW_PROVENANCE]: () => "full window",
};

function ghostGloss(provenance: GhostProvenance, quality: string | undefined): string | null {
  return GHOST_GLOSSES[provenance](quality);
}

/** The CONTEXT readout's terse provenance suffix per rung (§7 — the `2048 default` / `high ← quality` column). `null`
 *  for an EXPLICIT value: "you set it" is what the absence of a suffix already says, and a badge on every row you
 *  touched is noise. Shares this file's rung vocabulary with the deck's ghost gloss so the two surfaces cannot drift on
 *  what a rung is called. */
const PROVENANCE_SUFFIXES: Readonly<Record<GhostProvenance, string | null>> = {
  explicit: null,
  quality: "← quality",
  modelDefault: "model default",
  floor: "default",
  [SENT_WINDOW_PROVENANCE]: "default",
  [FULL_WINDOW_PROVENANCE]: "window",
  serverDefault: SERVER_DEFAULT_GLOSS,
  clamped: "clamped",
};

/** The readout's suffix for one resolved row's rung. */
export function provenanceSuffix(provenance: GhostProvenance): string | null {
  return PROVENANCE_SUFFIXES[provenance];
}

/** WHICH MODEL the effective read resolved against, in the ONE grammar both surfaces state it in — the
 *  CONTEXT readout's own line (`EffectiveProfile`, which appends `· chat role`) and the editor header's
 *  provenance chip (G7), whose sanctioned echo exists because the LIST can be a closed sheet and the
 *  CONTEXT panel can be away, so the fact must survive where the preset is named.
 *
 *  It is a FUNCTION, not two literals, because the header's earlier spelling — the bare `for <model>` —
 *  read as a claim about the PRESET ("this preset is for anthropic/…") rather than a statement about the
 *  numbers beside it (crunch-list O-2). "resolved for" is the readout's verb, and a resolution is exactly
 *  what happened: `preset.resolveEffective` ran against the caller's current chat model. Two hand-typed
 *  spellings of one fact is how that misreading got in; one home is how it stays out.
 *
 *  IT NAMES THE MODEL, IT DOES NOT QUOTE ITS PATH (#115). A self-hosted engine reports a 106-character
 *  local weights path, and this line printed it verbatim — twice in one panel, ~100px apart, wrapping the
 *  chip and the gloss. The fix is NEW VOCABULARY, not a dedup: O-2 rules the GRAMMAR ("resolved for X" is a
 *  statement about the numbers, not a claim about the preset) and that grammar is untouched — only the
 *  rendering of X changed, to `@orb/kit/model-name`'s display derivation. Callers keep `effective.model`
 *  and gloss the full identifier where it belongs (a `title`), so nothing is lost. */
export function resolvedForLabel(model: string): string {
  return `resolved for ${modelDisplayName(model)}`;
}

/** The route the readout previews, read after {@link resolvedForLabel}: the one the route selector would send the next
 *  turn on, which on a connection that offers several is not always the first. It names the route in the words the
 *  connection editor's route picker uses. */
export function previewRouteLabel(route: DeclaredRouteKey): string {
  return `on ${describeDeclaredRoute(route)}`;
}

/** The dial's OFF arm, as the deck AND the readout state it (owner ruling O-18). "No quality" is a REAL,
 *  named arm of the dropdown — it is stored as the ABSENCE of `params.quality`, which is the funnel's own
 *  off arm (nothing is fed; see `qualitySelectValue`'s header for why absence and not a fourth enum) — so
 *  the surface that reads the dial must SAY so rather than rendering the mapping row away. A hidden row is
 *  how "off" and "the read hasn't landed" became indistinguishable. */
const QUALITY_OFF_GLOSS = "quality off: knobs are what you set";

/** The QUALITY cluster's MAPPING DATUM (§4 cluster 1, the mock's `deep → effort high · temp 1.0`) — the
 *  server's projection of the dial's own table, formatted. Never a client re-mapping of quality→axes (the
 *  drift `capability-panel-model.ts` bans), and never derived from the funnel's OUTPUT either: the previous
 *  spelling filtered for knobs the funnel attributed to the dial, so a dial whose knobs were all overridden
 *  rendered "every knob the dial feeds is overridden" — an override STATUS where the mock asks for the
 *  mapping (side-eye F-15). What the dial does is a fact about the dial; the override note rides beside it.
 *
 *  `null` with no dial set, or before the read lands — nothing to state, and in particular NOT a claim
 *  about the connection. It used to say "<dial> — connect a chat model to see what it maps onto" whenever
 *  the profile was absent, which (like `CapabilityGate`'s deleted empty state, same F-02 class) was a
 *  PENDING-only flash: `preset.resolveEffective` resolves against whatever chat model the caller has and
 *  THROWS when routing is broken, so an absent profile is a read that has not landed or one that failed —
 *  never the settled fact "you have no chat model". The failure is already stated ONCE, by the gate that
 *  owns it; a second, wronger spelling of it under the dial is exactly the drift this header forbade. */
export function qualityMappingGloss(profile: EffectiveProfileRow | undefined, quality: string | undefined): string | null {
  if (quality === undefined) {
    return QUALITY_OFF_GLOSS;
  }
  const mapping = profile?.qualityMapping;
  if (mapping === undefined || mapping === null) {
    return null;
  }
  const parts = mapping.entries.map((entry) => `${knobWord(entry.knob)} ${String(entry.value)}`);
  return `${mapping.quality} → ${parts.join(" · ")}`;
}

/** Which of the dial's knobs a stored explicit value currently OVERRIDES — the status half the mapping
 *  gloss deliberately no longer carries. `null` when the dial is unset or nothing overrides it.
 *
 *  FILE-LOCAL: `qualityDeckGloss` below is now its only caller (the deck stopped rendering the two halves
 *  as two lines and reads the joined one instead). It stays a separate derivation — that separation is the
 *  F-15 ruling — but it is no longer part of this module's surface. */
function qualityOverrideGloss(profile: EffectiveProfileRow | undefined): string | null {
  const mapping = profile?.qualityMapping;
  if (mapping === undefined || mapping === null) {
    return null;
  }
  const overridden = mapping.entries.filter((entry) => profile?.knobs[entry.knob]?.provenance === "explicit").map((entry) => knobWord(entry.knob));
  if (overridden.length === 0) {
    return "explicit knobs below override this";
  }
  return `${overridden.join(" · ")} set explicitly below: the dial no longer feeds ${overridden.length === 1 ? "it" : "them"}`;
}

/** The DECK's quality line — ONE line, the mock's own ("deep → effort high · temp 1.0 — explicit knobs
 *  below override this"), incl. the temperature the mapping defines. The two halves stay SEPARATE
 *  derivations above (the mapping is a fact about the dial, the override note is status — side-eye F-15's
 *  distinction, which is about what each half SAYS, not about how many lines it takes); only the rendering
 *  joins them, because two stacked micro-lines under one control is the "crunchy" the owner named
 *  (crunch-list 5). The readout keeps the halves apart — it has a whole labelled group for the mapping. */
export function qualityDeckGloss(profile: EffectiveProfileRow | undefined, quality: string | undefined): string | null {
  const mapping = qualityMappingGloss(profile, quality);
  const override = qualityOverrideGloss(profile);
  if (mapping === null) {
    return override;
  }
  return override === null ? mapping : `${mapping}: ${override}`;
}
