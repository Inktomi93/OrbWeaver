// The route a turn is sent on, asked before the turn's request exists. A connection with several routes answers its
// pre-turn questions (do the tools ride, does a forced round or a structured payload ride, does a continued row keep its
// stamp, which attachments convert, what window and turn cells the history is shaped for) from the route the selector will send the turn on, never from its first
// offered route (D68, D288). `turnRouteOf` runs the production selector over a probe turn that states the turn's needs.
//
// The needs and the route decide each other: a route the selector picks for a turn with tools may not carry them, and
// the request the caller then builds drops them, which can move the turn. So the probe repeats with every need the
// chosen route cannot carry dropped, as the caller's request will drop it, until the route carries all that is left.
// A need only ever turns off, so the loop ends within one probe per need, plus the first.
//
// The probe composes the turn's own tool lists, so a list no route takes as written (more strict tools than the route
// allows) refuses the probe as it would refuse the send. Then the tools stand down, the terminal declarations first, as
// a dropped continuation does: the turn composes without them, and the route names why (`tools_withheld_by_route`).
//
// A probe row is never empty (`PROBE_ROW_TEXT`): a wire's plan drops an empty row before it reads `endsOnAssistant`, so
// an empty continued row would compose as a turn ending on the user row, and a Continue would never move the route.
//
// A side generation's item is sent only among its own wire's routes, so the door asks among those for a summarize or
// structured role, under the item's `side-gen` posture, through the reach the item's send reads (`sideGenReach`).
//
// Only this module constructs a `TurnRoute`, and a copy of one is not one, so a caller cannot hand a first-route
// connection, or a re-addressed answer, to a door that asks a per-turn question. The question is minted too: the door
// takes only a `TurnAsk`, which a send family's builder makes from the family's raw ingredients (`turn-ask.ts`), so a
// preview and the send it describes ask with one value and no caller assembles the needs by hand.

import type { ChatApi, ResolvedWarning, StructuredVehicle } from "@orb/contracts/inference";
import { acceptsHistorySystemRows, acceptsMidConversationSystem, WARNING_CODE } from "@orb/contracts/inference";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import { projectJsonSchema, projectToolInput } from "@orb/kit/json-schema";
import { z } from "zod";
import { acceptsAssistantPrefill } from "../capability/index.ts";
import type { ChatHistoryMessage, ChatTool, ChatTurnTask, TranscriptChatRequest } from "../contract/chat.ts";
import { carriesHistory, holdsTranscript } from "../contract/chat.ts";
import { SIDE_GEN_POSTURE } from "../contract/chat-posture.ts";
import type { ComposeRefusal } from "../contract/compose.ts";
import type { OfferedRoute, Resolved } from "../contract/resolved.ts";
import { generationOf, generationReadOf, onRoute, statedSentOnConnection } from "../contract/resolved.ts";
import type { SideGenTask } from "../contract/side-gen.ts";
import type { ToolListing, TurnAsk, TurnAskFamily, TurnNeeds, TurnPrefill, TurnRoute, TurnRouteFacts } from "../contract/turn-route.ts";
import { mintTurnRoute } from "../contract/turn-route.ts";
import type { SentIntent } from "../contract/words.ts";
import { composeRefusalReason, prefillFitFor } from "../plan/compose.ts";
import { acceptsTurnScopedSystem, bindsThinkingToPrefix } from "../plan/reads.ts";
import { structuredTargetOf } from "../plan/target.ts";
import { autoRouteOf, composedTurnOf, selectChatRequest } from "../route/index.ts";
import type { AttachmentVerdict } from "./attachment-fit.ts";
import { attachableTypesOf, attachmentVerdictOf } from "./attachment-fit.ts";
import { carriesOfferedTools, FORCED_TOOL_CHOICE, forcedRoundConnection } from "./chat-rounds.ts";
import { acceptsImageInput, coEmitsProseWithTools } from "./reads.ts";
import { sideGenReach } from "./side-gen.ts";

type RouteReach = (route: OfferedRoute) => boolean;

const EVERY_ROUTE: RouteReach = () => true;

// The needs a probe still asks for; each only ever turns off.
interface Asked {
  readonly tools: boolean;
  readonly terminal: boolean;
  readonly continues: boolean;
}

