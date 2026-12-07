// The structured contract: the planner's ask, plan and target (`plan/structured.ts`), and the bounded structured turn
// (D79): what `runStructuredTurn` takes, what its one retry reports, and the error it throws when both attempts fail.
// The caller owns the payload schema, the prompt, the recovery policy and the tracing; this package owns only the
// mechanics. Every reader of a planned vehicle reads it through {@link STRUCTURED_VEHICLE_ROWS}, never by its name.

import type { LanguageModelV4ToolChoice } from "@ai-sdk/provider";
import type {
  EndpointFeatures,
  ResolvedWarning,
  StructuredSchemaTarget,
  StructuredTrait,
  StructuredVehicle,
  WireSchemaMode,
  WireSchemaViolation,
} from "@orb/contracts/inference";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { z } from "zod";
import type { ChatTool } from "./chat.ts";

/** What a caller needs. A plan with `formats` produces one structured payload; `tools` alone is a tool turn. */
export interface StructuredAsk {
  /** Candidate schemas in preference order. The plan names the index it picked. */
  readonly formats?: readonly ResponseFormat[] | undefined;
  readonly tools?: readonly ChatTool[] | undefined;
  readonly toolChoice?: LanguageModelV4ToolChoice | undefined;
  /** The carriers another axis of this turn rules out (`plan/compose.ts` decides which); the planner never tries
   *  them. */
  readonly withheld?: readonly StructuredVehicle[] | undefined;
}

/** What one structured vehicle means to every reader. A native row rides the endpoint's own response-format slot: the
 *  format's schema and strictness ride there, the reply text is the payload, and the caller's tools and tool choice may
 *  ride beside it. A tool row carries the payload as one tool call under `choice`, and the reply is that call's
 *  arguments. */
export type StructuredVehicleRow =
  | { readonly native: true; readonly trait: Extract<StructuredTrait, "native"> }
  | { readonly native: false; readonly trait: Extract<StructuredTrait, "forced-tool" | "offered-tool">; readonly choice: "named" | "auto" };

/** The one table every reader of a planned vehicle reads. A mapped table, so a new vehicle fails `tsc` here until each
 *  reader's question has an answer; `forced-tool` and `offered-tool` stay two rows. */
export const STRUCTURED_VEHICLE_ROWS: { readonly [V in StructuredVehicle]: StructuredVehicleRow } = {
  "response-format": { native: true, trait: "native" },
  "forced-tool": { native: false, trait: "forced-tool", choice: "named" },
  "offered-tool": { native: false, trait: "offered-tool", choice: "auto" },
};

/** The planned payload where it rides the endpoint's native response-format slot; undefined for a tool vehicle or a
 *  turn with no payload. */
export function nativeFormatOf(plan: Pick<StructuredPlan, "responseFormat">): PlannedResponseFormat | undefined {
  const format = plan.responseFormat;
  return format !== undefined && STRUCTURED_VEHICLE_ROWS[format.vehicle].native ? format : undefined;
}

/** The structured payload as planned: the scrubbed schema, how it rides, and the paths the reply drops a null at. */
export interface PlannedResponseFormat {
  readonly name: string;
  readonly description?: string | undefined;
  readonly schema: Record<string, unknown>;
  /** `response_format.json_schema.strict`: true where the mode compiles a strict grammar. */
  readonly strict: boolean;
  readonly vehicle: StructuredVehicle;
  /** True when the reshape made optionals nullable, so a null at `reshapedPaths` means absent. */
  readonly nullMeansAbsent: boolean;
  readonly reshapedPaths: readonly string[];
}

/** A tool as it goes out: its `inputSchema` scrubbed for its mode, its `strict` resolved against the endpoint (absent
 *  where the endpoint decides). */
export type PlannedTool = ChatTool & {
  /** The argument paths the reshape made nullable: a null there means the model left the optional out. */
  readonly reshapedPaths: readonly string[];
};

