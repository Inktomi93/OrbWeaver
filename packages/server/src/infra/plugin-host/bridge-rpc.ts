import { GUIDED_STEER_INPUT_MAX, variableDeltaSchema, variablePreconditionsSchema } from "@orb/contracts/chat";
import { databankTextDocumentSchema } from "@orb/contracts/databank";
import { generateImageActionArgsSchema } from "@orb/contracts/imagery";
import { PLUGIN_NOTIFICATION_RECIPIENTS } from "@orb/contracts/notifications";
import type {
  HostFunctionRef,
  InvocationChat,
  PluginBridge,
  PluginCapability,
  PluginInvocationLiveness,
  PluginQuietOptions,
  PluginSuggestedAct,
  PluginSuggestedActKind,
  PluginWorldEntryUpsert,
} from "@orb/contracts/plugin";
import { HOST_FUNCTION_CAPABILITY, PLUGIN_TOAST_LEVELS, pluginWorldEntryUpsertSchema } from "@orb/contracts/plugin";
import { isPlainObject } from "@orb/kit/guards";
import type { ChatId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { PLUGIN_SEARCH_RESULTS_MAX, pluginQuietOptionsSchema } from "#primitives/plugin-host";
import { PLUGIN_QUIET_PROMPT_MAX_CHARS } from "./budgets.ts";
import type { PluginNetEgress, PluginNetResponse } from "./contract/net-egress.ts";
import type { PluginHostSeamDeps } from "./contract/port.ts";
import type { PluginBridgeOperation, PluginSyncOperation } from "./contract/process-protocol.ts";

type AsyncCall = (operation: PluginBridgeOperation, args: readonly unknown[], liveness?: PluginInvocationLiveness) => Promise<unknown>;

/** The app-side objects a broker bridge call may reach: the domain's bridge and the binding's own egress. */
export interface BridgeTarget {
  readonly bridge: PluginBridge;
  readonly netEgress: PluginNetEgress;
}

const ARG_FIRST = 0;
const ARG_SECOND = 1;
const ARG_THIRD = 2;
const THREE_ARGUMENTS = 3;
const EMIT_AUTOMATION_DEPTH = 3;
const EMIT_ARGUMENTS = 4;

export interface BridgeAuthority {
  readonly grants: ReadonlySet<PluginCapability>;
  readonly chat: InvocationChat | null;
  /** Rehydration may rediscover registrations, but may not repeat an effect from the original activation. A display
   *  call holds its grants for reads only; a trial call (a reads-only binding) also publishes the plugin's own
   *  surface state. */
  readonly phase: "activation" | "rehydration" | "invocation" | "display" | "trial" | "snippet" | "lifecycle";
  /** How many pubsub deliveries deep the command runs: 0 unless a delivery started it. */
  readonly cascadeDepth: number;
  /** The rule-cascade depth the command runs at, chat or not; every child write it causes carries this + 1. */
  readonly automationDepth: number;
}

const BRIDGE_HOST_FUNCTION = {
  "chat.listMessages": "chat.listMessages",
  "chat.getVariables": "chat.getVariables",
  "chat.listCharacters": "chat.listCharacters",
  "chat.applyVariableOps": "chat.applyVariableOps",
  "chat.requestTurn": "chat.requestTurn",
  "worldInfo.listBooks": "worldInfo.listBooks",
  "worldInfo.listEntries": "worldInfo.listEntries",
  "worldInfo.upsertEntry": "worldInfo.upsertEntry",
  "imagery.generatePicture": "imagery.generatePicture",
  "variables.get": "variables.get",
  "variables.set": "variables.set",
  "variables.delete": "variables.delete",
  "assets.read": "assets.read",
  "net.fetch": "net.fetch",
  "net.fetchAsset": "net.fetchAsset",
  "search.documents": "search.documents",
  "storage.get": "storage.get",
  "storage.set": "storage.set",
  "storage.delete": "storage.delete",
  "storage.list": "storage.list",
  "storage.compareAndSet": "storage.compareAndSet",
  "notifications.post": "notifications.post",
  "llm.quiet": "llm.quiet",
  surfaceQuickReply: "chat.surfaceQuickReply",
  "ui.setState": "ui.setState",
  "ui.toast": "ui.toast",
  "ui.openDialog": "ui.openDialog",
  "databank.ingest": "databank.ingest",
  "character.ingest": "character.ingest",
  "character.ingestAsset": "character.ingestAsset",
  "character.setCardData": "character.setCardData",
  "character.getCardData": "character.getCardData",
  "character.findCardData": "character.findCardData",
  "pubsub.emit": "pubsub.emit",
} as const satisfies Record<Exclude<PluginBridgeOperation, "suggest">, HostFunctionRef>;

const SUGGESTED_ACT_HOST_FUNCTION = {
  requestTurn: "chat.requestTurn",
  worldInfoUpsert: "worldInfo.upsertEntry",
  generatePicture: "imagery.generatePicture",
} as const satisfies Record<PluginSuggestedActKind, HostFunctionRef>;

// The guest's turn hints. The direct `chat.requestTurn` and its posture-2 ask both parse with it. The steer
// takes the cap the app's own steer input has, so an ask cannot carry more text than a member could type.
const turnHintsSchema = z
  .object({
    speakerCharacterId: typeIdSchema(ID_PREFIX.character).exactOptional(),
    guided: z.string().max(GUIDED_STEER_INPUT_MAX).exactOptional(),
  })
  .strip() satisfies z.ZodType<Parameters<PluginBridge["chat"]["requestTurn"]>[2]>;

// An ask reaches a host's card and later a confirmed write, so each arm holds to the schema its direct op parses with.
const suggestedActSchema = z.discriminatedUnion("kind", [
  turnHintsSchema.extend({ kind: z.literal("requestTurn"), automationDepth: z.int().nonnegative() }),
  z.object({ kind: z.literal("worldInfoUpsert"), automationDepth: z.int().nonnegative(), entry: pluginWorldEntryUpsertSchema }).strip(),
  z.object({ kind: z.literal("generatePicture"), automationDepth: z.int().nonnegative(), args: generateImageActionArgsSchema }).strip(),
]) satisfies z.ZodType<PluginSuggestedAct>;

const quickReplyChoicesSchema = z.array(z.object({ label: z.string(), sendText: z.string() }).strip()) satisfies z.ZodType<
  Parameters<PluginBridge["surfaceQuickReply"]>[1]
>;

const CHAT_SCOPED = new Set<PluginBridgeOperation>([
  "chat.listMessages",
  "chat.getVariables",
  "chat.listCharacters",
  "chat.applyVariableOps",
  "chat.requestTurn",
  "worldInfo.listBooks",
  "worldInfo.listEntries",
  "worldInfo.upsertEntry",
  "imagery.generatePicture",
  "notifications.post",
  "surfaceQuickReply",
  "suggest",
]);

const DIRECT_CHAT_WRITES = new Set<PluginBridgeOperation>([
  "chat.applyVariableOps",
  "chat.requestTurn",
  "worldInfo.upsertEntry",
  "imagery.generatePicture",
  "surfaceQuickReply",
]);

/** Whose resources a host call reaches. An `installer` call touches the installer's rooms, data, connections,
 *  credentials or egress, so it runs only while the installer stands (`PluginBridge.admitInstaller`). A `sandbox`
 *  call touches only the plugin's own storage, UI state or private bus, which reaches no account resource on its
 *  own: a pubsub subscriber's own host calls meet this table too. */
type BridgeReach = "installer" | "sandbox";

/** What a host call does, read off its handler: `read` changes nothing; `write` mutates stored state or raises an
 *  effect another party sees; `spend` calls a model or the network, or consumes a budget or a rate floor. A display
 *  transform runs on every render, so its calls may only read. A trial run adds the ONE write that publishes the
 *  plugin's own surface state, which the trial clears on dispose. */
const BRIDGE_EFFECTS = ["read", "write", "spend"] as const;
type BridgeEffect = (typeof BRIDGE_EFFECTS)[number];

interface BridgeOperationFacts {
  readonly reach: BridgeReach;
  readonly effect: BridgeEffect;
}

const BRIDGE_OPERATION_REACH = {
  "chat.listMessages": { reach: "installer", effect: "read" },
  "chat.getVariables": { reach: "installer", effect: "read" },
  "chat.listCharacters": { reach: "installer", effect: "read" },
  "chat.applyVariableOps": { reach: "installer", effect: "write" },
  "chat.requestTurn": { reach: "installer", effect: "spend" },
  "worldInfo.listBooks": { reach: "installer", effect: "read" },
  "worldInfo.listEntries": { reach: "installer", effect: "read" },
  "worldInfo.upsertEntry": { reach: "installer", effect: "write" },
  "imagery.generatePicture": { reach: "installer", effect: "spend" },
  "variables.get": { reach: "installer", effect: "read" },
  "variables.set": { reach: "installer", effect: "write" },
  "variables.delete": { reach: "installer", effect: "write" },
  "assets.read": { reach: "installer", effect: "read" },
  "net.fetch": { reach: "installer", effect: "spend" },
  "net.fetchAsset": { reach: "installer", effect: "spend" },
  "search.documents": { reach: "installer", effect: "spend" },
  "storage.get": { reach: "sandbox", effect: "read" },
  "storage.set": { reach: "sandbox", effect: "write" },
  "storage.delete": { reach: "sandbox", effect: "write" },
  "storage.list": { reach: "sandbox", effect: "read" },
  "storage.compareAndSet": { reach: "sandbox", effect: "write" },
  "notifications.post": { reach: "installer", effect: "spend" },
  "llm.quiet": { reach: "installer", effect: "spend" },
  suggest: { reach: "installer", effect: "write" },
  surfaceQuickReply: { reach: "installer", effect: "write" },
  "ui.setState": { reach: "sandbox", effect: "write" },
  "ui.toast": { reach: "sandbox", effect: "write" },
  "ui.openDialog": { reach: "sandbox", effect: "write" },
  "databank.ingest": { reach: "installer", effect: "write" },
  "character.ingest": { reach: "installer", effect: "write" },
  "character.ingestAsset": { reach: "installer", effect: "write" },
  "character.setCardData": { reach: "installer", effect: "write" },
  "character.getCardData": { reach: "installer", effect: "read" },
  "character.findCardData": { reach: "installer", effect: "read" },
  "pubsub.emit": { reach: "sandbox", effect: "write" },
} as const satisfies Record<PluginBridgeOperation, BridgeOperationFacts>;

type BridgeReadOperation = {
  [O in PluginBridgeOperation]: (typeof BRIDGE_OPERATION_REACH)[O]["effect"] extends "read" ? O : never;
}[PluginBridgeOperation];

/** The operations whose effect is a WRITE, derived from the table exactly as the read set is: a `spend`, `stored`
 *  or `installer` member handed to the trial set is not a `BridgeWriteOperation` and fails `tsc`. */
type BridgeWriteOperation = {
  [O in PluginBridgeOperation]: (typeof BRIDGE_OPERATION_REACH)[O]["effect"] extends "write" ? O : never;
}[PluginBridgeOperation];

// The reads a rebuilding runtime may repeat. Each member must be a `read` row of the table above, which tsc holds.
const REHYDRATION_READ_OPERATIONS: ReadonlySet<PluginBridgeOperation> = new Set<BridgeReadOperation>([
  "variables.get",
  "assets.read",
  "storage.get",
  "storage.list",
  "character.getCardData",
  "character.findCardData",
]);

// The ONE write a trial may make. `ui.setState` publishes the plugin's own in-memory surface state, keyed to the
// trial's minted id and cleared with it, so a page can carry its opening state without touching a stored row, another
// party's data, the network or a budget. Every other write and spend a trial meets is refused by its phase.
const TRIAL_WRITE_OPERATIONS: ReadonlySet<PluginBridgeOperation> = new Set<BridgeWriteOperation>(["ui.setState"]);

function egressInApp(): never {
  throw new Error("plugin broker: egress runs in the app process; the broker has no network");
}

function standingInApp(): never {
  throw new Error("plugin broker: the installer's standing is checked in the app process");
}

// Every op forwards its `liveness` as the RPC's cancellation seam (`AsyncCall`'s optional 3rd arg): a guest
// invocation that aborts (retiring a failed activation, an ended invocation) settles the Worker-local pending
// call and tells the parent to drop it, instead of `callAsync`'s promise waiting on a broker round trip that
// may never answer. The egress belts and the fetched-asset store are app-side halves of `net.*`, which crosses
// whole through {@link createRemoteNetEgress}; the broker can neither claim a belt nor store bytes it fetched.
export function createRemoteBridge(call: AsyncCall): PluginBridge {
  return {
    chat: {
      listMessages: (chatId, limit, liveness) => call("chat.listMessages", [chatId, limit], liveness) as ReturnType<PluginBridge["chat"]["listMessages"]>,
      getVariables: (chatId, liveness) => call("chat.getVariables", [chatId], liveness) as ReturnType<PluginBridge["chat"]["getVariables"]>,
      listCharacters: (chatId, liveness) => call("chat.listCharacters", [chatId], liveness) as ReturnType<PluginBridge["chat"]["listCharacters"]>,
      applyVariableOps: (chatId, ops, expect, liveness) =>
        call("chat.applyVariableOps", [chatId, ops, expect], liveness) as ReturnType<PluginBridge["chat"]["applyVariableOps"]>,
      requestTurn: (chatId, depth, params, liveness) =>
        call("chat.requestTurn", [chatId, depth, params], liveness) as ReturnType<PluginBridge["chat"]["requestTurn"]>,
    },
    worldInfo: {
      listBooks: (chatId, liveness) => call("worldInfo.listBooks", [chatId], liveness) as ReturnType<PluginBridge["worldInfo"]["listBooks"]>,
      listEntries: (chatId, bookId, liveness) =>
        call("worldInfo.listEntries", [chatId, bookId], liveness) as ReturnType<PluginBridge["worldInfo"]["listEntries"]>,
      upsertEntry: (chatId, depth, entry, liveness) =>
        call("worldInfo.upsertEntry", [chatId, depth, entry], liveness) as ReturnType<PluginBridge["worldInfo"]["upsertEntry"]>,
    },
    imagery: {
      generatePicture: (chatId, depth, args, liveness) =>
        call("imagery.generatePicture", [chatId, depth, args], liveness) as ReturnType<PluginBridge["imagery"]["generatePicture"]>,
    },
    variables: {
      get: (key, liveness) => call("variables.get", [key], liveness) as ReturnType<PluginBridge["variables"]["get"]>,
      set: (key, value, liveness) => call("variables.set", [key, value], liveness) as ReturnType<PluginBridge["variables"]["set"]>,
      delete: (key, liveness) => call("variables.delete", [key], liveness) as ReturnType<PluginBridge["variables"]["delete"]>,
    },
    assets: {
      read: (assetId, liveness) => call("assets.read", [assetId], liveness) as ReturnType<PluginBridge["assets"]["read"]>,
      storeFetched: egressInApp,
    },
    search: {
      documents: (query, limit, liveness) => call("search.documents", [query, limit], liveness) as ReturnType<PluginBridge["search"]["documents"]>,
    },
    storage: {
      get: (key, liveness) => call("storage.get", [key], liveness) as ReturnType<PluginBridge["storage"]["get"]>,
      set: (key, value, liveness) => call("storage.set", [key, value], liveness) as ReturnType<PluginBridge["storage"]["set"]>,
      delete: (key, liveness) => call("storage.delete", [key], liveness) as ReturnType<PluginBridge["storage"]["delete"]>,
      list: (prefix, liveness) => call("storage.list", [prefix], liveness) as ReturnType<PluginBridge["storage"]["list"]>,
      compareAndSet: (key, expected, next, liveness) =>
        call("storage.compareAndSet", [key, expected, next], liveness) as ReturnType<PluginBridge["storage"]["compareAndSet"]>,
    },
    notifications: {
      post: (chatId, recipient, message, liveness) => call("notifications.post", [chatId, recipient, message], liveness) as Promise<void>,
    },
    llm: { quiet: (prompt, opts, liveness) => call("llm.quiet", [prompt, opts], liveness) as ReturnType<PluginBridge["llm"]["quiet"]> },
    suggest: (chatId, act, liveness) => call("suggest", [chatId, act], liveness) as Promise<void>,
    admitEgress: egressInApp,
    admitAssetEgress: egressInApp,
    admitInstaller: standingInApp,
    surfaceQuickReply: (chatId, choices, liveness) => call("surfaceQuickReply", [chatId, choices], liveness) as Promise<void>,
    ui: {
      setState: (surfaceId, state, chatId, liveness) => call("ui.setState", [surfaceId, state, chatId], liveness) as Promise<void>,
      toast: (level, message, liveness) => call("ui.toast", [level, message], liveness) as Promise<void>,
      openDialog: (surfaceId, liveness) => call("ui.openDialog", [surfaceId], liveness) as Promise<void>,
    },
    databank: { ingest: (doc, liveness) => call("databank.ingest", [doc], liveness) as ReturnType<PluginBridge["databank"]["ingest"]> },
    character: {
      ingest: (card, depth, liveness) => call("character.ingest", [card, depth], liveness) as ReturnType<PluginBridge["character"]["ingest"]>,
      ingestAsset: (assetId, depth, liveness) =>
        call("character.ingestAsset", [assetId, depth], liveness) as ReturnType<PluginBridge["character"]["ingestAsset"]>,
      setCardData: (characterId, data, liveness) => call("character.setCardData", [characterId, data], liveness) as Promise<void>,
      getCardData: (characterId, liveness) => call("character.getCardData", [characterId], liveness) as ReturnType<PluginBridge["character"]["getCardData"]>,
      findCardData: (values, liveness) => call("character.findCardData", [values], liveness) as ReturnType<PluginBridge["character"]["findCardData"]>,
    },
    pubsub: {
      emit: (name, data, depths, liveness) => call("pubsub.emit", [name, data, depths.cascadeDepth, depths.automationDepth], liveness) as Promise<void>,
    },
  };
}

/** The broker Worker's `net.*`: only the guest's URL and init cross; the app chooses the allowlist. */
export function createRemoteNetEgress(call: AsyncCall): PluginNetEgress {
  return {
    fetch: (url, init, liveness) => call("net.fetch", [url, init], liveness) as Promise<PluginNetResponse>,
    fetchAsset: (url, depth, liveness) => call("net.fetchAsset", [url, depth], liveness) as ReturnType<PluginNetEgress["fetchAsset"]>,
  };
}

/** The bridge's refusal of arguments the membrane would never build. A guest reads it under the name `TypeError`. */
export class MalformedBridgeArgumentsError extends TypeError {}

/** A depth the membrane stamps that does not match the command's authority. No guest can choose a depth, so only a
 *  forged frame carries one, and the app writes a server line for it; the guest still reads it as `TypeError`. */
export class StaleBridgeDepthError extends MalformedBridgeArgumentsError {}

function invalid(operation: string): never {
  throw new MalformedBridgeArgumentsError(`plugin broker: malformed arguments for ${operation}`);
}

function exact(args: readonly unknown[], count: number, operation: string): void {
  if (args.length !== count) {
    invalid(operation);
  }
}

function stringAt(args: readonly unknown[], index: number, operation: string): string {
  const value = args[index];
  return typeof value === "string" ? value : invalid(operation);
}

function chatAt(args: readonly unknown[], index: number, operation: string): ChatId {
  const parsed = typeIdSchema(ID_PREFIX.chat).safeParse(args[index]);
  return parsed.success ? parsed.data : invalid(operation);
}

function numberAt(args: readonly unknown[], index: number, operation: string): number {
  const value = args[index];
  return typeof value === "number" && Number.isFinite(value) ? value : invalid(operation);
}

function recordAt(args: readonly unknown[], index: number, operation: string): Record<string, unknown> {
  const value = args[index];
  return isPlainObject(value) ? value : invalid(operation);
}

function arrayAt(args: readonly unknown[], index: number, operation: string): readonly unknown[] {
  const value = args[index];
  return Array.isArray(value) ? value : invalid(operation);
}

function optionalStringAt(args: readonly unknown[], index: number, operation: string): string | undefined {
  const value = args[index];
  return value === undefined || typeof value === "string" ? value : invalid(operation);
}

function nullableStringAt(args: readonly unknown[], index: number, operation: string): string | null {
  const value = args[index];
  return value === null || typeof value === "string" ? value : invalid(operation);
}

function worldEntryAt(args: readonly unknown[], index: number, operation: string): PluginWorldEntryUpsert {
  const parsed = pluginWorldEntryUpsertSchema.safeParse(args[index]);
  return parsed.success ? parsed.data : invalid(operation);
}

// The membrane refuses a longer prompt and clamps a guest limit into the page, so a broker sending either is not the
// membrane; the app holds the same spend and read bounds itself.
function quietPromptAt(args: readonly unknown[], index: number, operation: string): string {
  const prompt = stringAt(args, index, operation);
  return prompt.length > PLUGIN_QUIET_PROMPT_MAX_CHARS ? invalid(operation) : prompt;
}

function searchLimitAt(args: readonly unknown[], index: number, operation: string): number {
  const limit = numberAt(args, index, operation);
  return Number.isInteger(limit) && limit >= 1 && limit <= PLUGIN_SEARCH_RESULTS_MAX ? limit : invalid(operation);
}

function quietOptionsAt(args: readonly unknown[], index: number, operation: string): PluginQuietOptions {
  const parsed = pluginQuietOptionsSchema.safeParse(args[index]);
  return parsed.success ? parsed.data : invalid(operation);
}

function parsedAt<T>(schema: z.ZodType<T>, args: readonly unknown[], index: number, operation: string): T {
  const parsed = schema.safeParse(args[index]);
  return parsed.success ? parsed.data : invalid(operation);
}

function suggestionCapability(args: readonly unknown[]): PluginCapability {
  exact(args, 2, "suggest");
  return HOST_FUNCTION_CAPABILITY[SUGGESTED_ACT_HOST_FUNCTION[parsedAt(suggestedActSchema, args, ARG_SECOND, "suggest").kind]];
}

function bridgeCapability(operation: PluginBridgeOperation, args: readonly unknown[]): PluginCapability {
  if (operation === "suggest") {
    return suggestionCapability(args);
  }
  return HOST_FUNCTION_CAPABILITY[BRIDGE_HOST_FUNCTION[operation]];
}

function requireChatAuthority(authority: BridgeAuthority, operation: PluginBridgeOperation, args: readonly unknown[]): InvocationChat {
  const chat = authority.chat;
  if (chat === null || chatAt(args, ARG_FIRST, operation) !== chat.chatId) {
    throw new Error(`plugin broker: ${operation} is outside the admitted invocation chat`);
  }
  return chat;
}

/** The wall each authority phase adds above the grant. The grant is checked first by the caller, so a call the
 *  manifest does not cover names the capability while a granted call the phase refuses names the phase. */
function authorizePhase(authority: BridgeAuthority, operation: PluginBridgeOperation): void {
  if (authority.phase === "lifecycle") {
    throw new Error(`plugin broker: ${operation} is unavailable during lifecycle teardown`);
  }
  if (authority.phase === "rehydration" && !REHYDRATION_READ_OPERATIONS.has(operation)) {
    throw new Error(`plugin broker: ${operation} is unavailable while rebuilding a sleeping runtime`);
  }
  if (authority.phase === "display" && BRIDGE_OPERATION_REACH[operation].effect !== "read") {
    throw new Error(`plugin broker: ${operation} is unavailable in the display phase, which may only read`);
  }
  if (authority.phase === "trial" && BRIDGE_OPERATION_REACH[operation].effect !== "read" && !TRIAL_WRITE_OPERATIONS.has(operation)) {
    throw new Error(`plugin broker: ${operation} is unavailable in a trial run, which may only read or publish its own surface state`);
  }
}

// A child write's depth is the admitted command's plus one; a child process that sends any other value is forging its
// place in the cascade. Every op here carries it second; the chat-scoped ops already passed the chat check above, and the
// chat-less ones answer to the same command depth, which a chat-less invocation holds too.
const CHILD_DEPTH_ARITY = {
  "chat.requestTurn": THREE_ARGUMENTS,
  "worldInfo.upsertEntry": THREE_ARGUMENTS,
  "imagery.generatePicture": THREE_ARGUMENTS,
  "character.ingest": 2,
  "character.ingestAsset": 2,
  "net.fetchAsset": 2,
} as const satisfies Partial<Record<PluginBridgeOperation, number>>;
type ChildDepthOperation = keyof typeof CHILD_DEPTH_ARITY;

function carriesChildDepth(operation: PluginBridgeOperation): operation is ChildDepthOperation {
  return Object.hasOwn(CHILD_DEPTH_ARITY, operation);
}

function authorizeChildDepth(authority: BridgeAuthority, operation: ChildDepthOperation, args: readonly unknown[]): void {
  exact(args, CHILD_DEPTH_ARITY[operation], operation);
  if (numberAt(args, ARG_SECOND, operation) !== authority.automationDepth + 1) {
    throw new StaleBridgeDepthError(`plugin broker: ${operation} carried a stale automation depth`);
  }
}

// An emit carries the command's own rule-cascade depth, unchanged: the deliveries run where the emitter ran.
function authorizeEmit(authority: BridgeAuthority, operation: PluginBridgeOperation, args: readonly unknown[]): void {
  exact(args, EMIT_ARGUMENTS, operation);
  if (numberAt(args, ARG_THIRD, operation) !== authority.cascadeDepth + 1) {
    throw new StaleBridgeDepthError("plugin broker: pubsub.emit carried a stale delivery depth");
  }
  if (numberAt(args, EMIT_AUTOMATION_DEPTH, operation) !== authority.automationDepth) {
    throw new StaleBridgeDepthError("plugin broker: pubsub.emit carried a stale automation depth");
  }
}

function authorizeSuggestion(authority: BridgeAuthority, chat: InvocationChat | null, args: readonly unknown[]): void {
  if (chat === null) {
    throw new Error("plugin broker: suggest is missing invocation chat authority");
  }
  if (chat.canWrite) {
    throw new Error("plugin broker: a suggestion cannot replace standing host authority");
  }
  // Every act kind carries its frozen child depth; the schema refuses an act without one.
  if (parsedAt(suggestedActSchema, args, ARG_SECOND, "suggest").automationDepth !== authority.automationDepth + 1) {
    throw new StaleBridgeDepthError("plugin broker: suggestion carried a stale automation depth");
  }
}

function authorizeUiState(authority: BridgeAuthority, args: readonly unknown[]): void {
  exact(args, THREE_ARGUMENTS, "ui.setState");
  const requestedChat = args[ARG_THIRD];
  if (requestedChat !== null && (typeof requestedChat !== "string" || authority.chat === null || requestedChat !== authority.chat.chatId)) {
    throw new Error("plugin broker: ui.setState is outside the admitted invocation chat");
  }
}

/** Re-check the membrane's grant and room authority in the app process before invoking a domain closure. */
export function authorizeBridgeCall(authority: BridgeAuthority, operation: PluginBridgeOperation, args: readonly unknown[]): void {
  // The grant is checked before the phase: a call the manifest does not cover must name the capability, while a
  // granted call the phase refuses must name the phase.
  const capability = bridgeCapability(operation, args);
  if (!authority.grants.has(capability)) {
    throw new Error(`plugin broker: ${operation} lacks capability ${capability}`);
  }
  authorizePhase(authority, operation);
  const chat = CHAT_SCOPED.has(operation) ? requireChatAuthority(authority, operation, args) : null;
  if (chat !== null && DIRECT_CHAT_WRITES.has(operation) && !chat.canWrite) {
    throw new Error(`plugin broker: ${operation} requires host authority on the admitted chat`);
  }
  if (carriesChildDepth(operation)) {
    authorizeChildDepth(authority, operation, args);
  }
  if (operation === "suggest") {
    authorizeSuggestion(authority, chat, args);
  }
  if (operation === "pubsub.emit") {
    authorizeEmit(authority, operation, args);
  }
  if (operation === "ui.setState") {
    authorizeUiState(authority, args);
  }
}

/** The synchronous seams carry no capability: each is a determinism read or the invocation's own argument builder. */
export function authorizeSyncCall(authority: BridgeAuthority, operation: PluginSyncOperation): void {
  if (authority.phase === "lifecycle") {
    throw new Error(`plugin broker: ${operation} is unavailable during lifecycle teardown`);
  }
  if (authority.phase === "rehydration" && operation !== "seam.nowEpochMs") {
    throw new Error(`plugin broker: ${operation} is unavailable while rebuilding a sleeping runtime`);
  }
}

/** The only parent-side dispatch from untrusted broker data into the authority-bearing bridge and egress. */
export async function dispatchBridgeCall(
  target: BridgeTarget,
  operation: PluginBridgeOperation,
  args: readonly unknown[],
  liveness: PluginInvocationLiveness,
): Promise<unknown> {
  const { bridge, netEgress } = target;
  if (BRIDGE_OPERATION_REACH[operation].reach === "installer") {
    await bridge.admitInstaller();
  }
  switch (operation) {
    case "chat.listMessages":
      exact(args, 2, operation);
      return await bridge.chat.listMessages(chatAt(args, 0, operation), args[1] === undefined ? undefined : numberAt(args, 1, operation));
    case "chat.getVariables":
      exact(args, 1, operation);
      return await bridge.chat.getVariables(chatAt(args, 0, operation));
    case "chat.listCharacters":
      exact(args, 1, operation);
      return await bridge.chat.listCharacters(chatAt(args, 0, operation));
    case "chat.applyVariableOps":
      exact(args, THREE_ARGUMENTS, operation);
      // The read seam parses the stored log with this same schema and degrades a malformed blob to empty, so an
      // op it would refuse must never be written: one would erase the room's earlier batches at the next write.
      return await bridge.chat.applyVariableOps(
        chatAt(args, 0, operation),
        parsedAt(variableDeltaSchema, args, 1, operation),
        args[2] === undefined ? undefined : parsedAt(variablePreconditionsSchema, args, 2, operation),
      );
    case "chat.requestTurn":
      exact(args, THREE_ARGUMENTS, operation);
      await bridge.chat.requestTurn(chatAt(args, 0, operation), numberAt(args, 1, operation), parsedAt(turnHintsSchema, args, 2, operation));
      return undefined;
    case "worldInfo.listBooks":
      exact(args, 1, operation);
      return await bridge.worldInfo.listBooks(chatAt(args, 0, operation));
    case "worldInfo.listEntries":
      exact(args, 2, operation);
      return await bridge.worldInfo.listEntries(chatAt(args, 0, operation), stringAt(args, 1, operation));
    case "worldInfo.upsertEntry":
      exact(args, THREE_ARGUMENTS, operation);
      await bridge.worldInfo.upsertEntry(chatAt(args, ARG_FIRST, operation), numberAt(args, ARG_SECOND, operation), worldEntryAt(args, ARG_THIRD, operation));
      return undefined;
    case "imagery.generatePicture":
      exact(args, THREE_ARGUMENTS, operation);
      return await bridge.imagery.generatePicture(
        chatAt(args, ARG_FIRST, operation),
        numberAt(args, ARG_SECOND, operation),
        parsedAt(generateImageActionArgsSchema, args, ARG_THIRD, operation),
        liveness,
      );
    case "variables.get":
      exact(args, 1, operation);
      return await bridge.variables.get(stringAt(args, 0, operation));
    case "variables.set":
      exact(args, 2, operation);
      await bridge.variables.set(stringAt(args, 0, operation), stringAt(args, 1, operation));
      return undefined;
    case "variables.delete":
      exact(args, 1, operation);
      await bridge.variables.delete(stringAt(args, 0, operation));
      return undefined;
    case "assets.read":
      exact(args, 1, operation);
      return await bridge.assets.read(stringAt(args, 0, operation));
    case "net.fetch":
      exact(args, 2, operation);
      return await netEgress.fetch(stringAt(args, 0, operation), args[1], liveness);
    case "net.fetchAsset":
      exact(args, 2, operation);
      return await netEgress.fetchAsset(stringAt(args, ARG_FIRST, operation), numberAt(args, ARG_SECOND, operation), liveness);
    case "search.documents":
      exact(args, 2, operation);
      return await bridge.search.documents(stringAt(args, 0, operation), args[1] === undefined ? undefined : searchLimitAt(args, 1, operation), liveness);
    case "storage.get":
      exact(args, 1, operation);
      return await bridge.storage.get(stringAt(args, 0, operation));
    case "storage.set":
      exact(args, 2, operation);
      await bridge.storage.set(stringAt(args, 0, operation), stringAt(args, 1, operation));
      return undefined;
    case "storage.delete":
      exact(args, 1, operation);
      await bridge.storage.delete(stringAt(args, 0, operation));
      return undefined;
    case "storage.list":
      exact(args, 1, operation);
      return await bridge.storage.list(optionalStringAt(args, 0, operation));
    case "storage.compareAndSet":
      exact(args, THREE_ARGUMENTS, operation);
      return await bridge.storage.compareAndSet(stringAt(args, 0, operation), nullableStringAt(args, 1, operation), stringAt(args, 2, operation));
    case "notifications.post":
      exact(args, THREE_ARGUMENTS, operation);
      await bridge.notifications.post(
        chatAt(args, 0, operation),
        PLUGIN_NOTIFICATION_RECIPIENTS.find((candidate) => candidate === stringAt(args, 1, operation)) ?? invalid(operation),
        stringAt(args, 2, operation),
      );
      return undefined;
    case "llm.quiet":
      exact(args, 2, operation);
      return await bridge.llm.quiet(quietPromptAt(args, 0, operation), args[1] === undefined ? undefined : quietOptionsAt(args, 1, operation), liveness);
    case "suggest":
      exact(args, 2, operation);
      await bridge.suggest(chatAt(args, 0, operation), parsedAt(suggestedActSchema, args, 1, operation));
      return undefined;
    case "surfaceQuickReply":
      exact(args, 2, operation);
      await bridge.surfaceQuickReply(chatAt(args, 0, operation), parsedAt(quickReplyChoicesSchema, args, 1, operation));
      return undefined;
    case "ui.setState":
      exact(args, THREE_ARGUMENTS, operation);
      await bridge.ui.setState(stringAt(args, 0, operation), recordAt(args, 1, operation), args[2] === null ? null : chatAt(args, 2, operation));
      return undefined;
    case "ui.toast":
      exact(args, 2, operation);
      await bridge.ui.toast(
        PLUGIN_TOAST_LEVELS.find((candidate) => candidate === stringAt(args, 0, operation)) ?? invalid(operation),
        stringAt(args, 1, operation),
      );
      return undefined;
    case "ui.openDialog":
      exact(args, 1, operation);
      await bridge.ui.openDialog(stringAt(args, 0, operation));
      return undefined;
    case "databank.ingest":
      exact(args, 1, operation);
      return await bridge.databank.ingest(parsedAt(databankTextDocumentSchema, args, 0, operation), liveness);
    case "character.ingest":
      exact(args, 2, operation);
      return await bridge.character.ingest(recordAt(args, ARG_FIRST, operation), numberAt(args, ARG_SECOND, operation));
    case "character.ingestAsset":
      exact(args, 2, operation);
      return await bridge.character.ingestAsset(stringAt(args, ARG_FIRST, operation), numberAt(args, ARG_SECOND, operation));
    case "character.setCardData":
      exact(args, 2, operation);
      await bridge.character.setCardData(stringAt(args, 0, operation), recordAt(args, 1, operation));
      return undefined;
    case "character.getCardData":
      exact(args, 1, operation);
      return await bridge.character.getCardData(stringAt(args, 0, operation));
    case "character.findCardData":
      exact(args, 1, operation);
      return await bridge.character.findCardData(arrayAt(args, 0, operation).map((_, index, values) => stringAt(values, index, operation)));
    case "pubsub.emit":
      exact(args, EMIT_ARGUMENTS, operation);
      await bridge.pubsub.emit(stringAt(args, 0, operation), recordAt(args, 1, operation), {
        cascadeDepth: numberAt(args, 2, operation),
        automationDepth: numberAt(args, EMIT_AUTOMATION_DEPTH, operation),
      });
      return undefined;
  }
}

export interface SyncDispatchContext {
  readonly seams: PluginHostSeamDeps;
  readonly invokeArgs: ReadonlyMap<string, (chatHandle: string | null) => string>;
}

export function dispatchSyncCall(operation: PluginSyncOperation, args: readonly unknown[], context: SyncDispatchContext): unknown {
  const { seams, invokeArgs } = context;
  switch (operation) {
    case "seam.nowEpochMs":
      exact(args, 0, operation);
      return seams.nowEpochMs();
    case "seam.nextRandom":
      exact(args, 0, operation);
      return seams.nextRandom();
    case "seam.mintId":
      exact(args, 0, operation);
      return seams.mintId();
    case "invokeArgs": {
      exact(args, 2, operation);
      const builder = invokeArgs.get(stringAt(args, 0, operation));
      if (builder === undefined) {
        throw new Error("plugin broker: stale invocation-args capability");
      }
      const handle = args[1];
      if (handle !== null && typeof handle !== "string") {
        invalid(operation);
      }
      return builder(handle);
    }
  }
}
