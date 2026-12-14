// domain/chat/substrate/turn-intent — the ingredients of a chat turn's route question that the turn and its previews read
// one way: the host's stops the turn joins onto its params, the injections it splices into its history, whose authored
// tail prefill asks for a continued row, and the tool lists it offers. Inference's `chatTurnAsk` takes each as a
// required ingredient, so a preview that leaves one out does not compile.

import type { AssembleContext, AssembledPrompt, ChatInjection, TurnKind } from "@orb/contracts/chat";
import type { ChatTool, ChatToolDefinition } from "@orb/inference";
import { NO_TOOLS } from "@orb/inference";
import type { UserId } from "@orb/kit/ids";
import type { ChatToolOps, ChatToolSet } from "../contract/engine-context.ts";
import type { ChatBehaviorInputs } from "../contract/foreign.ts";
import { DEFAULT_CHAT_BEHAVIOR } from "../contract/foreign.ts";

/** The host's custom stopping strings, the stops a turn joins onto its params. */
export function hostStopSequences(chatBehavior: Pick<ChatBehaviorInputs, "customStoppingStrings"> | undefined): readonly string[] {
  return (chatBehavior ?? DEFAULT_CHAT_BEHAVIOR).customStoppingStrings;
}

// Whether a turn of each kind offers the room's tools. A mapped table, so a new kind fails `tsc` until it is answered here.
const OFFERS_TOOLS_BY_KIND: { readonly [K in TurnKind]: boolean } = {
  send: true,
  swipe: true,
  continue: true,
  generate: true,
  impersonate: true,
  auto: true,
  force: true,
};

/** Whether a turn of `kind` offers the tools the room hands it (`attached`: some tool names, and the ops wired). */
export function kindOffersTools(kind: TurnKind, attached: boolean): boolean {
  return attached && OFFERS_TOOLS_BY_KIND[kind];
}

/** The tools a turn asks its route with and sends. */
export interface TurnToolLists {
  /** The registry set the turn executes; `null` when it offers none. */
  readonly set: ChatToolSet | null;
  readonly definitions: readonly ChatToolDefinition[];
  /** The terminal declarations: none when one re-spells a registry name, which withholds the whole channel. */
  readonly terminal: readonly ChatTool[];
  /** The terminal names that re-spell a registry name. */
  readonly collided: readonly string[];
}

/** The tool lists a turn of `kind` offers: the registry set resolved on the turn host's shelf, the same identity the
 *  teaching contributions enumerated the names from (a guest never pulls their own plugin's tools in), and the terminal
 *  declarations. The turn and its previews read this one value, so a preview asks with the lists the turn sends. */
export function turnToolLists(input: {
  readonly kind: TurnKind;
  readonly tools: ChatToolOps | null;
  readonly runAsUserId: UserId;
  readonly names: readonly string[];
  readonly terminal: readonly ChatTool[];
}): TurnToolLists {
  const set = input.tools !== null && kindOffersTools(input.kind, input.names.length > 0) ? input.tools.resolveTools(input.runAsUserId, input.names) : null;
  const registry: ReadonlySet<string> = new Set(set === null ? [] : input.names);
  const collided = input.terminal.filter((tool) => registry.has(tool.name)).map((tool) => tool.name);
  return { set, definitions: set?.toToolDefinitions() ?? NO_TOOLS, terminal: collided.length > 0 ? NO_TOOLS : input.terminal, collided };
}

/** The injections a turn splices into its history: the room's in-chat injections and the preset's sections placed after
 *  the history. */
export function turnInChatInjections(ctx: Pick<AssembleContext, "chatInjections">, assembled: Pick<AssembledPrompt, "afterHistory">): ChatInjection[] {
  return [...(ctx.chatInjections ?? []).filter((injection) => injection.position === "in_chat"), ...assembled.afterHistory];
}