// A tool the probe offers for a gate's question, asked before the turn's list exists: whether tools ride at all.
const PROBE_TOOL: ChatTool = { type: "function", name: "turn_route_probe", inputSchema: projectToolInput(z.strictObject({})) };
// A wire's plan drops an empty row before it reads where the history ends, so a probe row with no text would leave a
// continued turn ending on the user row, and the probe would never weigh the continuation. Each row carries one character.
const PROBE_ROW_TEXT = ".";
const PROBE_USER_ROW: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: PROBE_ROW_TEXT }] };
const PROBE_ASSISTANT_ROW: ChatHistoryMessage = { role: "assistant", content: [{ type: "text", text: PROBE_ROW_TEXT }] };
// The format a probe sends for a turn that asks for a structured payload before its schema exists: an empty object,
// which no route's grammar ceiling refuses, so the answer is whether the route carries a payload at all.
const PROBE_FORMAT: ResponseFormat = { name: "turn_route_probe", schema: projectJsonSchema(z.strictObject({})) };

// The turn the probe composes: the needs still asked, with no history beyond the row a continuation ends on.
function probeTurn(connection: TranscriptChatRequest["connection"], needs: TurnNeeds, asked: Asked): TranscriptChatRequest {
  const { structured } = needs;
  return {
    connection,
    params: statedSentOnConnection(needs.params, connection),
    posture: needs.posture,
    systemPrompt: { static: "", dynamic: "" },
    history: asked.continues ? [PROBE_USER_ROW, PROBE_ASSISTANT_ROW] : [PROBE_USER_ROW],
    tools: probeTools(needs, asked),
    toolChoice: asked.tools && needs.forced === true ? FORCED_TOOL_CHOICE : undefined,
    terminalToolsAttached: asked.terminal,
    prefillReasoning: asked.continues ? needs.prefillReasoning : undefined,
    responseFormat: structured === undefined ? undefined : (structured.format ?? PROBE_FORMAT),
    withheld: structured?.withheld,
    signal: new AbortController().signal,
  };
}

// The tools the probe declares: each asked list as the send carries it, and the stand-in where a list is not yet known.
function probeTools(needs: TurnNeeds, asked: Asked): readonly ChatTool[] | undefined {
  const listed = [...(asked.tools ? (needs.tools ?? []) : []), ...(asked.terminal ? (needs.terminal ?? []) : [])];
  const unknown = (asked.tools && needs.tools === null) || (asked.terminal && needs.terminal === null);
  const tools = unknown ? [...listed, PROBE_TOOL] : listed;
  return tools.length > 0 ? tools : undefined;
}

// Whether a list asks for tools: a gate's `null` asks whether any ride.
function asksFor(list: ToolListing): boolean {
  return list === null || list.length > 0;
}

