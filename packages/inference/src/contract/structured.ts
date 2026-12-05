import type { LanguageModelV4ToolChoice } from "@ai-sdk/provider";
import type {
  EndpointFeatures,
  ResolvedWarning,
  StructuredSchemaTarget,
  StructuredVehicle,
  WireSchemaMode,
  WireSchemaViolation,
} from "@orb/contracts/inference";
import type { ResponseFormat } from "@orb/contracts/role-clients";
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

/** The planner's view of one endpoint. `mode` is `features.structuredMode`, else the wire default; `limits` are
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
