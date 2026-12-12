// `planStructured` — the one structured-output layer. A caller states a need (candidate schemas, or the tools and tool
// choice `plan/tools.ts` chose); the plan is the one request this endpoint can carry, or every reason it cannot. Pure:
// backends send the plan and spell nothing of their own; a caller that must choose between shapes asks the same planner.
// Which tool choice rides is the tools planner's; this file only sets the choice a tool carrier needs.

import type { LanguageModelV4ToolChoice } from "@ai-sdk/provider";
import type { StructuredVehicle, WireSchemaMode, WireSchemaViolation } from "@orb/contracts/inference";
import {
  countWireSchemas,
  describeWireSchemaViolation,
  objectRootViolations,
  scrubViolations,
  scrubWireSchema,
  WARNING_CODE,
  WIRE_SUBSETS,
} from "@orb/contracts/inference";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import { toolInputOf } from "@orb/kit/json-schema";
import type { ScrubbedText, ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import { NO_PROVIDER_SECRETS, quotedText, resolvedScrubSet } from "#src/contract/sanitize.ts";
import type { ChatTool } from "../contract/chat.ts";
import { ProviderError, SCHEMA_REJECTED_DETAIL } from "../contract/errors.ts";
import type { Resolved } from "../contract/resolved.ts";
import type { PlannedTool, StructuredAsk, StructuredPlan, StructuredRefusal, StructuredTarget, StructuredVehicleRow } from "../contract/structured.ts";
import { STRUCTURED_VEHICLE_ROWS } from "../contract/structured.ts";
import { structuredTargetOf } from "./target.ts";

// The description a structured tool carries when the caller gave none: the callers describe the schema, not
// the act, and a tool with no description is a measurably worse prompt on every family.
const STRUCTURED_TOOL_DESCRIPTION = "Record the result. Call this tool exactly once, with the complete result object.";

/** The line that opens a tool's examples inside its description, spelled as the SDK's own
 *  `addToolInputExamplesMiddleware` spells it by default. */
export const TOOL_EXAMPLES_PREFIX = "Input Examples:";

/** The tool with its examples written into its description, where the model reads them. Every channel with no
 *  `input_examples` slot carries them this way, the planner's wires and the agent-sdk's MCP mounts alike. The SDK's
 *  middleware does the same but wraps a model, which this layer does not hold, and the plan must be what is sent. */
export function withExamplesInDescription(tool: ChatTool): ChatTool {
  if (tool.inputExamples === undefined || tool.inputExamples.length === 0) {
    return tool;
  }
  const examples = `${TOOL_EXAMPLES_PREFIX}\n${tool.inputExamples.map((example) => JSON.stringify(example.input)).join("\n")}`;
  const { inputExamples: _carried, ...rest } = tool;
  return { ...rest, description: tool.description === undefined || tool.description === "" ? examples : `${tool.description}\n\n${examples}` };
}

// The tool as this target carries it: in the wire's own slot, or in the description.
function carryingExamples(tool: ChatTool, target: StructuredTarget): ChatTool {
  return target.toolExamples === "input-examples" ? tool : withExamplesInDescription(tool);
}

// Modes whose response format is a strict grammar the endpoint enforces.
const STRICT_FORMAT_MODES: ReadonlySet<WireSchemaMode> = new Set<WireSchemaMode>(["strict-compatible", "guided-decoding"]);

// The endpoint states what it can do and the tool states what it asks for: `never` refuses even an explicit
// `strict: true`, loudly, and `default-on` makes strict the default a tool opts out of.
function strictOf(tool: ChatTool, target: StructuredTarget, downgrades: ScrubbedWarning[]): boolean | undefined {
  if (target.strictTools === "never") {
    if (tool.strict !== undefined) {
      downgrades.push({
        code: WARNING_CODE.sdkUnsupportedTool,
        message: quotedText(
          `tool "${tool.name}" asked for strict input mode: this endpoint's row declares no strict JSON support, so the flag was not sent`,
          NO_PROVIDER_SECRETS,
        ),
      });
    }
    return;
  }
  return tool.strict ?? (target.strictTools === "default-on" ? true : undefined);
}

// A non-strict tool's schema is prompt material, so under the reshaping mode it takes the hosted subset; a strict
// tool compiles into the endpoint's grammar and takes the full mode.
function toolModeOf(target: StructuredTarget, strict: boolean | undefined): WireSchemaMode {
  return target.mode === "strict-compatible" && strict !== true ? "hosted-common" : target.mode;
}

interface PlannedToolScrub {
  readonly tool: PlannedTool;
  readonly mode: WireSchemaMode;
  readonly scrub: ReturnType<typeof scrubWireSchema>;
}

function planTool(tool: ChatTool, target: StructuredTarget, downgrades: ScrubbedWarning[]): PlannedToolScrub {
  const strict = strictOf(tool, target, downgrades);
  const mode = toolModeOf(target, strict);
  const scrub = scrubWireSchema(tool.inputSchema, mode);
  const { strict: _asked, ...rest } = tool;
  return { tool: { ...rest, inputSchema: scrub.schema, ...(strict === undefined ? {} : { strict }), reshapedPaths: scrub.reshapedPaths }, mode, scrub };
}

// A caller's tool as it goes out. One whose schema the strict grammar cannot carry goes out non-strict, loudly,
// instead of failing the whole turn: a non-strict tool is prompt material no grammar compiles, and the turn's
// other tools keep their strictness.
function planCallerTool(tool: ChatTool, target: StructuredTarget, downgrades: ScrubbedWarning[]): PlannedToolScrub {
  const planned = planTool(tool, target, downgrades);
  const refused = planned.tool.strict === true ? scrubViolations(planned.scrub, planned.mode, false) : [];
  if (refused.length === 0) {
    return planned;
  }
  downgrades.push({
    code: WARNING_CODE.sdkUnsupportedTool,
    message: quotedText(`tool "${tool.name}" sent without strict input: ${refused.map(describeWireSchemaViolation).join("; ")}`, NO_PROVIDER_SECRETS),
  });
  const mode = toolModeOf(target, false);
  const scrub = scrubWireSchema(tool.inputSchema, mode);
  return { tool: { ...tool, inputSchema: scrub.schema, strict: false, reshapedPaths: scrub.reshapedPaths }, mode, scrub };
}

// The violations a request's strict schemas break together.
function ceilingViolations(target: StructuredTarget, schemas: readonly Record<string, unknown>[], strictTools: number): readonly WireSchemaViolation[] {
  return countWireSchemas(schemas, { mode: target.mode, limits: target.limits, strictTools });
}

function strictEntries(tools: readonly PlannedToolScrub[]): readonly PlannedToolScrub[] {
  return tools.filter((entry) => entry.tool.strict === true);
}

type Attempt =
  | {
      readonly ok: true;
      readonly plan: Pick<Extract<StructuredPlan, { readonly shape: number }>, "responseFormat" | "tools" | "toolChoice" | "parallelToolCalls">;
    }
  | { readonly ok: false; readonly violations: readonly WireSchemaViolation[] };

function responseFormatAttempt(format: ResponseFormat, target: StructuredTarget, callerTools: readonly PlannedToolScrub[]): Attempt {
  const scrub = scrubWireSchema(format.schema, target.mode);
  const strict = strictEntries(callerTools);
  const violations = [
    ...scrubViolations(scrub, target.mode, WIRE_SUBSETS[target.mode].requireAllAsNullable),
    ...ceilingViolations(target, [scrub.schema, ...strict.map((entry) => entry.scrub.schema)], strict.length),
  ];
  if (violations.length > 0) {
    return { ok: false, violations };
  }
  return {
    ok: true,
    plan: {
      responseFormat: {
        name: format.name,
        ...(format.description !== undefined ? { description: format.description } : {}),
        schema: scrub.schema,
        strict: STRICT_FORMAT_MODES.has(target.mode),
        vehicle: "response-format",
        nullMeansAbsent: scrub.reshapedPaths.length > 0,
        reshapedPaths: scrub.reshapedPaths,
      },
      ...(callerTools.length > 0 ? { tools: callerTools.map((entry) => entry.tool) } : {}),
    },
  };
}

function toolVehicleAttempt(
  format: ResponseFormat,
  vehicle: StructuredVehicle,
  row: Extract<StructuredVehicleRow, { readonly native: false }>,
  { target, downgrades }: PlanningTurn,
): Attempt {
  // A payload is any schema, but a tool's input root is one object on every wire: refuse before building the tool.
  const inputSchema = toolInputOf(format.schema);
  if (inputSchema === null) {
    return { ok: false, violations: objectRootViolations(format.schema, target.mode) };
  }
  const planned = planTool(
    { type: "function", name: format.name, description: format.description ?? STRUCTURED_TOOL_DESCRIPTION, inputSchema },
    target,
    downgrades,
  );
  // The payload's refusals always block, strict or not: the caller reads its reply against this schema.
  const isStrict = planned.tool.strict === true;
  const violations = [...scrubViolations(planned.scrub, planned.mode, false), ...(isStrict ? ceilingViolations(target, [planned.scrub.schema], 1) : [])];
  if (violations.length > 0) {
    return { ok: false, violations };
  }
  return {
    ok: true,
    plan: {
      responseFormat: {
        name: format.name,
        ...(format.description !== undefined ? { description: format.description } : {}),
        schema: planned.scrub.schema,
        strict: isStrict,
        vehicle,
        nullMeansAbsent: planned.scrub.reshapedPaths.length > 0,
        reshapedPaths: planned.scrub.reshapedPaths,
      },
      tools: [planned.tool],
      toolChoice: row.choice === "named" ? { type: "tool", toolName: format.name } : { type: "auto" },
      parallelToolCalls: false,
    },
  };
}

// The endpoint's target narrowed by the carriers another axis of this turn rules out.
function turnTarget(ask: StructuredAsk, endpoint: StructuredTarget): StructuredTarget {
  const withheld = new Set(ask.withheld ?? []);
  return { ...endpoint, vehicles: endpoint.vehicles.filter((vehicle) => !withheld.has(vehicle)) };
}

// Plan one structured request for `target`: the first vehicle (in the target's order) on which a format (in the
// caller's order) fits, or every violation each pair raised. A non-strict tool is not grammar-compiled, so a schema
// over the ceilings still rides one where the model takes tools; a model with no fitting vehicle is refused.
function planStructured(ask: StructuredAsk, endpoint: StructuredTarget): StructuredPlan | StructuredRefusal {
  const target = turnTarget(ask, endpoint);
  const downgrades: ScrubbedWarning[] = [];
  const turn: PlanningTurn = {
    target,
    downgrades,
    callerTools: (ask.tools ?? []).map((tool) => planCallerTool(carryingExamples(tool, target), target, downgrades)),
    toolChoice: ask.toolChoice,
  };
  const formats = ask.formats ?? [];
  return formats.length === 0 ? planToolTurn(turn) : planFormats(formats, turn);
}

interface PlanningTurn {
  readonly target: StructuredTarget;
  readonly downgrades: ScrubbedWarning[];
  readonly callerTools: readonly PlannedToolScrub[];
  readonly toolChoice: LanguageModelV4ToolChoice | undefined;
}

// A tool turn with no structured payload: the caller's strict tools still count against the ceilings.
function planToolTurn({ target, downgrades, callerTools, toolChoice }: PlanningTurn): StructuredPlan | StructuredRefusal {
  const strict = strictEntries(callerTools);
  const violations = ceilingViolations(
    target,
    strict.map((entry) => entry.scrub.schema),
    strict.length,
  );
  if (violations.length > 0) {
    return { ok: false, violations };
  }
  return {
    ok: true,
    mode: target.mode,
    ...(callerTools.length > 0 ? { tools: callerTools.map((entry) => entry.tool) } : {}),
    ...(toolChoice !== undefined ? { toolChoice } : {}),
    downgrades,
  };
}

function vehicleAttempt(format: ResponseFormat, vehicle: StructuredVehicle, turn: PlanningTurn): Attempt {
  const row = STRUCTURED_VEHICLE_ROWS[vehicle];
  return row.native ? responseFormatAttempt(format, turn.target, turn.callerTools) : toolVehicleAttempt(format, vehicle, row, turn);
}

// A carrier another axis withheld names its own cause through the conflict row in `compose.ts`.
function noVehicleCause({ target, callerTools }: PlanningTurn): Extract<WireSchemaViolation, { kind: "no-vehicle" }>["cause"] {
  return callerTools.length > 0 && target.vehicles.length > 0 ? "tools-without-native" : "unsupported";
}

function planFormats(formats: readonly ResponseFormat[], turn: PlanningTurn): StructuredPlan | StructuredRefusal {
  const { target, downgrades, callerTools, toolChoice } = turn;
  // A request that also carries the caller's tools keeps them, so its payload can only ride the native carrier.
  const vehicles = callerTools.length > 0 ? target.vehicles.filter((vehicle) => STRUCTURED_VEHICLE_ROWS[vehicle].native) : target.vehicles;
  if (vehicles.length === 0) {
    return { ok: false, violations: [{ kind: "no-vehicle", mode: target.mode, cause: noVehicleCause(turn) }] };
  }
  const violations: WireSchemaViolation[] = [];
  // Vehicles outer: an enforcing carrier with the caller's fallback shape beats a weaker carrier with its first one.
  for (const vehicle of vehicles) {
    for (const [shape, format] of formats.entries()) {
      const attempt = vehicleAttempt(format, vehicle, turn);
      if (attempt.ok) {
        return {
          ok: true,
          mode: target.mode,
          shape,
          ...attempt.plan,
          ...(STRUCTURED_VEHICLE_ROWS[vehicle].native && toolChoice !== undefined ? { toolChoice } : {}),
          downgrades,
        };
      }
      violations.push(...attempt.violations.map((violation) => ({ ...violation, vehicle })));
    }
  }
  return { ok: false, violations };
}

/** {@link planStructured} for a resolved connection. The one planning call the rest of the app makes. */
export function planStructuredFor(connection: Resolved, ask: StructuredAsk): StructuredPlan | StructuredRefusal {
  return planStructured(ask, structuredTargetOf(connection));
}

/** The plan a backend sends, or a typed refusal before any byte goes out. */
export function requireStructuredPlan(connection: Resolved, ask: StructuredAsk, label: ScrubbedText): StructuredPlan {
  const plan = planStructuredFor(connection, ask);
  if (plan.ok) {
    return plan;
  }
  throw new ProviderError({
    kind: "invalid",
    retryable: false,
    message: ownText`${label}: the structured request does not fit this model — ${quotedText(plan.violations.map(describeWireSchemaViolation).join("; "), resolvedScrubSet(connection))}`,
    model: connection.model,
    detail: ownText`${SCHEMA_REJECTED_DETAIL}`,
    violations: plan.violations,
  });
}
