// The structured state round (the vehicle a game's connection may prefer over a forced tool round), the inventory
// audit both tool vehicles run, and the fold of a round's tool calls into a state delta.

import type { RpgTurnTranscriptMessage } from "@orb/contracts/chat";
import type { ProseOverrides, ProseSlotId } from "@orb/contracts/prose";
import { resolveProseText } from "@orb/contracts/prose";
import type {
  ExtractionRefs,
  RpgRecordedToolCall,
  RpgSnapshotState,
  RpgStateRoundTool,
  RpgStructuredChanges,
  RpgStructuredRoundShape,
  RpgToolCall,
  RpgTrackerDef,
} from "@orb/contracts/rpg";
import { RPG_NO_CHANGES_TOOL, RPG_STRUCTURED_ROUND_SHAPES, rpgExtractionSchema } from "@orb/contracts/rpg";
import type { ForcedToolRoundInput, Resolved, StructuredRoundSend, TurnRoute, WordFreeIntent } from "@orb/inference";
import {
  GenerationObservationPersistenceError,
  planStructuredFor,
  runStructuredChat,
  structuredRoundSend,
  toForcedToolRoundRequest,
  turnRouteOf,
} from "@orb/inference";
import type { ChatId, ChatTurnId } from "@orb/kit/ids";
import type { WireReady } from "@orb/kit/json-schema";
import { projectJsonSchema } from "@orb/kit/json-schema";
import type { StateRoundPlans } from "#src/domain/rpg/contract/params.ts";
import type { RpgRoundsDeps, StructuredRound } from "#src/domain/rpg/contract/rounds.ts";
import type { RpgRunToolRound, RpgStateDelta } from "#src/domain/rpg/contract/service.ts";
import { constrainExtractionSchema, recordToolCalls, toolCallsToExtraction } from "#src/domain/rpg/substrate/extraction.ts";
import { STATE_ROUND_WITHHELD, toolRoundRoute } from "#src/domain/rpg/substrate/readonly-axis.ts";
import { describePatchFields, patchChangesToToolCalls, stateRoundPatchSchema } from "#src/domain/rpg/substrate/structured-patch.ts";
import { stateRoundChangesSchema, structuredChangesToToolCalls } from "#src/domain/rpg/substrate/structured-round.ts";
import { UPDATE_INVENTORY_TOOL_NAME } from "#src/domain/rpg/substrate/tools.ts";
import { buildActorRefIndex, extractionToStateDelta } from "../apply.ts";
import { createExtractionMints } from "../mints.ts";
import { stateRoundIntent } from "./round-connection.ts";
import {
  auditFailure,
  isCancelled,
  logCancelled,
  logExtractionOutcome,
  logToolCallLosses,
  logToolRoundUsage,
  roundFailure,
  safeJson,
  truncatedRoundFailure,
} from "./round-log.ts";

/** The structured state round's `responseFormat.name`, and the vehicle name its logs and trace carry. */
const STATE_CHANGES_SCHEMA_NAME = "rpg_state_changes";

export const STRUCTURED_ROUND_VEHICLE = "structured state round";

/** The host-facing reason a structured state round that answered outside its schema records. */
const STRUCTURED_REPLY_UNREADABLE = "the model's state reply was not a list of changes";

const INVENTORY_NAME_WHITESPACE = /\s+/u;

