import type {
  IterateResult,
  PreflightResult,
  RefineryRewriteField,
  RefineryRewritePayload,
  RefineryStage,
  SchemaForgeResult,
  StagePreflight,
} from "@orb/contracts/refinery";
import { isAppendedRewrite, REFINERY_STAGES, refineryRewritePayloadSchema, refineryRunViewSchema, refineryTestResultSchema } from "@orb/contracts/refinery";
import { z } from "zod";

/** Host-authored free prose that reaches a model wire (session `guidance`) — the `PROSE_MAX_CHARS` twin
 *  (contracts/prose-slot), and deliberately still CHARS. It is a typed input field, not model-authored
 *  critique output: a human types it into a bounded control, so the char cap is the one the editor can show
 *  and the token ruling above does not reach it. */
const HOST_PROSE_MAX_CHARS = 4000;

export const refineryStageSchema = z.enum(REFINERY_STAGES) satisfies z.ZodType<RefineryStage>;

/** The coded refusal for a per-owner duplicate schema name (the client reads it off the BAD_REQUEST body). */
export const REFINERY_SCHEMA_NAME_TAKEN_REASON = "refinery_schema_name_taken";

/** The coded refusal for a schema patch written from a stale read: the row moved between the caller's load and its
 *  write, so applying the merged document would silently drop the other writer's fields. */
export const REFINERY_SCHEMA_STALE_PATCH_REASON = "refinery_schema_stale_patch";

/** The coded refusal for a schema document the authoring checks refuse; its message holds one sentence per line. */
export const REFINERY_SCHEMA_REFUSED_REASON = "refinery_schema_refused";

/** The coded reason for an out-of-selection manual rewrite entry (the client reads it off the BAD_REQUEST body). */
export const REFINERY_MANUAL_REWRITE_OUT_OF_SCOPE_REASON = "refinery_manual_rewrite_out_of_scope";

/** The session's loop-wide steering text ("keep her mean") — HOST-authored, but it is spliced into every
 *  stage prompt, so it crosses into the model wire and is bounded like any other model-facing prose. The
 *  ONE home for the `refinery_sessions.guidance` bound: the start/iterate inputs parse through THIS, and
 *  the prompt substrate neutralizes it before splicing (the `{{input}}` guided precedent). */
export const refineryGuidanceSchema = z.string().max(HOST_PROSE_MAX_CHARS);

/** The APPEND entries of a payload, in payload order — the ONE derivation of the ordinal every accept, every
 *  itemized result and every review block addresses an appended greeting by. Homed here (not in the verb or
 *  the client) because BOTH sides must compute it identically: the client picks `appendIndex` off this order
 *  and the apply verb resolves it off the same order over the same immutable run row. */
export function appendedRewrites(fields: readonly RefineryRewriteField[]): Extract<RefineryRewriteField, { append: true }>[] {
  return fields.filter((entry) => isAppendedRewrite(entry));
}

/** Drop a `greetingIndex` from an entry whose field is not `greetings` — the address biconditional the flat
 *  optional cannot express in the projected grammar. */
function withoutStrayGreetingIndex(entry: RefineryRewriteField): RefineryRewriteField {
  if (entry.field === "greetings" || isAppendedRewrite(entry) || entry.greetingIndex === undefined) {
    return entry;
  }
  const { greetingIndex: _stray, ...addressed } = entry;
  return addressed;
}

/** The PARSE-SIDE rewrite payload: every producer's payload (model reply, hand-authored rewrite) parses
 *  through this, never the bare wire schema. A model routinely puts a `greetingIndex` on a non-greetings
 *  field; left in place it reaches the review as a malformed address the apply verb refuses, so it is
 *  stripped here and the parse seam's key diff itemizes it in the run's `strippedKeys`. Kept apart from
 *  {@link refineryRewritePayloadSchema} because that one is projected to provider wires, where a transform
 *  has no JSON-Schema spelling. */
export const refineryRewriteParseSchema = refineryRewritePayloadSchema.transform(
  (payload): RefineryRewritePayload => ({ fields: payload.fields.map(withoutStrayGreetingIndex) }),
) satisfies z.ZodType<RefineryRewritePayload>;

/** The `{{shape}}` token's NAME as `spliceProseTokens` keys it (the braces are the text's, not the key's). */
export const REFINERY_SHAPE_TOKEN = "shape";

/** What `{{shape}}` resolves to per stage under the FIXED payloads. The refinement-rewrite system slot
 *  shares the `rewrite` entry — it produces the same payload. */
export const REFINERY_STAGE_SHAPES = {
  score:
    '{"fieldScores":[{"field":"...","score":7,"strengths":"...","weaknesses":"...","suggestions":"..."}],"overallScore":7,"priorityImprovements":["..."],"summary":"..."}',
  rewrite: '{"fields":[{"field":"...","text":"..."}]}',
  analyze:
    '{"preserved":["..."],"lost":["..."],"gained":["..."],"soulScore":9,"soulAssessment":"...","verdict":"ACCEPT","issues":["..."],"recommendations":["..."]}',
} as const satisfies Record<RefineryStage, string>;
export const iterateResultSchema: z.ZodType<IterateResult> = z.strictObject({
  rewrite: refineryRunViewSchema,
  analyze: refineryRunViewSchema,
});
const stagePreflightSchema = z.strictObject({
  stage: refineryStageSchema,
  maxOutputTokens: z.number().nullable(),
  inputEstimate: z.number(),
  outputEstimate: z.number(),
}) satisfies z.ZodType<StagePreflight>;
export const preflightResultSchema = z.strictObject({
  contextTokens: z.number().nullable(),
  stages: z.array(stagePreflightSchema).readonly(),
}) satisfies z.ZodType<PreflightResult>;

export const schemaForgeResultSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("draft"), name: z.string(), schema: refineryTestResultSchema, dropped: z.array(z.string()).readonly() }),
  z.strictObject({ kind: z.literal("needs-raw"), message: z.string(), skeleton: refineryTestResultSchema }),
  z.strictObject({ kind: z.literal("failed"), message: z.string(), raw: z.string().nullable() }),
]) satisfies z.ZodType<SchemaForgeResult>;