// The connection addressed by the route the selector sends the probe on, among the routes the turn may reach. A
// one-route row, a session protocol and a turn no route composes stay as resolved, as their turns are sent.
function sentRouteOf(connection: Resolved<ChatTurnTask>, needs: TurnNeeds, asked: Asked, reaches: RouteReach): Resolved<ChatTurnTask> {
  const { routes } = connection;
  if (routes === undefined || !holdsTranscript(connection)) {
    return connection;
  }
  const selected = selectChatRequest(probeTurn(connection, needs, asked), reaches);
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

// The tool needs a probe may stand down when their lists refuse the route, the terminal declarations first: the
// narrative's own tools outrank the state the fold carries beside it.
const TOOL_NEEDS = ["tools", "terminal"] as const;
type ToolNeed = (typeof TOOL_NEEDS)[number];
const WITHHELD_ORDER = [["terminal"], ["tools"], ["tools", "terminal"]] as const satisfies readonly (readonly ToolNeed[])[];

// One probe: the route the asked needs are sent on, what it carries, and the needs it leaves the turn's request.
interface ProbeStep {
  readonly sent: Resolved<ChatTurnTask>;
  readonly carriesTools: boolean;
  readonly coEmitsProse: boolean;
  readonly fit: TurnPrefill;
  readonly left: Asked;
  /** The notice of each tool need this probe stood down because the route refuses its list. */
  readonly notices: Partial<Record<ToolNeed, ResolvedWarning>>;
}

// The turn the asked needs compose to on the route, or its refusal; a session route composes no transcript.
function refusalOn(sent: Resolved<ChatTurnTask>, needs: TurnNeeds, asked: Asked): ComposeRefusal | null {
  if (!holdsTranscript(sent)) {
    return null;
  }
  const composed = composedTurnOf(probeTurn(sent, needs, asked));
  return composed.ok ? null : composed;
}

// The tool needs whose drop lets the route compose the turn, where the asked lists refuse it, each with its notice. A
// refusal no drop of tools cures is the send's own, and stays for the send to raise. A withheld list is a fallback, so on a
// pin its notice names the route `auto` would carry the lists on, when one would; the pin still sends.
function withheldOn(sent: Resolved<ChatTurnTask>, needs: TurnNeeds, asked: Asked, reaches: RouteReach): ProbeStep["notices"] {
  const refusal = refusalOn(sent, needs, asked);
  if (refusal === null || !holdsTranscript(sent)) {
    return {};
  }
  const cure = WITHHELD_ORDER.find((drop) => drop.every((need) => asked[need]) && refusalOn(sent, needs, without(asked, drop)) === null) ?? [];
  if (cure.length === 0) {
    return {};
  }
  const autoApi = autoRouteOf(probeTurn(sent, needs, asked), reaches);
  return Object.fromEntries(cure.map((need) => [need, withheldWarning(need, refusal, autoApi)]));
}

// The asked needs with these tool needs stood down.
function without(asked: Asked, drop: readonly ToolNeed[]): Asked {
  return { ...asked, tools: asked.tools && !drop.includes("tools"), terminal: asked.terminal && !drop.includes("terminal") };
}

function probeStep(connection: Resolved<ChatTurnTask>, needs: TurnNeeds, asked: Asked, reaches: RouteReach): ProbeStep {
  const sent = sentRouteOf(connection, needs, asked, reaches);
  const carriesTools = carriesOfferedTools(sent);
  const coEmitsProse = coEmitsProseWithTools(generationOf(sent));
  const carried: Asked = { ...asked, tools: asked.tools && carriesTools, terminal: asked.terminal && carriesTools && coEmitsProse };
  const notices = withheldOn(sent, needs, carried, reaches);
  const { tools, terminal } = without(
    carried,
    TOOL_NEEDS.filter((need) => notices[need] !== undefined),
  );
  const fit = prefillOn(sent, tools || terminal);
  const left: Asked = { tools, terminal, continues: asked.continues && fit.honored };
  return { sent, carriesTools, coEmitsProse, fit, left, notices };
}

// The notice a withheld list raises: which list stood down, and the route's refusal.
function withheldWarning(need: ToolNeed, refusal: ComposeRefusal, autoApi: ChatApi | null): ResolvedWarning {
  const list = need === "tools" ? "the turn's tools" : "the turn's terminal declarations";
  const message = `${list} did not ride: ${composeRefusalReason(refusal)}`;
  return autoApi === null
    ? { code: WARNING_CODE.toolsWithheldByRoute, message }
    : { code: WARNING_CODE.toolsWithheldByRoute, message: `${message}; auto would send them on ${autoApi}`, autoApi };
}

function sameAsked(a: Asked, b: Asked): boolean {
  return a.tools === b.tools && a.terminal === b.terminal && a.continues === b.continues;
}

// Whether the turn's forced round rides on its route as a forced `tools[]` array, and whether the round composed there
// keeps the forced choice. A model that refuses a required choice, or one that cannot force a call while it thinks,
// sends the choice as `auto`, so the model may answer without a call.
function forcedOn(sent: Resolved<ChatTurnTask>, needs: TurnNeeds, left: Asked): { readonly rides: boolean; readonly held: boolean } {
  const forced = left.tools && needs.forced === true ? forcedRoundConnection(sent) : null;
  if (forced === null) {
    return { rides: false, held: false };
  }
  const composed = composedTurnOf(probeTurn(forced, needs, left));
  return { rides: true, held: composed.ok && composed.chosen.tools.trait === "forced" };
}

// The notices of the lists the probes stood down, each from the probe that stood it down.
type WithheldNotices = Readonly<Record<ToolNeed, ResolvedWarning | null>>;

// The route's facts once the probe settled: what the turn's request still asks, and what the route carries.
function settled<E extends ToolListing, M extends ToolListing>(
  step: ProbeStep,
  needs: TurnNeeds<E, M>,
  facts: { readonly prefill: TurnPrefill; readonly withheld: WithheldNotices },
): TurnRouteFacts<ChatTurnTask, E, M> {
  const { sent, left } = step;
  const generation = generationOf(sent);
  const forced = forcedOn(sent, needs, left);
  const withheld: readonly StructuredVehicle[] = needs.structured?.withheld ?? [];
  return {
    connection: sent,
    params: needs.params,
    tools: needs.tools,
    terminal: needs.terminal,
    carriesTools: step.carriesTools,
    coEmitsProse: step.coEmitsProse,
    toolsRide: left.tools,
    forcedRound: forced.rides,
    choiceForced: forced.held,
    terminalRides: left.terminal,
    toolsWithheld: facts.withheld.tools,
    terminalWithheld: facts.withheld.terminal,
    prefill: facts.prefill,
    structured: structuredTargetOf(sent).vehicles.filter((vehicle) => !withheld.includes(vehicle)),
    attachable: attachableTypesOf(sent),
    imageInput: acceptsImageInput(generation),
    systemRows: {
      thinkingBindsToPrefix: bindsThinkingToPrefix(generation),
      turnScoped: acceptsTurnScopedSystem(generation) && acceptsMidConversationSystem(generation) && acceptsHistorySystemRows(generation),
    },
  };
}

// The fixed point over the routes the turn may reach.
function routeAmong<E extends ToolListing, M extends ToolListing, F extends TurnAskFamily>(
  connection: Resolved<ChatTurnTask>,
  needs: TurnNeeds<E, M>,
  reaches: RouteReach,
): TurnRoute<ChatTurnTask, E, M, F> {
  let asked: Asked = { tools: asksFor(needs.tools), terminal: asksFor(needs.terminal), continues: needs.continues };
  // The drop a continuation's stand-down reports, from the probe that stood it down.
  let stoodDown: ResolvedWarning | undefined;
  let withheld: WithheldNotices = { tools: null, terminal: null };
  while (true) {
    const step = probeStep(connection, needs, asked, reaches);
    if (asked.continues && !step.left.continues) {
      stoodDown = step.fit.warning;
    }
    withheld = { ...withheld, ...step.notices };
    if (sameAsked(asked, step.left)) {
      // A continuation a probe dropped stays dropped: the turn sends no stamp, so no later route revives it.
      const prefill = needs.continues ? { honored: step.left.continues, ...(stoodDown === undefined ? {} : { warning: stoodDown }) } : step.fit;
      return mintTurnRoute(settled(step, needs, { prefill, withheld }));
    }
    asked = step.left;
  }
}

/** The route the selector sends the asked turn on, and what the turn carries there. The route is one of the ask's
 *  connection's own, so it serves the connection's task. A summarize or structured role's connection answers for its
 *  item: a `side-gen` turn among its own wire's routes, as {@link sideGenReach} sends it. Only a send family's builder
 *  makes the ask (`roles/turn-ask.ts`), so the door never answers a hand-built question. */
export function turnRouteOf<E extends ToolListing, M extends ToolListing, F extends TurnAskFamily>(
  ask: TurnAsk<"buddy", SentIntent, E, M, F>,
): TurnRoute<"buddy", E, M, F>;
export function turnRouteOf<E extends ToolListing, M extends ToolListing, F extends TurnAskFamily>(
  ask: TurnAsk<"chat", SentIntent, E, M, F> | TurnAsk<SideGenTask, SentIntent, E, M, F>,
): TurnRoute<"chat", E, M, F>;
export function turnRouteOf<E extends ToolListing, M extends ToolListing, F extends TurnAskFamily>(
  ask: TurnAsk<ChatTurnTask, SentIntent, E, M, F> | TurnAsk<SideGenTask, SentIntent, E, M, F>,
): TurnRoute<ChatTurnTask, E, M, F> {
  const { connection, needs } = ask;
  if (isSideGenTask(connection)) {
    return routeAmong<E, M, F>({ ...connection, task: "chat" }, { ...needs, posture: SIDE_GEN_POSTURE }, sideGenReach(connection));
  }
  return routeAmong<E, M, F>(connection, needs, EVERY_ROUTE);
}

function isSideGenTask(connection: Resolved<ChatTurnTask> | Resolved<SideGenTask>): connection is Resolved<SideGenTask> {
  return connection.task === "summarize" || connection.task === "structured";
}

/** What the turn's route does with an attachment of this media type. */
export function turnAttachmentVerdict(route: TurnRoute<ChatTurnTask, ToolListing, ToolListing>, mediaType: string): AttachmentVerdict {
  return attachmentVerdictOf(route.connection, mediaType);
}