/** A cheap round normally gets one shot. A measured hosted-model failure skipped Inventory twice even though
 *  the latest beat named an existing key at a new location, while writing the same fact into Scene + Journal.
 *  Do not double every round: the narrow completeness pass fires only when (a) the first pass omitted the
 *  inventory tool, (b) inventory already exists, and (c) the latest committed beat names one of those items.
 *  The second model sees only update_inventory + no_changes, so it can either repair the proven ambiguity or
 *  decline it without repeating another plane.
 *
 *  TWO DECLARED LIMITS (stated, not silently inherited; both are the CONSEQUENCE of clause (b)+(c)):
 *    1. It is BLIND TO A FIRST ACQUISITION. Clause (b) requires an already-owned item and clause (c) requires
 *       the beat to NAME one, so the empty-pack miss (a measured Sabine beat: a thing acquired into a pack
 *       holding nothing) can never trigger this repair — the exact defect class the audit reads as if it
 *       covered. Reaching it needs an ACQUISITION-CUE detector over the beat text, and that escalation is
 *       DEFERRED by the owner's own sequencing: the owner ruled the fix prompt-first and said "measurement
 *       over real turns follows before any detector escalation". The prompt arm is now on BOTH vehicles
 *       (`rpg.extract.plane.inventory` v4 here, `rpg.extract.tool.updateInventory` v4 for the fold), and the
 *       measurement HAS run: on the empty-pack acquisition corpus the description-only (folded) teaching
 *       moved 16/20 → 19/20, which is parity with the tool round's 35/36 reference (Fisher p=1.00, against
 *       p=0.05 for the un-clauses arm), with 0/6 control false-fires. The escalation is therefore NOT
 *       triggered. Re-open it only on a measured rate whose Wilson-95 UPPER bound sits below that 97.2%
 *       reference — a heuristic, not a measurement, is what this gate must never grow on the strength of.
 *    2. It never runs on a FOLDED turn that emitted anything. A folded flush with ≥1 co-emitted call goes
 *       straight through `foldTurnToolCalls` (`domain/rpg/chat-ops/flush.ts` `resolveStateRound`), which makes
 *       ZERO model calls by construction — an audit there would resurrect exactly the second call R1/D112
 *       deleted, post-commit, on the mode most games run. A folded turn that emitted NOTHING already falls
 *       back to this round and inherits the audit with it. So the fold's write-surface repair is its TOOL
 *       DESCRIPTION, not a second pass; that is why the clause had to be ported onto the description at all. */
function needsInventoryAudit(baseState: RpgSnapshotState, transcript: readonly RpgTurnTranscriptMessage[], calls: readonly RpgToolCall[]): boolean {
  if (calls.some((call) => call.name === UPDATE_INVENTORY_TOOL_NAME)) {
    return false;
  }
  const latestBeat = transcript.at(-1)?.content.toLocaleLowerCase() ?? "";
  if (latestBeat.length === 0) {
    return false;
  }
  return baseState.actorState.some((actor) =>
    actor.volatile.inventory.some((item) => {
      const name = item.name.trim().toLocaleLowerCase();
      if (name.length === 0) {
        return false;
      }
      if (latestBeat.includes(name)) {
        return true;
      }
      const words = name.split(INVENTORY_NAME_WHITESPACE);
      return words.length > 1 && latestBeat.includes(words.slice(-2).join(" "));
    }),
  );
}

/** What the selective inventory pass came back with: its calls, and the failure of a pass the output cap cut before any call.
 *  A provider throw costs only the audit and carries no failure; a cut is the same silent no-writes fold the primary round refuses. */
interface InventoryAudit {
  readonly calls: readonly RpgToolCall[];
  readonly failure: Error | null;
}

/** Run the selective inventory pass without making the primary round own a second provider-error branch. */
async function runInventoryAudit(args: {
  readonly deps: RpgRoundsDeps;
  readonly round: ForcedToolRoundInput;
  readonly prose: ProseOverrides;
  readonly turnId: ChatTurnId;
}): Promise<InventoryAudit> {
  const { chatId } = args.round;
  const { connection } = args.round.route;
  try {
    const audit = await args.deps.executor.runChatTurn(
      toForcedToolRoundRequest({ ...args.round, systemPrompt: resolveProseText("rpg.extract.plane.inventory", args.prose) }),
    );
    logToolRoundUsage({ logger: args.deps.logger, chatId, api: connection.api, pass: "inventory-audit", result: audit });
    const calls = audit.toolCalls ?? [];
    args.deps.trace?.({ phase: "tool", chatId, turnId: args.turnId, vehicle: "cheap inventory audit", calls: recordToolCalls(calls) });
    const failure = truncatedRoundFailure({
      logger: args.deps.logger,
      chatId,
      model: connection.model,
      api: connection.api,
      pass: "inventory-audit",
      result: audit,
    });
    return { calls, failure };
  } catch (err) {
    if (err instanceof GenerationObservationPersistenceError) {
      throw err;
    }
    args.deps.logger.warn({ event: "rpg.inventory-audit.failed", chatId, model: connection.model, api: connection.api, err }, "rpg inventory audit failed");
    return { calls: [], failure: null };
  }
}

