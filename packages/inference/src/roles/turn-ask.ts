// The turn-route door's questions, one builder per send family. Each builder takes its family's raw ingredients as
// required fields, folds them the one way the send folds them, and mints the `TurnAsk` the send and every preview of
// that send read. A preview that leaves an ingredient out does not compile, and no caller states the door's needs by
// hand, so the door never answers for a request the send does not make.
//
// A builder holds no family's policy: a value the family decides (the familiar's reply cap, a state round's params)
// arrives already decided, and the builder only folds and mints.

import type { StructuredVehicle } from "@orb/contracts/inference";
import type { CarryReasoning, UserIntent } from "@orb/contracts/preset";
import { foldGenerationParams, materializeMaxOutput } from "@orb/contracts/preset";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatTool } from "../contract/chat.ts";
import { SIDE_GEN_POSTURE } from "../contract/chat-posture.ts";
import type { Resolved } from "../contract/resolved.ts";
import { statedOnConnection, statedSentOnConnection, withPresetWindow } from "../contract/resolved.ts";
import type { WordedIntentOp } from "../contract/runtime.ts";
import type { SideGenTask } from "../contract/side-gen.ts";
import type { StructuredRoundSend, TurnAsk, TurnStructured } from "../contract/turn-route.ts";
import { mintTurnAsk } from "../contract/turn-route.ts";
import type { SentIntent, WordedIntent, WordFreeIntent } from "../contract/words.ts";

/** Renders a turn's DRY sequence breakers to the literal strings the server compares. */
export type BreakerRender = (breakers: readonly string[]) => readonly string[];

/** The breakers of a question asked before any turn assembles, which has no macro context to render them against. */
export const BREAKERS_AS_WRITTEN: BreakerRender = (breakers) => breakers;

/** What a chat turn's params and needs are made of. Every field is the send's own: a preview states each one. */
export interface ChatTurnIngredients {
  /** The preset's params, as the room resolves them. */
  readonly preset: UserIntent;
  /** The stops the host joins onto the preset's: its custom stopping strings, and an impersonation's foreign labels. */
  readonly stops: readonly string[];
  readonly breakers: BreakerRender;
  /** The names the send states, which a slop list leaves alone (D358); `null` only where no room stands behind it. */
  readonly names: readonly string[] | null;
  /** The turn offers tools it executes. */
  readonly tools: boolean;
  /** The turn offers terminal declarations (D112). */
  readonly terminal: boolean;
  /** A Continue, or an authored tail prefill: the turn ends on an assistant row the model continues. */
  readonly continues: boolean;
  readonly structured: ResponseFormat | null;
}

/** A chat turn's question, beside the params it runs under before its word lists expand: the value the fit, the shape,
 *  the carry and the reply row's recorded params read. */
export interface ChatTurnAsk {
  readonly ask: TurnAsk;
  readonly intent: UserIntent;
}

// The DRY sequence breakers as literal strings; a list that renders to nothing states no breakers at all.
function literalBreakers(intent: UserIntent, render: BreakerRender): UserIntent {
  const breakers = intent.drySequenceBreakers;
  if (breakers === undefined) {
    return intent;
  }
  const literal = render(breakers);
  const { drySequenceBreakers: _raw, ...rest } = intent;
  return literal.length > 0 ? { ...rest, drySequenceBreakers: [...literal] } : rest;
}

/** A chat turn's question: the preset with the host's stops joined on, a value no offered route's model takes removed
 *  (D68), the output length materialized, the breakers literal, the word lists expanded once beside the turn's names, and
 *  the connection windowed by the preset's Max context, which a route whose request sets the window sends. */
export async function chatTurnAsk(words: WordedIntentOp, connection: Resolved<"chat">, turn: ChatTurnIngredients): Promise<ChatTurnAsk> {
  const intent = literalBreakers(materializeMaxOutput(statedOnConnection(foldGenerationParams(turn.preset, turn.stops), connection)), turn.breakers);
  const params = await words(connection, intent, turn.names);
  const ask = mintTurnAsk(withPresetWindow(connection, intent.maxContextTokens), {
    params,
    tools: turn.tools,
    terminal: turn.terminal,
    continues: turn.continues,
    prefillReasoning: intent.reasoningSeed,
    structured: turn.structured === null ? undefined : { format: turn.structured },
  });
  return { ask, intent };
}

/** A quiet generation's question on a chat connection: a pass with no room behind it, whose params the caller states
 *  whole. A value no offered route's model takes is removed (D68), the word lists expand beside no names, and the
 *  connection is windowed by the room's Max context. */
