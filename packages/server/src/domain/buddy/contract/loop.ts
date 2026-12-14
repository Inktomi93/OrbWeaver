// domain/buddy/contract/loop — the buddy loop's shapes (D366): the stored session record, the context it sends, and
// the numbers its context size sets. The record is what happened; every trim, nudge and compaction cut applies only
// to the copy one step sends.

import { BUDDY_INSTANCE_SETTINGS_TOOL } from "@orb/contracts/buddy";
import type { ChatReasoningPart, TokenProvenance, ToolCallId } from "@orb/contracts/chat";
import type { GlobalAction } from "@orb/contracts/identity";
import type { BUDDY_TASK } from "@orb/contracts/inference";
import type { CarryReasoning } from "@orb/contracts/preset";
import type { SpendLedgerKind } from "@orb/contracts/stats";
import type { ChatTool, ChatToolDefinition, ChatToolOffer, ChatTurnInput, Resolved, ToolCallInput, TurnAskFamily } from "@orb/inference";
import { estimateTokens, windowReplyCeiling } from "@orb/kit/tokens";
import type { HostCommand, WorkbenchCheckRun } from "@orb/workbench";
import { HOST_COMMANDS } from "@orb/workbench";

/** The host commands a transcript's tool entry may name as asked: the workbench's tuple, held here so only the buddy
 *  domain and the compose root import the workbench (D363). */
export const BUDDY_HOST_COMMANDS: typeof HOST_COMMANDS = HOST_COMMANDS;

/** The chat tools a turn offers only when its human holds the global action. A turn for anyone else is never offered
 *  the tool, so a call to it by name answers "unknown tool" from the registry and runs nothing. */
export const BUDDY_ROLE_GATED_CHAT_TOOLS = { [BUDDY_INSTANCE_SETTINGS_TOOL]: "admin" } as const satisfies Readonly<Record<string, GlobalAction>>;

/** One step's reported usage. `null` where the connection reported none; a budget never estimates it. */
export interface BuddyStepUsage {
  readonly tokensIn: number | null;
  readonly tokensOut: number | null;
  readonly costUsd: number | null;
  /** `estimated` when a route's price produced `costUsd` because the provider reported none. */
  readonly costProvenance: TokenProvenance;
}

/** The tokens one reported usage counts: the prompt the provider answered plus its reply. A null side counts as none,
 *  as every reader of a spend total reads it. */
export function reportedTokens(usage: BuddyStepUsage): number {
  return (usage.tokensIn ?? 0) + (usage.tokensOut ?? 0);
}

/** One call as the step made it. */
export interface BuddyToolCall {
  readonly toolCallId: ToolCallId;
  readonly name: string;
  readonly arguments: string;
  /** Opaque transport provenance a wire needs back on the next round: Gemini's thought signature. */
  readonly thoughtSignature?: string | undefined;
  /** Opaque transport provenance: the reasoning details OpenRouter hangs on a call, which it needs back unchanged. */
  readonly openrouter?: ToolCallInput["openrouter"];
}

/** A call as the pane reads it: the opaque provenance stays on the server. */
export type BuddyTranscriptCall = Pick<BuddyToolCall, "toolCallId" | "name" | "arguments">;