/** The round's calls plus the selective inventory pass's, when {@link needsInventoryAudit} says the beat earned one. The
 *  calls the primary round made stay applied beside a cut audit's `failure`, which the caller carries onto the round's delta. */
export async function withInventoryAudit(args: {
  readonly deps: RpgRoundsDeps;
  /** The primary round; the audit sends a subset of its tools, on the route asked with that subset. */
  readonly round: ForcedToolRoundInput;
  /** The connection and the round params the primary round's route was asked with. */
  readonly asked: { readonly conn: Resolved<"chat">; readonly params: WordFreeIntent };
  readonly prose: ProseOverrides;
  readonly turnId: ChatTurnId;
  readonly baseState: RpgSnapshotState;
  readonly transcript: readonly RpgTurnTranscriptMessage[];
  readonly calls: readonly RpgToolCall[];
}): Promise<InventoryAudit> {
  if (!needsInventoryAudit(args.baseState, args.transcript, args.calls)) {
    return { calls: args.calls, failure: null };
  }
  const tools = args.round.route.tools.filter((tool) => tool.name === UPDATE_INVENTORY_TOOL_NAME || tool.name === RPG_NO_CHANGES_TOOL);
  // The subset asks its own route, so the route weighs the list the audit sends; one that carries no forced round skips
  // the audit and keeps the primary round's calls.
  const route = toolRoundRoute(args.asked.conn, args.asked.params, tools);
  if (!route.forcedRound) {
    return { calls: args.calls, failure: null };
  }
  const audit = await runInventoryAudit({ deps: args.deps, round: { ...args.round, route }, prose: args.prose, turnId: args.turnId });
  return { calls: [...args.calls, ...audit.calls], failure: audit.failure };
}

/** The dedicated round's shared tail, whichever vehicle carried the calls: fold them → an RpgExtraction → the
 *  SAME state delta the structured arm produces (`no_changes` and any unknown tool contribute nothing — the
 *  quiet-turn no-op). A call the fold threw away is NAMED, the same way the folded arm names its drops (EXT-4a:
 *  equal drop semantics means equal VISIBILITY too — the dedicated round was the one vehicle that dropped silently). */
export async function foldRoundCalls(
  deps: RpgRoundsDeps,
  args: {
    readonly chatId: ChatId;
    readonly conn: Resolved<"chat">;
    readonly baseState: RpgSnapshotState;
    readonly refs: ExtractionRefs;
    readonly calls: readonly RpgToolCall[];
    readonly trackerDefs: readonly RpgTrackerDef[];
    /** A structured patch reply's entries that never formed a call: already `dropped` rows, recorded after the calls. */
    readonly unassembled?: readonly RpgRecordedToolCall[] | undefined;
    readonly vehicle: string;
    readonly events?: { readonly unparseable: string; readonly stripped: string } | undefined;
  },
): Promise<RpgStateDelta> {
  const { chatId, conn, baseState, refs, calls, trackerDefs } = args;
  logToolCallLosses({ logger: deps.logger, chatId, model: conn.model, api: conn.api, calls, vehicle: args.vehicle, events: args.events });
  const extraction = toolCallsToExtraction(calls);
  const participantIndex = buildActorRefIndex(await deps.rpgChatOps.resolveRpgParticipants(chatId));
  const delta = extractionToStateDelta(baseState, extraction, createExtractionMints(deps.idSource), { participantIndex, trackerDefs });
  logExtractionOutcome({
    logger: deps.logger,
    chatId,
    model: conn.model,
    api: conn.api,
    actorRefs: refs.actorRefs.length,
    base: baseState,
    participantIndex,
    parsed: extraction,
    delta,
  });
  return { ...delta, recordedToolCalls: [...recordToolCalls(calls), ...(args.unassembled ?? [])] };
}

/** How each shape's reply decodes back to tool calls — a mapped Record, so a new shape without a decoder fails tsc.
 *  The patch list decodes against the round's own tools (their field paths, types and per-call enums). */
