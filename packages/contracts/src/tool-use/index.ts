// The tool registry's definition data and the ops its consumers reach. Handler signatures and the resolved set
// stay with their domains; the registry itself lives in the server's tool-use domain.

import type { ChatId, ChatTurnId, HostOwnedAssetId, UserId } from "@orb/kit/ids";
import type { z } from "zod";
import type { ChatAction, ChatMembership, GlobalAction, Principal } from "../identity/index.ts";

/** Where a tool came from. `plugin` tools are registered at activation through `RegisterPluginToolOp`,
 *  namespaced `plugin_<slug>_<name>`; their ceiling resolves the INSTALLER's present role in the invocation chat.
 *  `agent` tools are a server agent loop's own (the buddy's workspace and chat areas, D366): registered at compose,
 *  resolved only by that loop, and never offered on a chat turn. */
const TOOL_SOURCES = ["builtin", "plugin", "agent"] as const;
export type ToolSource = (typeof TOOL_SOURCES)[number];

/** The declarative can() ceiling the execute path checks before invoking the handler; the owning domain's
 *  verbs stay the authoritative gates underneath. `null` = member floor. */
export type ToolCapability = { readonly scope: "chat"; readonly action: ChatAction } | { readonly scope: "global"; readonly action: GlobalAction };

/** What a handler receives beside its parsed args, less the cancellation signal (an `AbortSignal` is a runtime
 *  type, so the executing domain adds it). A handler needing anything else (a service, a db) closes over it at
 *  registration — never through this context. */
export interface ToolExecutionData {
  readonly principal: Principal;
  /** `null` on non-chat consumers. */
  readonly chatId: ChatId | null;
  /** The turn's ephemeral identity (chat GATHER→loop), threaded so a turn-scoped registrant correlates a
   *  turn's tool writes to its commit/abort flush. `null` on a non-chat consumer. */
  readonly turnId: ChatTurnId | null;
  /** The caller's loaded membership, fed to can() for `scope:"chat"` ceilings. `null` when `chatId` is
   *  null — a chat-scoped tool executing then is an errors-as-data denial, never a crash. */
  readonly membership: ChatMembership | null;
  /** The cascade depth of what invoked the tool: the turn's own depth, or the event a rule fired on. A plugin
   *  tool's child acts stamp one deeper. */
  readonly automationDepth: number;
}

/** Collects the pictures a turn's reply links after its prose. Only a room picture's {@link HostOwnedAssetId} fits, so
 *  the reply never links an asset the turn's host does not own. */
export type ReplyPictureSink = (pictures: readonly HostOwnedAssetId[]) => void;

/** What a first-party handler receives. Every builtin runs inside a chat turn, which `resolveDrivableTools`
 *  enforces by refusing them to every off-turn driver. */
export interface ChatToolExecutionData extends ToolExecutionData {
  readonly chatId: ChatId;
  readonly turnId: ChatTurnId;
  /** The human who started the turn (D19). `principal` is the host the turn runs as; a handler that spends the host's
   *  authority on the starter's behalf asks the room what the starter may ask for. */
  readonly triggeredBy: UserId;
  /** The sink for this turn's reply pictures, `null` on a generation that writes no reply (the composer fill). A tool
   *  that makes a picture reads it before it spends. */
  readonly attachReplyPictures: ReplyPictureSink | null;
}

/** What a handler returns: `ok:false` is a legality result the model narrates, distinct from a genuine bug
 *  (a throw, caught by execute). `value` must be JSON-serializable. */
export type ToolHandlerResult = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string };

/** A compose-time tool's declared data: everything but its handler. Plugin tools arrive as {@link PluginToolSpecData}. */
export interface ToolDescriptor<A = unknown> {
  /** Registry key + the wire `function.name`. */
  readonly name: string;
  /** The model-facing contract: verb-first, states effects + when to call. Projected verbatim. */
  readonly description: string;
  /** The source of truth for the args (zod v4); projected to JSON Schema once at registration. */
  readonly argsSchema: z.ZodType<A>;
  /** The can() ceiling; `null` = member floor (see {@link ToolCapability}). */
  readonly capability: ToolCapability | null;
  readonly source: Extract<ToolSource, "builtin">;
}

/** A descriptor plus a handler that needs only the signal-free execution data. A registrant that never reads the
 *  turn's cancellation (rpg) types its tools with this; tool-use runs them through its own `ToolDefinition`. */
export interface ToolHandlerDefinition<A = unknown> extends ToolDescriptor<A> {
  readonly handler: (args: A, exec: ChatToolExecutionData) => Promise<ToolHandlerResult>;
}
