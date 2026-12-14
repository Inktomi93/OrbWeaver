// A turn the server refused because of a fact about the server, as the wire states it beside the failure kind, and the
// one fix each fact takes, saved on the connection. A fact is read only from a structured refusal: a 4xx body's `param`
// naming a field the request sent, or a classified error spelling. Every fix tightens what the connection states; none
// loosens it. The detail is flat scalars (`DomainOperationDetail`), and this module both writes and reads it.
import { z } from "zod";
import { SAMPLER_KNOBS, userRoleHandlingSchema } from "./capability/generation.ts";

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

/** The chat body field that asks for one tool call at a time. */
export const PARALLEL_TOOL_CALLS_FIELD = "parallel_tool_calls";

/** The `data.detail` keys a refused fact rides under. A key is absent when its fact states no such field. */
export const SERVER_FACT_DETAIL_KEYS = { kind: "serverFact", knob: "serverFactKnob", floor: "serverFactFloor" } as const;