const STRUCTURED_DECODERS: Readonly<Record<RpgStructuredRoundShape, (value: unknown, tools: readonly RpgStateRoundTool[]) => RpgStructuredChanges | null>> = {
  union: (value) => structuredChangesToToolCalls(value),
  patch: patchChangesToToolCalls,
};

/** The state round's tools for each structured shape, as `buildStructuredRoundTools` builds them. */
export type StructuredRoundTools = Readonly<Record<RpgStructuredRoundShape, readonly RpgStateRoundTool[]>>;

/** One shape's response schema for a set of round tools. */
function shapeSchema(shape: RpgStructuredRoundShape, refs: ExtractionRefs, tools: readonly RpgStateRoundTool[]): WireReady {
  return shape === "union"
    ? stateRoundChangesSchema(constrainExtractionSchema(projectJsonSchema(rpgExtractionSchema), refs), tools)
    : projectJsonSchema(stateRoundPatchSchema(tools));
}

/** Each shape's frame slot: the union lists whole calls, the patch list single fields. */
const STRUCTURED_FRAMES: Readonly<Record<RpgStructuredRoundShape, ProseSlotId>> = {
  union: "rpg.extract.structuredRoundFrame",
  patch: "rpg.extract.patchRoundFrame",
};

/** The round's two structured sends and the planner's answers for this connection under the round's own `params`
 *  ({@link stateRoundIntent}), each send built at most once and only when a caller asks: a tool row that never needs a
 *  structured round never projects either schema. The shape is the first candidate the plan fits, in
 *  `RPG_STRUCTURED_ROUND_SHAPES` order. Each shape is built from its own tools (`buildStructuredRoundTools`), and the
 *  tool round's own list is the `union` set. A shape's plan and its request read one send, so the round goes out on the
 *  route its shape was planned on. `route` is the tool round's, asked with the tools it sends, so whether its `required`
 *  goes out as asked is answered for that list. */
export function structuredShapes(
  route: TurnRoute,
  refs: ExtractionRefs,
  tools: StructuredRoundTools,
  params: WordFreeIntent,
): { readonly sends: (shape: RpgStructuredRoundShape) => StructuredRoundSend; readonly plans: StateRoundPlans } {
  const conn = route.connection;
  const built = new Map<RpgStructuredRoundShape, StructuredRoundSend>();
  const sends = (shape: RpgStructuredRoundShape): StructuredRoundSend => {
    const found = built.get(shape);
    if (found !== undefined) {
      return found;
    }
    const send = structuredRoundSend(conn, {
      params,
      format: { name: STATE_CHANGES_SCHEMA_NAME, schema: shapeSchema(shape, refs, tools[shape]) },
      withheld: STATE_ROUND_WITHHELD,
    });
    built.set(shape, send);
    return send;
  };
  // Each shape is planned on the route its own write is sent on, which its schema can move off the connection's
  // first route, so the shape chosen is one its send carries.
  const fits = (shape: RpgStructuredRoundShape): boolean => {
    const send = sends(shape);
    const sent = turnRouteOf(send.ask);
    return sent.structured.length > 0 && planStructuredFor(sent.connection, { formats: [send.format], withheld: STATE_ROUND_WITHHELD }).ok;
  };
  const structuredShape = (): RpgStructuredRoundShape | null => RPG_STRUCTURED_ROUND_SHAPES.find(fits) ?? null;
  return { sends, plans: { toolRoundForced: route.choiceForced, structuredShape } };
}

/** Build the structured round in `shape`. The system prompt is `lead` (the tool round's own header, plane teaching
 *  and refs — or the inventory audit's plane) plus the shape's frame and every tool with its description and, for the
 *  patch list, the field paths it may name. They ride the prompt because a grammar-only wire (Ollama `format`) never
 *  shows the model the schema. */
