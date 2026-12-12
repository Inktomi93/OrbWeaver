// `planTools` — the tools axis: which of the caller's tools ride, under which tool choice, and whether the model may call
// several at once. The caller states its tools and, where it has one, a demand (`none`, or a forced `required` or named
// tool); this planner turns that into the choices the route can carry, the demanded one first. A forced choice the model
// takes comes with `auto` as its fallback, which only a conflict row in `plan/compose.ts` may pick. A choice the model
// cannot carry gives way here, loudly, because no other axis is involved. Pure: no backend and no role decides a tool
// choice or the parallel switch; the structured planner carries the chosen choice beside its payload.
//
// One rule answers tools a route cannot carry, on every wire: an offered set is withdrawn with a warning, and a turn that
// cannot do without its tools (a forced choice, or terminal declarations it states its result through) is refused. Both
// are the `tools-uncarried-*` rows in `plan/compose.ts`, so the withdrawal is a fallback the route selector can see and
// prefer to avoid; the planner offers the withdrawal and names nothing per wire.

import type { LanguageModelV4ToolChoice } from "@ai-sdk/provider";
import type { ParallelToolControl, ToolTrait } from "@orb/contracts/inference";
import { honoursParallelControl, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import { NO_PROVIDER_SECRETS, quotedText } from "#src/contract/sanitize.ts";
import type { ChatTool } from "../contract/chat.ts";
import type { Candidates, ToolsOption, ToolsProposal } from "../contract/compose.ts";
import { assertNever } from "../contract/errors.ts";
import type { Resolved } from "../contract/resolved.ts";
import type { StructuredTarget } from "../contract/structured.ts";
import { structuredTargetOf } from "./target.ts";

/** What the caller asks of the tools axis. */
export interface ToolsAsk {
  readonly tools?: readonly ChatTool[] | undefined;
  /** The caller's demand. Absent on offered tools means the model decides (`auto`). */
  readonly toolChoice?: LanguageModelV4ToolChoice | undefined;
  /** The tools are terminal declarations: the turn states its result through them, so it cannot do without them. */
  readonly terminal?: boolean | undefined;
  /** The turn's intent: its `advanced.parallelToolCalls`, where only `false` asks for one call at a time. */
  readonly params?: UserIntent | undefined;
}

type ForcedChoice = Extract<LanguageModelV4ToolChoice, { readonly type: "required" | "tool" }>;

// A turn's offered tools let the model decide.
const MODEL_DECIDES: LanguageModelV4ToolChoice = { type: "auto" };

const NO_TOOLS: ToolsOption = { tools: undefined, choice: undefined, terminal: false, parallelOff: false };

const WITHDRAWN_FOR_NONE: ScrubbedWarning = {
  code: WARNING_CODE.toolChoiceDowngraded,
  message: ownText`tool choice "none" sent as no tools: this model's server takes no tool choice, so offered tools would stay callable`,
};

// ---------------------------------------------------------------------------------------------------------------------
// Parallel tool calls

// What a route's parallel-tool control does with a request for one tool call at a time: carry it, carry it where the
// model's server reads the field, or never carry it and say why. `announce` is which stated values the turn names as
// ignored: only `false` where parallel calls are the route's own default, any stated value where the route has no
// control at all. A mapped table over the feature's vocabulary, so a new member fails `tsc` until it answers.
type ParallelRow =
  | { readonly reach: "always" }
  | { readonly reach: "where-honoured" | "never"; readonly announce: "off-only" | "stated"; readonly cannot: string };

const PARALLEL_CONTROL: { readonly [C in ParallelToolControl]: ParallelRow } = {
  // Some OpenAI-compatible layers refuse the field (Gemini answers `Unknown name "parallel_tool_calls"`), so a server
  // that does not read it (`tools.parallelControl: false`) is not sent it.
  "field-where-honoured": {
    reach: "where-honoured",
    announce: "off-only",
    cannot: "this server does not read parallel_tool_calls, so the model may still call several tools at once",
  },
  field: { reach: "always" },
  "parallel-only": { reach: "never", announce: "off-only", cannot: "this route cannot disable parallel tool calls" },
  none: { reach: "never", announce: "stated", cannot: "this route exposes no parallel tool control" },
};

/** Whether tools riding on a turn go one call at a time, and the warning when the wire cannot carry what was asked. */
export interface ParallelPlan {
  readonly off: boolean;
  readonly warnings: readonly ScrubbedWarning[];
}

const PARALLEL_UNASKED: ParallelPlan = { off: false, warnings: [] };

/** Whether a request for one tool call at a time reaches this route's model: the route's control always carries it, or
 *  carries it where the model's server reads the field and this one does. A turn's own need for one call (a structured
 *  tool vehicle, `plan/compose.ts`) asks here, so it rides only where a user's ask would. */
export function carriesParallelOff(connection: Pick<Resolved, "features" | "capability">): boolean {
  const { reach } = PARALLEL_CONTROL[connection.features.parallelToolControl];
  return (
    reach === "always" ||
    (reach === "where-honoured" && connection.capability.kind === "generation" && honoursParallelControl(connection.capability.generation))
  );
}

/** The parallel switch for tools that ride this turn. A caller whose tools never reach `planTools` (the agent-sdk mounts
 *  them as an in-process server) asks here directly, and only for a turn that carries tools. */
export function planParallelControl(connection: Pick<Resolved, "features" | "capability">, params: UserIntent | undefined): ParallelPlan {
  const row = PARALLEL_CONTROL[connection.features.parallelToolControl];
  const parallelToolCalls = params?.advanced?.parallelToolCalls;
  if (parallelToolCalls === undefined) {
    return PARALLEL_UNASKED;
  }
  if (row.reach === "always") {
    return parallelToolCalls ? PARALLEL_UNASKED : { off: true, warnings: [] };
  }
  const reaches = carriesParallelOff(connection);
  if (reaches && !parallelToolCalls) {
    return { off: true, warnings: [] };
  }
  if (reaches || (row.announce === "off-only" && parallelToolCalls)) {
    return PARALLEL_UNASKED;
  }
  return {
    off: false,
    warnings: [
      {
        code: WARNING_CODE.samplingKnobDropped,
        knob: "parallelToolCalls",
        message: quotedText(`parallelToolCalls ignored: ${row.cannot}`, NO_PROVIDER_SECRETS),
      },
    ],
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Tools and their choice

function only(option: ToolsOption, trait: ToolTrait, warnings: readonly ScrubbedWarning[] = []): ToolsProposal {
  const candidates: Candidates<ToolsOption, ToolTrait> = [{ tag: "demanded", option, trait, warnings }];
  return { ok: true, candidates };
}

/** Whether a tool choice forces a call: the model must call a tool, or one named tool. */
export function isForced(choice: LanguageModelV4ToolChoice | undefined): choice is ForcedChoice {
  return choice?.type === "required" || choice?.type === "tool";
}

function forcedLabel(choice: ForcedChoice): string {
  return choice.type === "tool" ? `tool:${choice.toolName}` : choice.type;
}

/** The refusal for a forced choice on a turn that carries no tools. */
export function noToolToForceReason(choice: ForcedChoice): string {
  return `tool choice "${forcedLabel(choice)}" names no tool to call: the turn carries no tools`;
}

// The tools as they ride: the caller's, under `choice`, with the parallel switch the wire carries.
interface Ride {
  readonly tools: readonly ChatTool[];
  readonly terminal: boolean;
  readonly parallel: ParallelPlan;
}

function rides({ tools, terminal, parallel }: Ride, choice: LanguageModelV4ToolChoice): ToolsOption {
  return { tools, choice, terminal, parallelOff: parallel.off };
}

// A forced choice the model takes, with `auto` behind it; one it refuses goes out as `auto` over the same tools, loudly:
// `auto` no longer guarantees a call, and a caller that relied on the guarantee must be able to see why it lapsed.
function forced(ride: Ride, choice: ForcedChoice, target: StructuredTarget): ToolsProposal {
  const offered = rides(ride, MODEL_DECIDES);
  if (!(choice.type === "required" ? target.requiredChoice : target.namedChoice)) {
    return only(offered, "offered", [
      ...ride.parallel.warnings,
      {
        code: WARNING_CODE.toolChoiceDowngraded,
        message: quotedText(`tool choice "${forcedLabel(choice)}" sent as "auto": this model rejects forced tool use`, NO_PROVIDER_SECRETS),
      },
    ]);
  }
  return {
    ok: true,
    candidates: [
      { tag: "demanded", option: rides(ride, choice), trait: "forced", warnings: ride.parallel.warnings },
      { tag: "fallback", option: offered, trait: "offered", warnings: ride.parallel.warnings },
    ],
  };
}

// Tools on a route that cannot carry them. The demanded candidate states the ask as it is, so the `tools-uncarried`
// rows see it; only an offered set has the withdrawal behind it. A forced choice has none, because a row that gives a
// forced choice up (manual thinking refuses one) would otherwise justify dropping the tools themselves, and a turn
// that cannot do without its tools is refused.
function uncarried(ride: Ride, choice: LanguageModelV4ToolChoice): ToolsProposal {
  const asked = rides({ ...ride, parallel: { off: false, warnings: [] } }, choice);
  if (isForced(choice)) {
    return only(asked, "forced");
  }
  const candidates: Candidates<ToolsOption, ToolTrait> = [
    { tag: "demanded", option: asked, trait: "offered", warnings: [] },
    { tag: "fallback", option: NO_TOOLS, trait: "absent", warnings: [] },
  ];
  return { ok: true, candidates };
}

/** The tools candidates for this route, or the reason a forced choice has no tool to force. An empty tool list is no
 *  tools, under no choice. A `none` the server cannot carry would leave every offered tool callable, so the tools are
 *  withheld instead: the caller asked for no call, and only withholding the tools guarantees one. */
export function planTools(connection: Resolved, ask: ToolsAsk): ToolsProposal {
  const tools = ask.tools ?? [];
  const choice = ask.toolChoice ?? MODEL_DECIDES;
  if (tools.length === 0) {
    return isForced(choice) ? { ok: false, reasons: [noToolToForceReason(choice)] } : only(NO_TOOLS, "absent");
  }
  const target = structuredTargetOf(connection);
  const ride: Ride = { tools, terminal: ask.terminal === true, parallel: planParallelControl(connection, ask.params) };
  if (!target.toolsSupported) {
    return uncarried(ride, choice);
  }
  switch (choice.type) {
    case "auto":
      return only(rides(ride, choice), "offered", ride.parallel.warnings);
    case "none":
      return target.noneChoice ? only(rides(ride, choice), "offered", ride.parallel.warnings) : only(NO_TOOLS, "absent", [WITHDRAWN_FOR_NONE]);
    case "required":
    case "tool":
      return forced(ride, choice, target);
    default:
      return assertNever(choice, ownText`planTools`);
  }
}
