import type { GenerationCapability, ReasoningOffMode } from "@orb/contracts/inference";
import { REASONING_OFF_DEFAULT } from "@orb/contracts/inference";

/** MAY a request force SOME tool call (`required`)? `tools.requiredChoice`, absent ⇒ true: the refusal is a
 *  documented per-model or per-server fact, never the default. The wire downgrades a refused form to `auto`. */
export function acceptsRequiredToolChoice(capability: GenerationCapability): boolean {
  return capability.tools?.requiredChoice !== false;
}

/** MAY a request force ONE NAMED tool? `tools.namedChoice`, absent ⇒ true. The forced-tool structured vehicle names
 *  its tool, so it reads this too. */
export function acceptsNamedToolChoice(capability: GenerationCapability): boolean {
  return capability.tools?.namedChoice !== false;
}

/** MAY a request tell the model to call NO tool (`none`)? `tools.noneChoice`, absent ⇒ true. The structured plan
 *  withdraws the offered tools where it cannot. */
export function acceptsNoneToolChoice(capability: GenerationCapability): boolean {
  return capability.tools?.noneChoice !== false;
}

/** How this model turns reasoning off (`reasoning.offMode`). Absent ⇒ {@link REASONING_OFF_DEFAULT}. */
export function reasoningOffModeOf(capability: GenerationCapability): ReasoningOffMode {
  return capability.reasoning.offMode ?? REASONING_OFF_DEFAULT;
}

/** Is a replayed thinking block valid only while everything before it is unchanged (`reasoning.prefixBound`)?
 *  Absent ⇒ false: the model accepts an edited prefix. */
export function bindsThinkingToPrefix(capability: GenerationCapability): boolean {
  return capability.reasoning.prefixBound === true;
}

/** Can a prefix edit before a carried thinking block NOT fail the turn on this route (`reasoning.prefixEditSafe`)?
 *  Absent ⇒ false: the route may send a stale block the API refuses. */
export function survivesPrefixEdit(capability: GenerationCapability): boolean {
  return capability.reasoning.prefixEditSafe === true;
}

/** MAY a mid-conversation system row carry `clearAt: "next_user_message"` on this wire (`turns.clearAt`)? */
export function acceptsTurnScopedSystem(capability: GenerationCapability): boolean {
  return capability.turns?.clearAt === true;
}
