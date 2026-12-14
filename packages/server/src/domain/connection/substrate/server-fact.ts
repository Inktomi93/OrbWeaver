import type { DeclaredCapability, GenerationCapability, ServerFactFix } from "@orb/contracts/inference";
import { isStricterRoleHandling, SERVER_FACT_DETAIL_KEYS } from "@orb/contracts/inference";
import type { DomainOperationDetail } from "@orb/kit/errors";

function withParallelControlOff(base: DeclaredCapability, generation: GenerationCapability): DeclaredCapability | null {
  const stated = base.generation ?? {};
  // `null` states the server takes no tools: nothing sends the field there.
  const tools = stated.tools === null ? undefined : (stated.tools ?? generation.tools);
  return tools === undefined || tools.parallelControl === false ? null : { ...base, generation: { ...stated, tools: { ...tools, parallelControl: false } } };
}

/** `declared` with `fix` applied over the connection's folded `generation`, writing only the field the fix names: the
 *  sampler set (a stated set replaces whole, so it is the folded set less the knob), the tools statement with its
 *  parallel control off (`tools` is whole too, so it is the statement the connection makes, else the folded one), the
 *  turns' role floor, or the tools statement `null`. `null` when the connection already states what the fix would, so nothing is written. */
export function withServerFix(declared: DeclaredCapability | null, generation: GenerationCapability, fix: ServerFactFix): DeclaredCapability | null {
  const base = declared ?? {};
  const stated = base.generation ?? {};
  switch (fix.kind) {
    case "sampler": {
      const { [fix.knob]: dropped, ...sampling } = generation.sampling;
      return dropped === undefined || dropped === false ? null : { ...base, generation: { ...stated, sampling } };
    }
    case "parallel-control":
      return withParallelControlOff(base, generation);
    case "roles": {
      const floor = stated.turns?.roleHandlingFloor;
      return floor !== undefined && !isStricterRoleHandling(fix.floor, floor)
        ? null
        : { ...base, generation: { ...stated, turns: { ...stated.turns, roleHandlingFloor: fix.floor } } };
    }
    case "tools-off":
      // `null` is the statement that the server takes no tools.
      return stated.tools === null ? null : { ...base, generation: { ...stated, tools: null } };
    default:
      return fix satisfies never;
  }
}

/** The fact as `data.detail`. */
export function serverFactDetail(fix: ServerFactFix): DomainOperationDetail {
  switch (fix.kind) {
    case "sampler":
      return { [SERVER_FACT_DETAIL_KEYS.kind]: fix.kind, [SERVER_FACT_DETAIL_KEYS.knob]: fix.knob };
    case "parallel-control":
      return { [SERVER_FACT_DETAIL_KEYS.kind]: fix.kind };
    case "roles":
      return { [SERVER_FACT_DETAIL_KEYS.kind]: fix.kind, [SERVER_FACT_DETAIL_KEYS.floor]: fix.floor };
    case "tools-off":
      return { [SERVER_FACT_DETAIL_KEYS.kind]: fix.kind };
    default:
      return fix satisfies never;
  }
}