/** The session record, in order. `seq` orders entries within one session. */
export type BuddyLoopEntry =
  | { readonly kind: "user"; readonly seq: number; readonly text: string }
  | {
      readonly kind: "assistant";
      readonly seq: number;
      readonly text: string;
      readonly reasoning: readonly ChatReasoningPart[];
      readonly calls: readonly BuddyToolCall[];
      readonly usage: BuddyStepUsage;
      /** The step after a compaction, offered no tools so it restates where it is before it acts. */
      readonly restatement: boolean;
    }
  | {
      readonly kind: "tool";
      readonly seq: number;
      readonly toolCallId: ToolCallId;
      readonly name: string;
      readonly arguments: string;
      /** The text the model read: the whole result, or its head when `clipped` names how long the whole one was. */
      readonly result: string;
      readonly isError: boolean;
      /** The whole result's length when `result` is only its clipped head; `undefined` when the model read it all. */
      readonly clipped?: number | undefined;
      /** The workspace text this call showed the model verbatim: what a later `edit` may name as old text. */
      readonly seen: readonly string[];
      /** The host commands a small-window run asked for that it had not loaded. */
      readonly asked: readonly HostCommand[];
      /** The host commands that did their work in the call's run; `run` only when its bundle reached the plugin host. */
      readonly ran: readonly HostCommand[];
      /** Each `check` the call's run made, as the workbench reports it: what the failed-rounds stop counts. */
      readonly checks: readonly WorkbenchCheckRun[];
    }
  | {
      readonly kind: "compaction";
      readonly seq: number;
      /** The model's summary, validated against its schema and rendered by the host as the row is written. Context
       *  for the next steps only: the host never reads state out of it. */
      readonly summary: string;
      /** The open state the host wrote from its own rows when it compacted. */
      readonly openState: string;
      /** The last entry the summary covers; the sent copy starts after it. */
      readonly throughSeq: number;
      readonly manual: boolean;
      /** The compaction turn's own reported usage: it is spend like any step. */
      readonly usage: BuddyStepUsage;
    }
  | {
      /** A compaction whose summary failed its schema after the retry. It holds only the spend, so the workspace
       *  counts it; the model's copy and the pane never show it, and the session stays uncompacted. */
      readonly kind: "compaction-refused";
      readonly seq: number;
      readonly manual: boolean;
      /** Every answered attempt's reported usage. */
      readonly usage: BuddyStepUsage;
    }
  | {
      /** The familiar's own model line about a build's end. It holds only the spend, so the workspace counts it
       *  beside the steps; the model's copy and the pane never show it. */
      readonly kind: "reaction";
      readonly seq: number;
      /** Every answered attempt's reported usage. */
      readonly usage: BuddyStepUsage;
    };

/** An entry as the pane reads it: a step's reasoning as its text, and no opaque wire provenance. A refused compaction
 *  and a reaction line are spend only, so the pane never lists them. */
export type BuddyTranscriptEntry =
  | Exclude<BuddyLoopEntry, { readonly kind: "assistant" | "compaction-refused" | "reaction" }>
  | (Omit<Extract<BuddyLoopEntry, { readonly kind: "assistant" }>, "reasoning" | "calls"> & {
      readonly reasoning: string;
      readonly calls: readonly BuddyTranscriptCall[];
    });

/** A stored entry before its sequence number is assigned. */
type WithoutSeq<E> = E extends unknown ? Omit<E, "seq"> : never;
export type BuddyLoopEntryWrite = WithoutSeq<BuddyLoopEntry>;

/** Below this context size the loop runs small-window: the compact prompt and only the core commands. */
export const SMALL_WINDOW_TOKENS = 16_384;
/** The host commands a small-window run loads before the model asks for more. */
export const SMALL_WINDOW_CORE_COMMANDS: readonly HostCommand[] = ["check", "git"];
/** Trimming old bulk starts when the fill passes this share of the context size. */
export const TRIM_START_SHARE = 0.5;
/** Compaction runs when the fill passes this share of the context size. */
export const COMPACT_AT_SHARE = 0.8;
/** Trimming never touches the newest steps, and it trims old steps in blocks of this many, so the sent history moves
 *  only at a block boundary. */
export const KEEP_RECENT_STEPS = 2;
/** After this many consecutive steps of one `bash` call each, the next step's copy asks the model to batch. */
export const BATCH_NUDGE_AFTER = 3;
/** The reasoning rung a step asks the house carry policy for: the current tool chain's thinking rides back, because
 *  Anthropic requires it inside a tool-use turn; an earlier send's does not. */