export function structuredRound(
  shape: RpgStructuredRoundShape,
  send: StructuredRoundSend,
  tools: readonly RpgStateRoundTool[],
  frame: { readonly lead: string; readonly prose: ProseOverrides },
): StructuredRound {
  const toolLines = tools.map((tool) =>
    shape === "patch" && tool.name !== RPG_NO_CHANGES_TOOL
      ? `${tool.name}: ${tool.description}\n  fields: ${describePatchFields(tool).join(", ")}`
      : `${tool.name}: ${tool.description}`,
  );
  const framing = [resolveProseText(STRUCTURED_FRAMES[shape], frame.prose), ...toolLines].join("\n");
  return {
    shape,
    tools,
    send,
    systemPrompt: [frame.lead, framing].join("\n\n"),
  };
}

/** What one structured state call came back with. A `failed` call `replied` when the model answered and the answer was
 *  no list of changes (a reply the output cap cut reads so), and did not when the provider threw. */
type StructuredCalls =
  | { readonly kind: "calls"; readonly calls: readonly RpgToolCall[]; readonly unassembled: readonly RpgRecordedToolCall[] }
  | { readonly kind: "failed"; readonly err: unknown; readonly replied: boolean }
  | { readonly kind: "cancelled" };

/** Ask for one structured state reply and decode it to tool calls. A provider throw and a reply outside the shape
 *  are both `failed` (logged on the caller's own events); a cancel read off the signal is not a failure. Entries that
 *  were not a change, and patch entries that could not form an argument, are warned about by name. */
export async function requestStructuredCalls(
  deps: RpgRoundsDeps,
  args: {
    readonly conn: Resolved<"chat">;
    readonly chatId: ChatId;
    readonly signal: AbortSignal;
    readonly userPrompt: string;
    readonly round: StructuredRound;
    readonly events: { readonly failed: string; readonly unparseable: string };
  },
): Promise<StructuredCalls> {
  const { conn, chatId, signal, round } = args;
  const line = { chatId, model: conn.model, api: conn.api, vehicle: STRUCTURED_ROUND_VEHICLE, shape: round.shape };
  let text: string;
  try {
    text = await runStructuredChat(deps.executor, { send: round.send, chatId, systemPrompt: round.systemPrompt, userPrompt: args.userPrompt, signal });
  } catch (err) {
    if (err instanceof GenerationObservationPersistenceError) {
      throw err;
    }
    if (isCancelled(signal)) {
      logCancelled({ logger: deps.logger, chatId, model: conn.model, api: conn.api, vehicle: STRUCTURED_ROUND_VEHICLE, preflight: false });
      return { kind: "cancelled" };
    }
    deps.logger.warn({ event: args.events.failed, ...line, err }, "rpg structured state round failed");
    return { kind: "failed", err, replied: false };
  }
  let changes: RpgStructuredChanges | null;
  // A decoder fault on model output is this round's warned `failed`, never an exception out of the flush.
  try {
    changes = STRUCTURED_DECODERS[round.shape](safeJson(text), round.tools);
  } catch (err) {
    deps.logger.warn({ event: args.events.unparseable, ...line, err }, "rpg structured state round: the reply could not be decoded — nothing applied");
    return { kind: "failed", err, replied: true };
  }
  // A reply that addresses none of the round's tools (every entry unreadable, or only tools the round does not offer)
  // has no usable call: it is the round failing, never a quiet beat, as an empty downgraded tool round is retried.
  // A reply whose values were all refused still addressed real tools: those are recorded drops.
  const offered = new Set(round.tools.map((tool) => tool.name));
  if (changes === null || ![...changes.calls, ...changes.unassembled].some((call) => offered.has(call.name))) {
    deps.logger.warn({ event: args.events.unparseable, ...line }, "rpg structured state round: the reply was not a list of changes — nothing applied");
    return { kind: "failed", err: new Error(STRUCTURED_REPLY_UNREADABLE), replied: true };
  }
  if (changes.unreadable > 0 || changes.dropped.length > 0) {
    deps.logger.warn(
      { event: args.events.unparseable, ...line, unreadableEntries: changes.unreadable, droppedFields: changes.dropped },
      "rpg structured state round: entries that were not a change, or could not be placed in a call, were DROPPED (every other change still applies)",
    );
  }
  return { kind: "calls", calls: changes.calls, unassembled: changes.unassembled };
}

/** The cheap round as ONE structured call (the primary vehicle, or the retry after an empty downgraded tool round),
 *  then the shared tail. `priorCalls` are the retried round's own calls, kept on the record beside the new ones. */
