// A turn the server refused because of a fact about the server, as the wire states it beside the failure kind, and the
// one fix each fact takes, saved on the connection. A fact is read only from a structured refusal: a 4xx body's `param`
// naming a field the request sent, or a classified error spelling. Every fix tightens what the connection states; none
// loosens it. The detail is flat scalars (`DomainOperationDetail`), and this module both writes and reads it.

import type { DomainOperationDetail } from "@orb/kit/errors";
import { z } from "zod";
import type { GenerationCapability, RoleHandling, SamplerKnob, UserRoleHandling } from "./capability/generation.ts";
import { SAMPLER_KNOBS, USER_ROLE_HANDLING, userRoleHandlingSchema } from "./capability/generation.ts";
import type { DeclaredCapability } from "./capability/override.ts";
import { isStricterRoleHandling } from "./capability/reads.ts";

/** What the server refused:
 *  - `sampler` — a sampler field the turn sent; the fix stops sending it to this connection.
 *  - `parallel-control` — the `parallel_tool_calls` field; the fix states the server does not take it.
 *  - `roles` — the message roles of the turn; the fix states `floor`, the next level stricter than the one the turn ran.
 *  - `tools-off` — the server takes no tool calls; the fix states the connection takes no tools. */
export const serverFactFixSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("sampler"), knob: z.enum(SAMPLER_KNOBS) }),
  z.strictObject({ kind: z.literal("parallel-control") }),
  z.strictObject({ kind: z.literal("roles"), floor: userRoleHandlingSchema }),
  z.strictObject({ kind: z.literal("tools-off") }),
]);
export type ServerFactFix = z.infer<typeof serverFactFixSchema>;
export type ServerFactKind = ServerFactFix["kind"];

const SERVER_FACT_KINDS: readonly ServerFactKind[] = serverFactFixSchema.options.map((option) => option.shape.kind.value);

/** The chat body field that asks for one tool call at a time. */
export const PARALLEL_TOOL_CALLS_FIELD = "parallel_tool_calls";

/** The `data.detail` keys a refused fact rides under. A key is absent when its fact states no such field. */
export const SERVER_FACT_DETAIL_KEYS = { kind: "serverFact", knob: "serverFactKnob", floor: "serverFactFloor" } as const;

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

/** The fact a failure's `data.detail` states, read through `detailString` (the key's string value, or `null`). A value
 *  outside its vocabulary reads as no fact, so a client never offers a fix it cannot name. */
export function serverFactOf(detailString: (key: string) => string | null): ServerFactFix | null {
  const kind = SERVER_FACT_KINDS.find((candidate) => candidate === detailString(SERVER_FACT_DETAIL_KEYS.kind));
  switch (kind) {
    case undefined:
      return null;
    case "sampler": {
      const knob = SAMPLER_KNOBS.find((candidate) => candidate === detailString(SERVER_FACT_DETAIL_KEYS.knob));
      return knob === undefined ? null : { kind, knob };
    }
    case "parallel-control":
      return { kind };
    case "roles": {
      const floor = USER_ROLE_HANDLING.find((candidate) => candidate === detailString(SERVER_FACT_DETAIL_KEYS.floor));
      return floor === undefined ? null : { kind, floor };
    }
    case "tools-off":
      return { kind };
    default:
      return kind satisfies never;
  }
}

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
