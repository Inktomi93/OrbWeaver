// The user's words for the compose axes and for why one does not carry: a conflict row a turn collided on, a planner that
// refused the axis, or a route with no chat api. Total records over the contracts tuples, so a new axis, row or refusal
// code fails `tsc` until it has words. The chat failure line and the preset readout both read them.

import type { AxisRefusalCode, AxisTraits, CandidateTag, ComposeAxis, ConflictRowId } from "@orb/contracts/inference";

/** What each conflict row asks of a turn that the route cannot give, as the clause after "can't send this turn:". */
export const CONFLICT_ROW_WORDS: Readonly<Record<ConflictRowId, string>> = {
  "prefill-stamp-with-tools": "a reply that continues your last message can't also offer tools",
  "prefill-suppresses-thinking": "this server answers nothing when it continues your last message with thinking on",
  "manual-thinking-forced-choice": "a thinking budget can't run while a tool call is required",
  "manual-thinking-forced-carrier": "a thinking budget can't run while the answer must come as a tool call",
  "thinking-forced-choice": "this route can't require a tool call while thinking is on",
  "thinking-forced-carrier": "this route can't send the answer as a required tool call while thinking is on",
  "prefill-native-format": "a reply that continues your last message can't use structured output",
  "prefill-native-format-with-tools": "a reply that continues your last message can't use structured output beside tools",
  "prefill-with-thinking": "this model can't continue your last message while thinking is on",
  "reasoning-forbids-tools": "tools need thinking off on this route",
  "reasoning-forbids-tool-carriers": "an answer sent as a tool call needs thinking off on this route",
  "tools-uncarried-offered": "this route carries no tools",
  "tools-uncarried-required": "this turn needs its tools, and this route carries none",
  "continue-uncarried": "this route can't continue your last message",
  "forced-choice-beside-native-format": "this route can't require a tool call beside structured output",
};

/** Why an axis does not carry a preset's settings on the connection, as the clause after the axis's name. */
export const AXIS_REFUSAL_WORDS: Readonly<Record<AxisRefusalCode, string>> = {
  ...CONFLICT_ROW_WORDS,
  "planner-refused": "this connection's route can't spell these settings",
  "no-chat-api": "this connection has no chat protocol",
};

/** Each compose axis by the name a person knows it under. */
export const COMPOSE_AXIS_LABELS: Readonly<Record<ComposeAxis, string>> = {
  turns: "Reply continuation",
  reasoning: "Reasoning",
  structured: "Structured output",
  tools: "Tools",
  sampling: "Sampling",
  cache: "Prompt caching",
};

/** What each trait a carried axis took tells the wire, as the clause after the axis's name; `null` for the quiet trait that says
 *  nothing happened (no tools, no markers, stock samplers). Total over each axis's traits, so a new one fails `tsc` until it has
 *  words. */
export const AXIS_TRAIT_WORDS: { readonly [A in ComposeAxis]: Readonly<Record<AxisTraits[A], string | null>> } = {
  turns: {
    closed: null,
    "continue-final-message": "your last message is continued with the server's continue flag",
    "prefix-flag": "your last message is continued with the server's prefix flag",
    "native-prefill": "your last message is continued natively",
    "plain-trailing-row": "your last message is sent as a plain message the model may not continue",
    "continue-uncarried": "your last message is continued as asked, though this route can't carry it",
  },
  reasoning: { unsent: null, off: "thinking is sent off", on: "thinking is sent on", "manual-budget": "thinking is sent on with a token budget" },
  structured: {
    none: null,
    native: "the answer comes as the server's own structured output",
    "forced-tool": "the answer comes as a required tool call",
    "offered-tool": "the answer comes as an offered tool call",
  },
  tools: { absent: null, offered: "tools are offered", required: "the turn's tools are required", forced: "a tool call is required" },
  sampling: { stock: null, stated: "your sampler settings are sent" },
  cache: { none: null, markers: "cache markers are placed in the prompt", "automatic-request": "the whole request asks for caching" },
};

/** Why a carried axis took the candidate it did: a fallback is the route's answer when it could not carry what the preset asked. */
export const CANDIDATE_TAG_WORDS: Readonly<Record<CandidateTag, string | null>> = {
  demanded: null,
  fallback: "a fallback, because the route can't carry what the preset asked",
};

/** The readout's line for the samplers a preset sets that this route drops: they are the preset's own values, named as such. */
export function unsentSamplersLine(labels: readonly string[]): string {
  const last = labels.at(-1);
  const names = labels.length < 2 ? (last ?? "") : `${labels.slice(0, -1).join(", ")} and ${last}`;
  return `Your ${names} ${labels.length === 1 ? "isn't" : "aren't"} sent on this route`;
}