export async function runStructuredStateRound(
  deps: RpgRoundsDeps,
  args: {
    readonly input: Parameters<RpgRunToolRound>[0];
    readonly refs: ExtractionRefs;
    readonly round: StructuredRound;
    readonly userPrompt: string;
    readonly priorCalls: readonly RpgToolCall[];
  },
): Promise<RpgStateDelta> {
  const { chatId, turnId, baseState, turnConnection, signal } = args.input;
  const conn = turnConnection.connection;
  const result = await requestStructuredCalls(deps, {
    conn,
    chatId,
    signal,
    userPrompt: args.userPrompt,
    round: args.round,
    events: { failed: "rpg.toolround.failed", unparseable: "rpg.toolround.unparseable" },
  });
  if (result.kind === "cancelled") {
    return { statePatch: {}, journal: [] };
  }
  if (result.kind === "failed") {
    return { statePatch: {}, journal: [], failure: roundFailure(result.err) };
  }
  deps.trace?.({ phase: "tool", chatId, turnId, vehicle: STRUCTURED_ROUND_VEHICLE, calls: [...recordToolCalls(result.calls), ...result.unassembled] });
  const answered = [...args.priorCalls, ...result.calls];
  const audit = needsInventoryAudit(baseState, turnConnection.transcript, answered)
    ? await structuredInventoryAudit(deps, { input: args.input, refs: args.refs, round: args.round, userPrompt: args.userPrompt })
    : { calls: [], unassembled: [], failure: null };
  const delta = await foldRoundCalls(deps, {
    chatId,
    conn,
    baseState,
    refs: args.refs,
    calls: [...answered, ...audit.calls],
    trackerDefs: args.input.trackerDefs,
    unassembled: [...result.unassembled, ...audit.unassembled],
    vehicle: STRUCTURED_ROUND_VEHICLE,
  });
  return audit.failure === null ? delta : { ...delta, failure: auditFailure(audit.failure) };
}

/** The selective inventory pass ({@link needsInventoryAudit}) in the round's own structured shape: the same narrowed
 *  tools and plane prompt the tool round's audit uses. As on the tool round, a provider throw costs only the audit, and
 *  an answer that is no list of changes, which a cut reply is, comes back as the audit's `failure`. */
async function structuredInventoryAudit(
  deps: RpgRoundsDeps,
  args: { readonly input: Parameters<RpgRunToolRound>[0]; readonly refs: ExtractionRefs; readonly round: StructuredRound; readonly userPrompt: string },
): Promise<{ readonly calls: readonly RpgToolCall[]; readonly unassembled: readonly RpgRecordedToolCall[]; readonly failure: unknown }> {
  const { chatId, turnId, turnConnection, signal } = args.input;
  const prose = turnConnection.prose;
  const tools = args.round.tools.filter((tool) => tool.name === UPDATE_INVENTORY_TOOL_NAME || tool.name === RPG_NO_CHANGES_TOOL);
  // The audit sends the round's own params on the round's connection, under its narrowed schema.
  const send = structuredRoundSend(args.round.send.ask.connection, {
    params: args.round.send.ask.params,
    format: { name: STATE_CHANGES_SCHEMA_NAME, schema: shapeSchema(args.round.shape, args.refs, tools) },
    withheld: STATE_ROUND_WITHHELD,
  });
  const round = structuredRound(args.round.shape, send, tools, {
    lead: resolveProseText("rpg.extract.plane.inventory", prose),
    prose,
  });
  const result = await requestStructuredCalls(deps, {
    conn: turnConnection.connection,
    chatId,
    signal,
    userPrompt: args.userPrompt,
    round,
    events: { failed: "rpg.inventory-audit.failed", unparseable: "rpg.inventory-audit.unparseable" },
  });
  if (result.kind !== "calls") {
    return { calls: [], unassembled: [], failure: result.kind === "failed" && result.replied ? result.err : null };
  }
  deps.trace?.({ phase: "tool", chatId, turnId, vehicle: "structured inventory audit", calls: [...recordToolCalls(result.calls), ...result.unassembled] });
  return { calls: result.calls, unassembled: result.unassembled, failure: null };
}
