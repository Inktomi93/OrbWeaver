import type { ControlKindWhere, PresetControlFieldWhere } from "../preset/controls.ts";

/** The knob a `sampling_knob_dropped` adjustment names: each preset control whose kind always reports its drop, and each
 *  whose registry entry says it does (`PRESET_CONTROLS` in `packages/contracts/src/preset/controls.ts`). A closed union
 *  rather than free text: the bus's raw-string pin admits exactly two anchored free-text keys and this is not one of them. */
export type AdjustedKnob = PresetControlFieldWhere<
  | { readonly kind: ControlKindWhere<{ readonly dropReport: "always" }> }
  | { readonly kind: ControlKindWhere<{ readonly dropReport: "per-entry" }>; readonly reportsDrop: true }
>;

/** How a knob reads to the user: its name as the preset deck prints it, and whether that name is a plural noun, so a sentence
 *  that takes the name for its subject agrees with it. The number is stated beside the name because no rule reads it off the
 *  words ("Word bias" is one knob, "Banned phrases" are several). One home for every surface that names a knob, exhaustive
 *  over {@link AdjustedKnob}, so a new knob is named, and given its number, here before it can reach a notice. */
export const ADJUSTED_KNOB_NAMES: Readonly<Record<AdjustedKnob, { readonly label: string; readonly plural: boolean }>> = {
  adaptiveDecay: { label: "Adaptive-P decay", plural: false },
  adaptiveTarget: { label: "Adaptive-P target", plural: false },
  banEos: { label: "Ban end of reply", plural: false },
  bannedStrings: { label: "Banned phrases", plural: true },
  carryReasoning: { label: "Reasoning carry", plural: false },
  dryAllowedLength: { label: "DRY allowed length", plural: false },
  dryBase: { label: "DRY base", plural: false },
  dryMultiplier: { label: "DRY strength", plural: false },
  dryPenaltyLastN: { label: "DRY range", plural: false },
  drySequenceBreakers: { label: "DRY sequence breakers", plural: true },
  dynatempExponent: { label: "Dynamic temperature exponent", plural: false },
  dynatempRange: { label: "Dynamic temperature range", plural: false },
  frequencyPenalty: { label: "Frequency penalty", plural: false },
  logitBias: { label: "Word bias", plural: false },
  logprobs: { label: "Token scores", plural: true },
  minKeep: { label: "Min keep", plural: false },
  minP: { label: "Min-P", plural: false },
  mirostatEta: { label: "Mirostat eta", plural: false },
  mirostatMode: { label: "Mirostat", plural: false },
  mirostatTau: { label: "Mirostat tau", plural: false },
  parallelToolCalls: { label: "Parallel tool calls", plural: true },
  presencePenalty: { label: "Presence penalty", plural: false },
  providerContextCompression: { label: "Provider chat shortening", plural: false },
  repetitionPenalty: { label: "Repetition penalty", plural: false },
  repetitionPenaltyRange: { label: "Repetition range", plural: false },
  replyMedia: { label: "Reply pictures", plural: true },
  samplerOrder: { label: "Sampler order", plural: false },
  seed: { label: "Seed", plural: false },
  slopList: { label: "Slop list", plural: false },
  slopStrength: { label: "Slop strength", plural: false },
  smoothingCurve: { label: "Smoothing curve", plural: false },
  smoothingFactor: { label: "Smoothing factor", plural: false },
  stop: { label: "Stop sequences", plural: true },
  temperature: { label: "Temperature", plural: false },
  thinkingBudgetTokens: { label: "Thinking budget", plural: false },
  topA: { label: "Top-A", plural: false },
  topK: { label: "Top-K", plural: false },
  topNSigma: { label: "Top-nσ", plural: false },
  topP: { label: "Top-P", plural: false },
  typicalP: { label: "Typical-P", plural: false },
  wordLists: { label: "Word lists", plural: true },
  xtcProbability: { label: "XTC chance", plural: false },
  xtcThreshold: { label: "XTC threshold", plural: false },
};

function isAdjustedKnob(key: string): key is AdjustedKnob {
  return Object.hasOwn(ADJUSTED_KNOB_NAMES, key);
}

/** Every {@link AdjustedKnob}. Read off the keys of the total {@link ADJUSTED_KNOB_NAMES}, so the list and the type
 *  cannot name different knobs. */
export const ADJUSTED_KNOBS: readonly AdjustedKnob[] = Object.keys(ADJUSTED_KNOB_NAMES).filter(isAdjustedKnob);

/** Why a list knob's drop happened, when the user can act on it. A closed union, never free text: the chat bus
 *  reaches every member of the room, and the phrases and list names themselves are the host's. For banned phrases,
 *  `sequence` = the server cannot ban the phrase as a sequence mid-sentence (llama.cpp bans every token of a phrase; vLLM
 *  bans only its space-less form) and `tokenizer` = the server's tokenizer could not be asked, so no phrase could be
 *  checked. For the word lists and the slop list, `missing-list` = the preset names a list the Word lists library does
 *  not hold. Orbweaver's own phrase ban keeps one phrase it cut: `kept-after-retries` = the model wrote it again at one
 *  place after every retry there, and `reply-out-of-retries` = the reply used up its retries. For the slop list,
 *  `no-names` = the user's own server pushes its phrases down only in a turn that states the names to leave alone, and
 *  this one states none (the preset screen's preview). For a ban in a word list (`wordLists`) or among the preset's own
 *  phrases (`bannedStrings`), `name-in-room` = the phrase is the name of someone in this chat, and names are never
 *  banned (D358), so that ban was skipped. A drop with no cause is the connection taking the knob nowhere (for the
 *  lists, a metered service). */
export const KNOB_DROP_CAUSES = ["sequence", "tokenizer", "missing-list", "kept-after-retries", "reply-out-of-retries", "no-names", "name-in-room"] as const;
export type KnobDropCause = (typeof KNOB_DROP_CAUSES)[number];

/** Where the response prefill the turn's tools stood down was written (`tail_prefill_suppressed_by_tools`): `preset` = a
 *  section of the preset the turn ran, `chat` = one of the chat's own injections. The host's notice opens that place. A
 *  prefill written anywhere else (lore, a persona, a card's note) names no home, so its notice offers no door. A closed
 *  union, never the section's key: a key can be imported text, and the bus is the room's. */
export const PREFILL_HOMES = ["preset", "chat"] as const;
export type PrefillHome = (typeof PREFILL_HOMES)[number];
