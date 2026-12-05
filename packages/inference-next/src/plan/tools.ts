// `planTools` — the tools axis: which of the caller's tools ride and under which tool choice. The caller states its
// tools and, where it has one, a demand (`none`, or a forced `required` or named tool); this planner turns that into the
// choices the route can carry, the demanded one first, or every reason the route can carry no tools. A forced choice the
// model takes comes with `auto` as its fallback, which only a conflict row in `plan/compose.ts` may pick. A choice the
// model cannot carry gives way here, loudly, because no other axis is involved. Pure: no backend and no role decides a
// tool choice; the structured planner carries the chosen one beside its payload.

import type { ResolvedWarning, Wire, WireSchemaViolation } from "@orb/contracts/inference";
import { describeWireSchemaViolation } from "@orb/contracts/inference";
import type { ToolChoice, WireTool } from "../contract/chat.ts";
import type { Candidates, ToolsOption, ToolsProposal, ToolTrait } from "../contract/compose.ts";
import { assertNever } from "../contract/errors.ts";
import type { Resolved } from "../contract/resolved.ts";
import type { StructuredTarget } from "../contract/structured.ts";
import { structuredTargetOf } from "./target.ts";

/** What the caller asks of the tools axis. */
export interface ToolsAsk {
  readonly tools?: readonly WireTool[] | undefined;
  /** The caller's demand. Absent on offered tools means the model decides (`auto`). */
  readonly toolChoice?: ToolChoice | undefined;
}

/** A turn's offered tools let the model decide. */
const MODEL_DECIDES: ToolChoice = { mode: "auto" };

const NO_TOOLS: ToolsOption = { tools: undefined, choice: undefined };

/** What a wire does with caller tools its route cannot carry: refuse the turn naming the cause, or send it without the
 *  tools and say so. A mapped table, so a new wire fails `tsc` until it answers. */
const UNCARRIED_TOOLS: { readonly [W in Wire]: "refuse" | "withdraw" } = {
  "openai-compat": "refuse",
  "anthropic-messages": "refuse",
  "google-generative-ai": "withdraw",
  "agent-sdk": "refuse",
  "local-light": "refuse",
};

const WITHDRAWN_UNSUPPORTED: ResolvedWarning = { code: "sdk_unsupported_tool", message: "The selected model does not support function tools" };
const WITHDRAWN_FOR_NONE: ResolvedWarning = {
  code: "tool_choice_downgraded",
  message: 'tool choice "none" sent as no tools: this model\'s server takes no tool choice, so offered tools would stay callable',
};

function only(option: ToolsOption, trait: ToolTrait, warnings: readonly ResolvedWarning[] = []): ToolsProposal {
  const candidates: Candidates<ToolsOption, ToolTrait> = [{ tag: "demanded", option, trait, warnings }];
  return { ok: true, candidates };
}

function uncarried(wire: Wire, target: StructuredTarget): ToolsProposal {
  const action = UNCARRIED_TOOLS[wire];
  switch (action) {
    case "withdraw":
      return only(NO_TOOLS, "absent", [WITHDRAWN_UNSUPPORTED]);
    case "refuse": {
      const violation: WireSchemaViolation = { kind: "no-vehicle", mode: target.mode, cause: "tools-unsupported" };
      return { ok: false, reasons: [describeWireSchemaViolation(violation)], violations: [violation] };
    }
    default:
      return assertNever(action, "uncarried");
  }
}

function forcedLabel(choice: Extract<ToolChoice, { readonly mode: "required" | "tool" }>): string {
  return choice.mode === "tool" ? `tool:${choice.name}` : choice.mode;
}

/** A forced choice the model takes, with `auto` behind it; one it refuses goes out as `auto` over the same tools, loudly:
 *  `auto` no longer guarantees a call, and a caller that relied on the guarantee must be able to see why it lapsed. */
function forced(tools: readonly WireTool[], choice: Extract<ToolChoice, { readonly mode: "required" | "tool" }>, target: StructuredTarget): ToolsProposal {
  const offered: ToolsOption = { tools, choice: MODEL_DECIDES };
  if (!(choice.mode === "required" ? target.requiredChoice : target.namedChoice)) {
    return only(offered, "offered", [
      { code: "tool_choice_downgraded", message: `tool choice "${forcedLabel(choice)}" sent as "auto": this model rejects forced tool use` },
    ]);
  }
  return {
    ok: true,
    candidates: [
      { tag: "demanded", option: { tools, choice }, trait: "forced", warnings: [] },
      { tag: "fallback", option: offered, trait: "offered", warnings: [] },
    ],
  };
}

/** The tools candidates for this route, or the reasons it carries none. An empty tool list is no tools, under no
 *  choice. A `none` the server cannot carry would leave every offered tool callable, so the tools are withheld instead:
 *  the caller asked for no call, and only withholding the tools guarantees one. */
export function planTools(connection: Resolved, ask: ToolsAsk): ToolsProposal {
  const tools = ask.tools ?? [];
  if (tools.length === 0) {
    return only(NO_TOOLS, "absent");
  }
  const target = structuredTargetOf(connection);
  if (!target.toolsSupported) {
    return uncarried(connection.wire, target);
  }
  const choice = ask.toolChoice ?? MODEL_DECIDES;
  switch (choice.mode) {
    case "auto":
      return only({ tools, choice }, "offered");
    case "none":
      return target.noneChoice ? only({ tools, choice }, "offered") : only(NO_TOOLS, "absent", [WITHDRAWN_FOR_NONE]);
    case "required":
    case "tool":
      return forced(tools, choice, target);
    default:
      return assertNever(choice, "planTools");
  }
}