export const BUDDY_CARRY = "tool-chain" satisfies CarryReasoning;
/** The output cap a familiar turn sends when its preset states none. A step thinks and then writes its reply
 *  and its tool call inside this ONE budget on a wire whose cap covers reasoning, so chat's shared 2048 leaves a
 *  thinking model nothing to answer with. Sized to the top of the documented reasoning allowance (the 32k an unstated
 *  effort resolves a budget-mode model to), so the reply and the call still fit after the thinking does.
 *  `familiarTurnAsk` holds it to the reply's share of the smallest session an offered route gives, and the funnel
 *  holds it to the model's own ceiling. */
export const BUDDY_DEFAULT_MAX_OUTPUT_TOKENS = 32_768;

/** The familiar's output cap for a session of `size` tokens: its own default when the preset states none, held under
 *  the share of the session one reply may take. The reserve this number becomes is subtracted from the session's prompt
 *  room (`substrate/context.ts`), so a small session must not hand its whole window to the reply. A preset's stated cap
 *  passes through untouched: that number is the user's, and the funnel holds it to the model's own ceiling. */
export function buddyOutputCap(stated: number | undefined, size: number): number {
  return stated ?? Math.min(BUDDY_DEFAULT_MAX_OUTPUT_TOKENS, windowReplyCeiling(size));
}
/** The most model steps one build runs before it stops and reports. */
export const LOOP_STEPS_MAX = 40;
/** The most model rounds one buddy turn runs: a Den chat turn and a build's step alike, because both send one
 *  `ChatTurnInput` through the same runner. The Agent SDK wire spends one assistant turn per round plus the reply
 *  (`1 + n`), so a step's round budget is this and never the build's step cap ({@link LOOP_STEPS_MAX}). */
export const BUDDY_ROUNDS_MAX = 8;
/** A build stops after this many check runs in a row fail, and shows the last one's output (D364). */
export const BUDDY_FAILED_CHECKS_MAX = 3;
/** The spend-ledger kind every buddy model call is charged under: a build's steps and a compaction alike. */
export const BUDDY_SPEND_KIND = "buddy" satisfies SpendLedgerKind;
/** The longest tool result the record keeps, and so the longest one any later step or compaction sends. A command may
 *  print a megabyte (`OUTPUT_CHARS_MAX`), which is past any window: the cap is the host's, so one verbose run can never
 *  decide a turn. The number clears the app's own structured answers whole — a provider listing runs to about four and a
 *  half thousand characters, a section's settings reference to about two — so the cap only ever meets a command's output. */
export const TOOL_RESULT_CHARS_MAX = 8192;

/** The note a clipped tool result ends with: what was cut and of how much. */
export function clipNote(dropped: number, total: number): string {
  return `\n…[clipped: ${String(dropped)} of ${String(total)} characters dropped]`;
}

/** A tool result under the cap unchanged; past it, the head the record keeps and a note naming what was cut. The entry
 *  stores the whole result's length beside it, so the pane can say the model read a part. */
export function clipToolResult(result: string): { readonly text: string; readonly clipped?: number } {
  if (result.length <= TOOL_RESULT_CHARS_MAX) {
    return { text: result };
  }
  const dropped = result.length - TOOL_RESULT_CHARS_MAX;
  return {
    text: `${result.slice(0, TOOL_RESULT_CHARS_MAX)}${clipNote(dropped, result.length)}`,
    clipped: result.length,
  };
}

/** What a verbatim read past its room is stored as: it returned this much, against that room, and the model was shown
 *  none of it; a range read is the way in. */
export function verbatimRefusal(length: number, tokens: number, room: number): string {
  return `refused: this read returned ${String(length)} characters, about ${String(tokens)} tokens, past this step's ${String(room)}-token prompt room, so you were shown none of it. Read the file in ranges instead, such as: sed -n '1,200p' <path>`;
}

/** The answer an unrun tool call carries: the host's word on why it was not run. */
export function unrunRefusal(reason: string): string {
  return `refused: ${reason}`;
}

/** Why a step stops taking calls: this many check runs in a row failed. */
export function failedChecksReason(): string {
  return `${String(BUDDY_FAILED_CHECKS_MAX)} checks in a row failed`;
}

