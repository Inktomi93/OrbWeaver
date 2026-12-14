import type { RoleHandling, SamplerKnob, ServerFactFix, UserRoleHandling } from "@orb/contracts/inference";
import { isStricterRoleHandling, PARALLEL_TOOL_CALLS_FIELD, SAMPLER_KNOBS, USER_ROLE_HANDLING } from "@orb/contracts/inference";

/** The level a roles fix states for a turn that ran at `ran`: the next level a user can pick that is stricter, or
 *  `undefined` when the turn already ran at the strictest. */
export function stricterRoleHandling(ran: RoleHandling): UserRoleHandling | undefined {
  return USER_ROLE_HANDLING.find((level) => isStricterRoleHandling(level, ran));
}

/** The fact a refused request field states: the sampler sent under that key on this route (`sentKeys`, each knob's key
 *  there), or the parallel-calls field. `null` for any other field, which no fix on the connection reaches. */
export function refusedFieldFact(field: string, sentKeys: Readonly<Record<SamplerKnob, string>>): ServerFactFix | null {
  if (field === PARALLEL_TOOL_CALLS_FIELD) {
    return { kind: "parallel-control" };
  }
  const knob = SAMPLER_KNOBS.find((candidate) => sentKeys[candidate] === field);
  return knob === undefined ? null : { kind: "sampler", knob };
}