interface StructuredPlanBase {
  readonly ok: true;
  /** The endpoint's grammar vocabulary the plan was built for. */
  readonly mode: WireSchemaMode;
  readonly tools?: readonly PlannedTool[] | undefined;
  readonly toolChoice?: LanguageModelV4ToolChoice | undefined;
  /** A tool vehicle rides one call: parallel calls are off. */
  readonly parallelToolCalls?: false | undefined;
  readonly downgrades: readonly ResolvedWarning[];
}

export type StructuredPlan = StructuredPlanBase &
  ({ readonly shape?: never; readonly responseFormat?: never } | { readonly shape: number; readonly responseFormat: PlannedResponseFormat });

export interface StructuredRefusal {
  readonly ok: false;
  readonly violations: readonly WireSchemaViolation[];
}

/** The planner's view of one endpoint. `mode` is the folded `features.structuredMode`; `limits` are
 *  `output.structuredLimitsFrom` merged with `output.structuredLimits`, where the carrier is grammar-compiled. */
export interface StructuredTarget extends StructuredSchemaTarget {
  /** The carriers this endpoint can take, in preference order. */
  readonly vehicles: readonly StructuredVehicle[];
  /** Whether strict tool input rides: `features.strictJson`. */
  readonly strictTools: EndpointFeatures["strictJson"];
  /** The model can be forced to call some tool (`required`). */
  readonly requiredChoice: boolean;
  /** The model can be forced to call one named tool. */
  readonly namedChoice: boolean;
  /** A `none` choice reaches the model. */
  readonly noneChoice: boolean;
  readonly toolsSupported: boolean;
  /** Where a tool's `inputExamples` ride: the wire's own `input_examples` slot, or the tool's description, the one
   *  channel every other tool array has. */
  readonly toolExamples: "input-examples" | "description";
}

/** Thrown when BOTH the first turn and the one bounded retry fail extraction/validation. Carries the last
 *  zod issue summary + the raw reply so the caller's policy surface can log/inspect. */
export class StructuredOutputError extends Error {
  readonly issues: string;
  readonly raw: string;
  constructor(issues: string, raw: string) {
    super(`structured output failed validation after one retry: ${issues}`);
    this.name = "StructuredOutputError";
    this.issues = issues;
    this.raw = raw;
  }
}

/**
 * What the bounded retry reports to the caller's observability seam.
 *
 * METADATA ONLY, deliberately: the zod MESSAGES are absent because they quote the model's own output
 * ("…received 'Ambrose the Grey'"), i.e. RP content, which must never reach a span attribute or a log field.
 * The schema PATHS are ours — they name the contract, not the story — and a count plus the failing paths is
 * what actually answers "which field does this model keep getting wrong".
 */
export interface StructuredRetrySummary {
  readonly issueCount: number;
  /** The failing schema paths in issue order; a root-level issue contributes `""`. */
  readonly paths: readonly string[];
}

export interface StructuredTurnArgs<T> {
  /** The caller's runtime validator — also the meaning of the payload (the caller owns it). */
  readonly payloadSchema: z.ZodType<T>;
  /** Runs one turn against the caller's wire request (which already carries the `ResponseFormat`). On the
   *  retry, `correction` is the zod issue summary — the caller's closure appends it to its prompt. */
  readonly run: (correction?: string) => Promise<string>;
  /**
   * Called EXACTLY ONCE, immediately before the bounded second attempt runs — never on a first-try success
   * and never on the final failure (that one is the thrown {@link StructuredOutputError}, which the caller
   * already sees).
   *
   * INJECTED because the span belongs to the caller: this package cannot reach the server's observability, so
   * without this seam a lane that silently costs two provider calls looks identical to one that costs one.
   *
   * It must not throw and must not be async — it annotates, it does not participate.
   */
  readonly onRetry?: ((summary: StructuredRetrySummary) => void) | undefined;
}

/** A one-format preview of the structured plan: the carrier it would ride (`native` on the endpoint's own schema
 *  carrier, else a tool call), or the violations of the first vehicle the plan tried. */
export type StructuredFit = { readonly ok: true; readonly native: boolean } | { readonly ok: false; readonly violations: readonly WireSchemaViolation[] };
