// The user's words for the compose axes and for why one does not carry: a conflict row a turn collided on, a planner that
// refused the axis, or a route with no chat api. Total records over the contracts tuples, so a new axis, row or refusal
// code fails `tsc` until it has words. The chat failure line and the preset readout both read them.

import type { AxisRefusalCode, ComposeAxis, ConflictRowId } from "@orb/contracts/inference";

/** What each conflict row asks of a turn that the route cannot give, as the clause after "can't send this turn:". */
export const CONFLICT_ROW_WORDS: Readonly<Record<ConflictRowId, string>> = {
  "prefill-stamp-with-tools": "a reply that continues your last message can't also offer tools",
  "prefill-suppresses-thinking": "this server answers nothing when it continues your last message with thinking on",
  "manual-thinking-forced-choice": "a thinking budget can't run while a tool call is required",
  "manual-thinking-forced-carrier": "a thinking budget can't run while the answer must come as a tool call",
  "thinking-forced-choice": "this protocol can't require a tool call while thinking is on",
  "thinking-forced-carrier": "this protocol can't send the answer as a required tool call while thinking is on",
  "prefill-native-format": "a reply that continues your last message can't use structured output",
  "prefill-native-format-with-tools": "a reply that continues your last message can't use structured output beside tools",
  "prefill-with-thinking": "this model can't continue your last message while thinking is on",
  "reasoning-forbids-tools": "tools need thinking off on this protocol",
  "reasoning-forbids-tool-carriers": "an answer sent as a tool call needs thinking off on this protocol",
  "tools-uncarried-offered": "this protocol carries no tools",
  "tools-uncarried-required": "this turn needs its tools, and this protocol carries none",
  "continue-uncarried": "this protocol can't continue your last message",
  "forced-choice-beside-native-format": "this protocol can't require a tool call beside structured output",
};

/** Why an axis does not carry a preset's settings on the connection, as the clause after the axis's name. */
export const AXIS_REFUSAL_WORDS: Readonly<Record<AxisRefusalCode, string>> = {
  ...CONFLICT_ROW_WORDS,
  "planner-refused": "this connection's protocol can't spell these settings",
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