export async function quietTurnAsk(
  words: WordedIntentOp,
  connection: Resolved<"chat">,
  quiet: { readonly intent: UserIntent; readonly maxContextTokens: number | undefined },
): Promise<ChatTurnAsk> {
  const intent = statedOnConnection(quiet.intent, connection);
  const params = await words(connection, intent, null);
  return { intent, ask: mintTurnAsk(withPresetWindow(connection, quiet.maxContextTokens), { params, tools: false, terminal: false, continues: false }) };
}

/** The same chat turn with the fold's terminal declarations mounted and no tools of its own: whether its route writes
 *  prose beside the fold's calls (D112). */
export function foldedTurnAsk(turn: TurnAsk): TurnAsk {
  return mintTurnAsk(turn.connection, { params: turn.params, tools: false, terminal: true, continues: false });
}

/** What a summarize or structured item asks: its params, the names it states and the payload it asks for. */
export interface SideGenIngredients {
  readonly intent: UserIntent;
  /** The names the item states; `null` only where no room stands behind it. */
  readonly names: readonly string[] | null;
  /** The payload the item asks for; `{}` asks whether the route carries one at all, before its schema exists. */
  readonly structured: TurnStructured | null;
}

/** A side generation's question: its params with the word lists expanded once, which its send carries back as the item's
 *  `words`, so the item reads no list again. */
export async function sideGenAsk<T extends SideGenTask>(
  words: WordedIntentOp,
  connection: Resolved<T>,
  item: SideGenIngredients,
): Promise<TurnAsk<T, WordedIntent>> {
  const params = await words(connection, item.intent, item.names);
  return mintTurnAsk(connection, {
    params,
    tools: false,
    terminal: false,
    continues: false,
    ...(item.structured === null ? {} : { structured: item.structured }),
  });
}

/** What a familiar's turn sends beside its preset: the reply cap and the carry rung the familiar decided. */
export interface BuddyTurnIngredients {
  /** The familiar's preset with its word lists expanded once. */
  readonly intent: WordedIntent;
  readonly maxOutputTokens: number;
  readonly carryReasoning: CarryReasoning;
  /** The turn offers the familiar's tools. */
  readonly tools: boolean;
}

/** A familiar turn's question: the preset with a value no offered route's model takes removed (D68), under the cap and
 *  carry rung the send carries, so the door weighs the params the request sends. */
export function buddyTurnAsk(connection: Resolved<"buddy">, turn: BuddyTurnIngredients): TurnAsk<"buddy"> {
  const params: SentIntent = { ...statedSentOnConnection(turn.intent, connection), maxOutputTokens: turn.maxOutputTokens, carryReasoning: turn.carryReasoning };
  return mintTurnAsk(connection, { params, tools: turn.tools, terminal: false, continues: false });
}

/** A familiar's structured item (a compaction, a memory extraction): its posture's params and the payload it asks for. */
export function buddyItemAsk(
  connection: Resolved<"buddy">,
  item: { readonly params: WordFreeIntent; readonly format: ResponseFormat },
): TurnAsk<"buddy", WordFreeIntent> {
  return mintTurnAsk(connection, { params: item.params, tools: false, terminal: false, continues: false, structured: { format: item.format } });
}

/** A forced tool round on a chat connection: the round's own params, and its tools where the caller holds them, so a
 *  strict-tool ceiling they break answers the forced choice (`null`: asked before the tools are built). */
export function forcedRoundAsk(
  connection: Resolved<"chat">,
  round: { readonly params: WordFreeIntent; readonly tools: readonly ChatTool[] | null },
): TurnAsk<"chat", WordFreeIntent> {
  return mintTurnAsk(connection, {
    params: round.params,
    tools: true,
    forced: true,
    terminal: false,
    continues: false,
    ...(round.tools === null ? {} : { toolDefinitions: round.tools }),
  });
}

/** A structured round on a chat connection, sent as a side generation: the round's own params, its format (`null`: asked
 *  before the schema exists, whether the route carries a payload at all) and the vehicles its request withholds. */
export function structuredRoundAsk(
  connection: Resolved<"chat">,
  round: { readonly params: WordFreeIntent; readonly format: ResponseFormat | null; readonly withheld: readonly StructuredVehicle[] },
): TurnAsk<"chat", WordFreeIntent> {
  return mintTurnAsk(connection, {
    params: round.params,
    posture: SIDE_GEN_POSTURE,
    tools: false,
    terminal: false,
    continues: false,
    structured: { ...(round.format === null ? {} : { format: round.format }), withheld: round.withheld },
  });
}

/** A structured round's send: the ask {@link structuredRoundAsk} mints for its format, beside the format the request
 *  sends. A caller probes the route with `send.ask` and sends the same value, so the two read one ask. */
export function structuredRoundSend(
  connection: Resolved<"chat">,
  round: { readonly params: WordFreeIntent; readonly format: ResponseFormat; readonly withheld: readonly StructuredVehicle[] },
): StructuredRoundSend {
  return { ask: structuredRoundAsk(connection, round), format: round.format };
}
