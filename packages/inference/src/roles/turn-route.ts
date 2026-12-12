// The route a turn is sent on, asked before the turn's request exists. A connection with several routes answers its
// pre-turn questions (do the tools ride, does a continued row keep its stamp, which attachments convert, what window
// and turn cells the history is shaped for) from the route the selector will send the turn on, never from its first
// offered route (D68, D288). `turnRouteOf` runs the production selector over a probe turn that states the turn's needs.
//
// The needs and the route decide each other: a route the selector picks for a turn with tools may not carry them, and
// the request the caller then builds drops them, which can move the turn. So the probe repeats with every need the
// chosen route cannot carry dropped, as the caller's request will drop it, until the route carries all that is left.
// A need only ever turns off, so the loop ends within one probe per need, plus the first.
//
// The answer is branded: only this module mints a `TurnRoute`, so a caller cannot hand a first-route connection to a
// door that asks a per-turn question.

import type { CarriedOnlyAttachmentType } from "@orb/contracts/assets";
import type { ResolvedWarning } from "@orb/contracts/inference";
import { acceptsAssistantPrefill, coEmitsProseWithTools } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatHistoryMessage, ChatTool, ChatTurnTask, TranscriptChatRequest } from "../contract/chat.ts";
import { carriesHistory, holdsTranscript } from "../contract/chat.ts";
import type { Resolved } from "../contract/resolved.ts";
import { generationOf, generationReadOf, onRoute, statedOnConnection } from "../contract/resolved.ts";
import { prefillFitFor } from "../plan/compose.ts";
import { selectChatRequest } from "../route/index.ts";
import type { AttachmentVerdict } from "./attachment-fit.ts";
import { attachableTypesOf, attachmentVerdictOf } from "./attachment-fit.ts";
import { carriesOfferedTools, FORCED_TOOL_CHOICE } from "./chat-rounds.ts";

/** What a turn asks of its route before its request exists. */
export interface TurnNeeds {
  /** The params the turn states; a value no offered route's model takes is removed here, as the turn removes it (D68). */
  readonly params: UserIntent;
  /** The turn offers tools it executes. */
  readonly tools: boolean;
  /** The turn forces a call to one of its tools: a forced tool round. Asked only while the tools ride. */
  readonly forced?: boolean | undefined;
  /** The turn offers terminal declarations (D112), which ride only where the route writes prose beside tool calls. */
  readonly terminal: boolean;
  /** The turn ends on an assistant row it asks the model to continue: a Continue, or an authored tail prefill. */
  readonly continues: boolean;
  /** The authored chain of thought the turn rides for a continued row. */
  readonly prefillReasoning?: string | undefined;
  readonly responseFormat?: ResponseFormat | undefined;
}

/** Whether a continued trailing row keeps its stamp on the route, and the drop the turn reports where its tools stood
 *  the stamp down. A model that cannot continue a row is not honored and carries no warning. */
export interface TurnPrefill {
  readonly honored: boolean;
  readonly warning?: ResolvedWarning | undefined;
}

declare const turnRouteBrand: unique symbol;

/** The route a turn with given {@link TurnNeeds} is sent on, and what it carries there. Only {@link turnRouteOf} mints
 *  one. */
export interface TurnRoute<T extends ChatTurnTask = "chat"> {
  readonly [turnRouteBrand]: true;
  /** The connection addressed by that route. Its offered routes stay on it, so the runner still chooses over the real
   *  request, and every fact read off it is the route's. */
  readonly connection: Resolved<T>;
  /** The route carries offered tools, as a `tools[]` array or a server the runtime drives. */
  readonly carriesTools: boolean;
  /** The route writes prose beside tool calls. */
  readonly coEmitsProse: boolean;
  /** The turn's executed tools ride. */
  readonly toolsRide: boolean;
  /** The turn's terminal declarations ride. */
  readonly terminalRides: boolean;
  readonly prefill: TurnPrefill;
  /** The attachment types beside pictures and video the route sends. */
  readonly attachable: readonly CarriedOnlyAttachmentType[];
}

// The needs a probe still asks for; each only ever turns off.
interface Asked {
  readonly tools: boolean;
  readonly terminal: boolean;
  readonly continues: boolean;
}

// A tool the probe offers in place of the turn's own: the route choice reads only that tools ride, never their schemas.
const PROBE_TOOL: ChatTool = { type: "function", name: "turn_route_probe", inputSchema: { type: "object", properties: {} } };
const PROBE_USER_ROW: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "" }] };
const PROBE_ASSISTANT_ROW: ChatHistoryMessage = { role: "assistant", content: [{ type: "text", text: "" }] };