/** Why a turn's round gate stops it at {@link BUDDY_ROUNDS_MAX}: the unit that ran the rounds, a build's step or a Den
 *  chat turn. Both gates return this one sentence, so the two paths name the same ceiling the same way. */
export function roundCeilingReason(unit: "step" | "chat turn"): string {
  return `the ${unit} ran its ${String(BUDDY_ROUNDS_MAX)}-round limit`;
}

/** What the record keeps of one tool result. An ordinary result takes the clip. A verbatim read — the workbench says the
 *  script read a /work file or ran `logs` — is never a head: it is stored whole under the room LEFT after this step's
 *  fixed prefix (the system prompt, the preamble and the tool definitions), since the model may `edit` against any of it,
 *  and past that room the model reads an explicit refusal that names a range read instead. The comparison is the room
 *  left after the prefix, not the whole room: trimming may drop every older entry but never the newest step, and it can
 *  never drop the prefix either, so a result that fills the whole room is stored and then has no send that can carry it —
 *  the next step refuses with `contextOver` and the build dies, where a range-read refusal here keeps it going.
 *  `shown` is false for the refusal, so the loop keeps none of the text as seen and an `edit` may not name what the model
 *  never read. `room` is therefore the prompt room left after the caller's prefix, not the session's whole room. */
export function storedToolResult(
  result: string,
  { verbatim, room }: { readonly verbatim: boolean; readonly room: number },
): { readonly text: string; readonly clipped?: number; readonly shown: boolean } {
  if (!verbatim) {
    const clipped = clipToolResult(result);
    return { ...clipped, shown: true };
  }
  const tokens = estimateTokens(result);
  if (tokens <= room) {
    return { text: result, shown: true };
  }
  return {
    text: verbatimRefusal(result.length, tokens, room),
    shown: false,
  };
}

/** What one send is sized on: the route the selector sends it on, and the session's context there. A send's window,
 *  reply cap and replay facts are that route's, never the tool route's. */
/** The familiar's two send families: a turn that offers its tools, and a structured item (a compaction, a memory
 *  extraction). One fit door sizes both. */
export type FamiliarFamily = Extract<TurnAskFamily, "familiar-turn" | "familiar-item">;

export interface BuddySendFit<E extends readonly ChatTool[] = readonly ChatTool[], F extends FamiliarFamily = FamiliarFamily> {
  /** The family of the ask the send was sized for: a type no value sets, so a fit reaches only its own family's send. */
  readonly family?: F;
  readonly route: Resolved<typeof BUDDY_TASK>;
  readonly view: Omit<BuddyContextView, "fill">;
  /** The tools the send carries, the list its route was asked with. A familiar's step needs its tools, so a list the
   *  route refuses as written is sent anyway and fails the step as uncomposable, which the user fixes on the connection. */
  readonly tools: E;
}

/** The tools a familiar's turn carries: the execute path, beside the send fit whose route was asked with the list. */
export interface BuddyTurnTools {
  readonly sent: BuddySendFit<readonly ChatToolDefinition[], "familiar-turn">;
  readonly offer: Omit<ChatToolOffer, "definitions">;
}

/** A familiar's model call. Its tool definitions are its send fit's, so a call cannot carry a tool its route never
 *  weighed. */
export type BuddyTurnInput = Omit<ChatTurnInput, "tools"> & { readonly tools?: BuddyTurnTools | undefined };

/** What the pane reads: the user's size against the model's window, and the current fill. */
export interface BuddyContextView {
  /** The size the loop runs on: the user's size clamped to the window, or the window when the user set none. */
  readonly size: number;
  /** The assigned model's window. */
  readonly window: number;
  /** The size the user set, or `null` for the default. */
  readonly requested: number | null;
  /** Why the size is below what the user set, or `null` when it is not. */
  readonly clampReason: string | null;
  readonly smallWindow: boolean;
  /** The session's fill in tokens, or `null` for a view not read against a session. */
  readonly fill: number | null;
}
