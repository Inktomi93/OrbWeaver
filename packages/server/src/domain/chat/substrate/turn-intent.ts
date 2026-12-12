// domain/chat/substrate/turn-intent — the ingredients of a chat turn's route question that the turn and its previews read
// one way: the host's stops the turn joins onto its params, the injections it splices into its history, whose authored
// tail prefill asks for a continued row, and whether its kind offers tools. Inference's `chatTurnAsk` takes each as a
// required ingredient, so a preview that leaves one out does not compile.

import type { AssembleContext, AssembledPrompt, ChatInjection, TurnKind } from "@orb/contracts/chat";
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

/** The injections a turn splices into its history: the room's in-chat injections and the preset's sections placed after
 *  the history. */
export function turnInChatInjections(ctx: Pick<AssembleContext, "chatInjections">, assembled: Pick<AssembledPrompt, "afterHistory">): ChatInjection[] {
  return [...(ctx.chatInjections ?? []).filter((injection) => injection.position === "in_chat"), ...assembled.afterHistory];
}