// The turn the probe composes: the needs still asked, with no history beyond the row a continuation ends on.
function probeTurn(connection: TranscriptChatRequest["connection"], needs: TurnNeeds, asked: Asked): TranscriptChatRequest {
  return {
    connection,
    params: statedOnConnection(needs.params, connection),
    systemPrompt: { static: "", dynamic: "" },
    history: asked.continues ? [PROBE_USER_ROW, PROBE_ASSISTANT_ROW] : [PROBE_USER_ROW],
    tools: asked.tools || asked.terminal ? [PROBE_TOOL] : undefined,
    toolChoice: asked.tools && needs.forced === true ? FORCED_TOOL_CHOICE : undefined,
    terminalToolsAttached: asked.terminal,
    prefillReasoning: asked.continues ? needs.prefillReasoning : undefined,
    responseFormat: needs.responseFormat,
    signal: new AbortController().signal,
  };
}

// The connection addressed by the route the selector sends the probe on. A one-route row, a session protocol and a turn
// no route composes stay as resolved, as their turns are sent.
function sentRouteOf(connection: Resolved<ChatTurnTask>, needs: TurnNeeds, asked: Asked): Resolved<ChatTurnTask> {
  const { routes } = connection;
  if (routes === undefined || !holdsTranscript(connection)) {
    return connection;
  }
  const selected = selectChatRequest(probeTurn(connection, needs, asked));
  if (!(selected.ok && carriesHistory(selected.request))) {
    return connection;
  }
  const sentOn = selected.request.connection.route;
  const chosen = routes.find((route) => route.route === sentOn);
  return chosen === undefined ? connection : onRoute(connection, chosen);
}

// Whether a continued row keeps its stamp on the route beside the tools that ride with it.
function prefillOn(route: Resolved<ChatTurnTask>, toolsRide: boolean): TurnPrefill {
  if (!acceptsAssistantPrefill(generationReadOf(route))) {
    return { honored: false };
  }
  return prefillFitFor(route, { tools: toolsRide ? "offered" : "absent" });
}

function minted(route: Omit<TurnRoute<ChatTurnTask>, typeof turnRouteBrand>): TurnRoute<ChatTurnTask> {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 4: the TurnRoute brand mints only at this step (UNSAFE_CAST_HOMES)
  return route as TurnRoute<ChatTurnTask>;
}

// One probe: the route the asked needs are sent on, what it carries, and the needs it leaves the turn's request.
interface ProbeStep {
  readonly sent: Resolved<ChatTurnTask>;
  readonly carriesTools: boolean;
  readonly coEmitsProse: boolean;
  readonly fit: TurnPrefill;
  readonly left: Asked;
}

function probeStep(connection: Resolved<ChatTurnTask>, needs: TurnNeeds, asked: Asked): ProbeStep {
  const sent = sentRouteOf(connection, needs, asked);
  const carriesTools = carriesOfferedTools(sent);
  const coEmitsProse = coEmitsProseWithTools(generationOf(sent));
  const tools = asked.tools && carriesTools;
  const terminal = asked.terminal && carriesTools && coEmitsProse;
  const fit = prefillOn(sent, tools || terminal);
  const left: Asked = { tools, terminal, continues: asked.continues && fit.honored };
  return { sent, carriesTools, coEmitsProse, fit, left };
}

function sameAsked(a: Asked, b: Asked): boolean {
  return a.tools === b.tools && a.terminal === b.terminal && a.continues === b.continues;
}

/** The route the selector sends a turn with these needs on, and what the turn carries there. The route is one of the
 *  connection's own, so it serves the connection's task. */
export function turnRouteOf(connection: Resolved<"chat">, needs: TurnNeeds): TurnRoute;
export function turnRouteOf(connection: Resolved<"buddy">, needs: TurnNeeds): TurnRoute<"buddy">;
export function turnRouteOf(connection: Resolved<ChatTurnTask>, needs: TurnNeeds): TurnRoute<ChatTurnTask> {
  let asked: Asked = { tools: needs.tools, terminal: needs.terminal, continues: needs.continues };
  // The drop a continuation's stand-down reports, from the probe that stood it down.
  let stoodDown: ResolvedWarning | undefined;
  for (;;) {
    const step = probeStep(connection, needs, asked);
    if (asked.continues && !step.left.continues) {
      stoodDown = step.fit.warning;
    }
    if (sameAsked(asked, step.left)) {
      return minted({
        connection: step.sent,
        carriesTools: step.carriesTools,
        coEmitsProse: step.coEmitsProse,
        toolsRide: step.left.tools,
        terminalRides: step.left.terminal,
        // A continuation a probe dropped stays dropped: the turn sends no stamp, so no later route revives it.
        prefill: needs.continues ? { honored: step.left.continues, ...(stoodDown === undefined ? {} : { warning: stoodDown }) } : step.fit,
        attachable: attachableTypesOf(step.sent),
      });
    }
    asked = step.left;
  }
}

/** What the turn's route does with an attachment of this media type. */
export function turnAttachmentVerdict(route: TurnRoute<ChatTurnTask>, mediaType: string): AttachmentVerdict {
  return attachmentVerdictOf(route.connection, mediaType);
}
