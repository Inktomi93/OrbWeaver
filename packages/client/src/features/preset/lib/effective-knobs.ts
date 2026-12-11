// The params deck's GHOST model — the pure half that turns the
// server's effective profile into what a KnobRow renders when a knob is left INHERITED.
//
// The values here are the funnel's own (`preset.resolveEffective`, D5) — the exact `resolveChat(params,
// capability)` a turn runs, labelled server-side by rung. This file re-derives NOTHING: it maps a
// provenance label onto its display gloss and picks which number the ghost thumb sits at. A client
// re-derivation of a knob's default is the drift `capability-panel-model.ts` already bans.
//
// The row shapes below are the MINIMAL structural mirror of the tRPC read (the `PresetForkRow` idiom —
// tRPC-inferred at the call site, never a re-declared contract): the effective wire view lives in
// `@orb/contracts/preset`.

import type { DeclaredRouteKey, GenerationCapability } from "@orb/contracts/inference";
import type { EffectiveKnob, ResponseCacheSettings } from "@orb/contracts/preset";
import { EFFECTIVE_PROVENANCES } from "@orb/contracts/preset";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { declaredRouteLabel } from "#lib";
import { PRESET_EFFORT_LABEL, resolvedForLabel } from "./preset-names.ts";
import type { SAMPLING_KNOB_CATALOG } from "./sampling-knob-catalog.ts";
import { SAMPLING_FLAG_LABELS, SAMPLING_KNOBS } from "./sampling-knob-catalog.ts";

export type EffectiveProfileRow = Pick<
  inferOutput<Trpc["preset"]["resolveEffective"]>,
  "cache" | "cacheWarnings" | "carriage" | "model" | "knobs" | "outputCoversThinking" | "route"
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
 *  A total record, so a new effective knob fails `tsc` until it has a name. */
const KNOB_LABELS: Readonly<Record<LabelledKnob, string>> = {
  effort: PRESET_EFFORT_LABEL,
  thinkingBudgetTokens: "Thinking budget",
  thinkingDisplay: "Reasoning display",
  reasoningMode: "Reasoning mode",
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

/** The samplers the route's SDK drops for this model, in the same words as the `honors …` list they narrow. */
export function unsentKnobLabels(unsent: readonly string[] | undefined): readonly string[] {
  return (unsent ?? []).map((knob) => knobWord(knob));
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
export function knobGhost(effective: EffectiveKnobRow | undefined): KnobGhost | null {
  if (effective === undefined || typeof effective.value !== "number") {
    return null;
  }
  return { value: effective.value, gloss: GHOST_GLOSSES[effective.provenance], modelDecides: !REQUEST_SENT_PROVENANCES.has(effective.provenance) };
}

/** The rungs whose value the request itself sends, so the model does not pick it: the sent window, and the floor a
 *  blank Max output materializes into the turn. */
const REQUEST_SENT_PROVENANCES: ReadonlySet<GhostProvenance> = new Set<GhostProvenance>([SENT_WINDOW_PROVENANCE, "floor"]);

/** The deck's provenance line per rung. `explicit`/`clamped` on an UNSET row means the profile
 *  is one debounce behind the edit that cleared it (the §4.4 settle-live lag): ghost the value it still resolves to,
 *  but claim no rung for it. */
const GHOST_GLOSSES: Readonly<Record<GhostProvenance, string | null>> = {
  explicit: null,
  clamped: null,
  modelDefault: "model default",
  floor: "default",
  [SENT_WINDOW_PROVENANCE]: "default",
  // Not sent: the server runs its own advertised value for an unset knob.
  serverDefault: SERVER_DEFAULT_GLOSS,
  [FULL_WINDOW_PROVENANCE]: "full window",
};

/** The CONTEXT readout's terse provenance suffix per rung (§7 — the `2048 default` column). `null`
 *  for an EXPLICIT value: "you set it" is what the absence of a suffix already says, and a badge on every row you
 *  touched is noise. Shares this file's rung vocabulary with the deck's ghost gloss so the two surfaces cannot drift on
 *  what a rung is called. */
const PROVENANCE_SUFFIXES: Readonly<Record<GhostProvenance, string | null>> = {
  explicit: null,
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

/** The route the readout previews, read after {@link resolvedForLabel}: the one the route selector would send the next
 *  turn on, which on a connection that offers several is not always the first. It names the route in the words the
 *  connection editor's route picker uses. */
export function previewRouteLabel(route: DeclaredRouteKey): string {
  return `on ${declaredRouteLabel(route)}`;
}
