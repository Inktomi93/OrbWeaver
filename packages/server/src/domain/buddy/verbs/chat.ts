// verbs: chat and chatTranscript — the buddy's chat area (D363, D364): talk with the buddy outside any workspace. A
// chat turn asks about the app, gets a setting explained or drafts one, on the buddy role's connection.
//
// SECURITY: a chat turn's tools resolve only through the chat area of the tool-use registry's agent partition, so no
// chat message reaches `bash`, `write`, `edit`, `ask_user`, check or build: a call the model names outside the area answers
// "unknown tool" from the registry and runs nothing. Building happens only in a workspace session, through `send`. A
// role-gated chat tool is withheld from a turn whose human lacks its role, so it is neither offered nor resolvable.
//
// A chat turn is never metered by a workspace limit (D364): it charges the spend ledger like any model call, and its
// usage is on its own record. It runs inside the request, one tool round after another, up to `BUDDY_ROUNDS_MAX`: a wire
// that hands its calls back is offered no tools on the turn's last round, and a wire that owns the tool loop is stopped
// by the same round gate a build step uses, while the turn is still a success frame — so the round's reply, calls and
// usage are stored and charged instead of lost to the runtime's own max-turns error. The caller's request signal is the
// turn's cancel: it threads through the connection, every round and every tool call, and an aborted turn ends as
// `BUDDY_OP_CODES.cancelled` instead of spending another round on a client that has gone. The buddy's voice is
// written per turn: the chat area is one running thread with no chat to hang a stored block on, and its mood moves with
// every turn it talks.
//
// NEVER READS MODEL PROSE. The turn acts only on tool calls and the finish of a turn.

import { reasoningReplayOf } from "@orb/contracts/inference";
import type { ChatTurnInput, ToolCallInput, WordedIntent } from "@orb/inference";
import { generationOf, generationReadOf, replayableReasoningParts, resolveCarryReasoning, wireToolsOf } from "@orb/inference";
import { estimateTokens } from "@orb/kit/tokens";
import type { BuddyLoopEntry, BuddyLoopEntryWrite, BuddyTranscriptEntry } from "../contract/loop.ts";
import { BUDDY_ROLE_GATED_CHAT_TOOLS, BUDDY_ROUNDS_MAX, clipToolResult, roundCeilingReason } from "../contract/loop.ts";
import type { BuddyChatParams, ListBuddySessionsParams } from "../contract/params.ts";
import type { BuddyChatReply, BuddyContext, BuddyService, BuddyToolOffer, RecordHostEvent } from "../contract/service.ts";
import { appendChatEntries, selectChatEntries } from "../persistence/chat.ts";
import { selectCompanion, stampSeen } from "../persistence/companion.ts";
import { contextTokensOf, sendFitOf } from "../persistence/settings.ts";
import { chargeSpend } from "../persistence/spend.ts";
import type { WorkspaceOwner } from "../persistence/workspace.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { throwIfCancelled } from "../substrate/cancellation.ts";
import { companionVoice, voiceText } from "../substrate/companion.ts";
import type { BuddyConnection } from "../substrate/connection.ts";
import { loopTurnRoute, usageOf } from "../substrate/connection.ts";
import { promptRoomOf, sendCopy, sendingTokens, smallestSessionOf, transcriptOf } from "../substrate/context.ts";
import { familiarTurnAsk } from "../substrate/preset-intent.ts";
import { BUDDY_CHAT_PROMPT } from "../substrate/prompt.ts";
import { serialCalls } from "../substrate/serial-calls.ts";

type ToolEntry = Extract<BuddyLoopEntryWrite, { kind: "tool" }>;

// The newest part of the record that fits the prompt room beside the round's fixed prefix (its prompt, the voice and
// any tool definitions), cut at a user message so no tool result loses its call. The newest message always goes.
function windowOf(entries: readonly BuddyLoopEntry[], room: number, prefix: number): readonly BuddyLoopEntry[] {
  let start = entries.length;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index]?.kind === "user") {
      if (sendingTokens(entries.slice(index), prefix) > room && start < entries.length) {
        break;
      }
      start = index;
    }
  }
  return entries.slice(start);
}

async function executeChatCall(
  offer: BuddyToolOffer<"chat">,
  principal: BuddyChatParams["principal"],
  call: Pick<ToolCallInput, "toolCallId" | "name" | "arguments">,
  signal: AbortSignal,
): Promise<ToolEntry> {
  const record = await offer.execute(call, { area: "chat", principal, chatId: null, turnId: null, membership: null, automationDepth: 0, signal });
  const clipped = clipToolResult(record.result);
  return {
    kind: "tool",
    toolCallId: call.toolCallId,
    name: call.name,
    arguments: call.arguments,
    result: clipped.text,
    isError: record.isError,
    ...(clipped.clipped === undefined ? {} : { clipped: clipped.clipped }),
    seen: [],
    asked: [],
    ran: [],
    checks: [],
  };
}

interface ChatRound {
  readonly ctx: BuddyContext;
  readonly owner: WorkspaceOwner;
  readonly principal: BuddyChatParams["principal"];
  readonly resolved: BuddyConnection;
  readonly offer: BuddyToolOffer<"chat">;
  readonly signal: AbortSignal;
  /** The turn's generation intent, folded from the familiar's preset once per turn — the same fold a build step
   *  runs, so one preset samples the familiar's chat and its builds alike. Each round sizes its own reply cap from it
   *  on the route that round is sent on. */
  readonly intent: WordedIntent;
  /** The buddy's voice, written once when the turn begins so every round of the turn sends the same bytes. */
  readonly voice: string;
}

// One model round: send the window, store the reply and every call's result. Answers whether the model called a tool,
// and whether the round gate ended the turn at its ceiling.
async function runRound(round: ChatRound, offerTools: boolean): Promise<{ readonly reply: string; readonly called: boolean; readonly stopped: boolean }> {
  const { ctx, owner, principal, offer, signal } = round;
  const definitions = offerTools && offer.definitions.length > 0 ? offer.definitions : undefined;
  const prefix =
    estimateTokens(BUDDY_CHAT_PROMPT) +
    estimateTokens(round.voice) +
    (definitions === undefined ? 0 : estimateTokens(JSON.stringify(wireToolsOf(definitions))));
  // The window, reply cap and replay facts the round's copy is built for are those of the route this round is sent on:
  // the turn's last round offers no tools, and a tool-less turn may go out on another route than a tool round.
  const ask = familiarTurnAsk(
    round.resolved,
    round.intent,
    smallestSessionOf(round.resolved, await contextTokensOf(ctx.db, owner.agentUserId)),
    definitions !== undefined,
  );
  const { route: sentOn, view } = await sendFitOf(ctx.db, owner.agentUserId, ask);
  const { params } = ask;
  const generation = generationOf(sentOn);
  const entries = windowOf(
    await selectChatEntries(ctx.buddyDb, owner.ownerUserId),
    promptRoomOf(view.size, generationReadOf(sentOn), params.maxOutputTokens),
    prefix,
  );
  const copy = sendCopy(entries, view.size, resolveCarryReasoning(params, generation, []), reasoningReplayOf(generation));
  const backendCalls: ToolEntry[] = [];
  // A backend that owns the tool loop counts its rounds here: past the ceiling the runtime would end the turn as its
  // own max-turns error, dropping every round's record and spend. The gate stops the turn while it is still a success
  // frame, so the reply, the calls and the usage below store and charge.
  let stopped = false;
  let rounds = 0;
  const afterRound = (): Promise<string | null> => {
    rounds += 1;
    stopped = rounds >= BUDDY_ROUNDS_MAX;
    return Promise.resolve(stopped ? roundCeilingReason("chat turn") : null);
  };
  const tools: ChatTurnInput["tools"] =
    definitions !== undefined
      ? {
          offer: {
            definitions,
            turnLimit: BUDDY_ROUNDS_MAX,
            // One at a time: the round's records assume the order the model wrote them, whatever the backend does.
            execute: serialCalls(async (call) => {
              const entry = await executeChatCall(offer, principal, call, signal);
              backendCalls.push(entry);
              return { text: entry.result, isError: entry.isError };
            }),
            afterRound,
          },
        }
      : undefined;
  const result = await ctx.runChatTurn({
    connection: round.resolved,
    params,
    systemPrompt: { static: BUDDY_CHAT_PROMPT, dynamic: round.voice },
    signal,
    history: copy.history,
    cacheBreakpointDepth: copy.cacheBreakpointDepth,
    ...(tools === undefined ? {} : { tools }),
  });
  const calls = result.toolCalls ?? [];
  const usage = usageOf(result);
  await appendChatEntries(
    ctx.buddyDb,
    owner,
    [
      {
        kind: "assistant",
        text: result.reply,
        reasoning: replayableReasoningParts(result.reasoningParts ?? [], result.reasoning, reasoningReplayOf(generation)),
        calls: [
          ...backendCalls.map(({ toolCallId, name, arguments: args }) => ({ toolCallId, name, arguments: args })),
          ...calls.map((call) => ({
            toolCallId: call.toolCallId,
            name: call.name,
            arguments: call.arguments,
            ...(call.thoughtSignature === undefined ? {} : { thoughtSignature: call.thoughtSignature }),
            ...(call.openrouter === undefined ? {} : { openrouter: call.openrouter }),
          })),
        ],
        usage,
        restatement: false,
      },
      ...backendCalls,
    ],
    ctx.now(),
  );
  await chargeSpend(ctx, owner.ownerUserId, usage, round.resolved.provider.metered);
  for (const call of calls) {
    await appendChatEntries(ctx.buddyDb, owner, [await executeChatCall(offer, principal, call, signal)], ctx.now());
  }
  return { reply: result.reply, called: calls.length > 0, stopped };
}

export function createChatVerbs(ctx: BuddyContext, react: RecordHostEvent): Pick<BuddyService, "chat" | "chatTranscript"> {
  return {
    chat: async ({ principal, text, signal }: BuddyChatParams): Promise<BuddyChatReply> => {
      try {
        const agentUserId = await requireCallerAgent(ctx, principal.userId);
        const owner = { ownerUserId: principal.userId, agentUserId };
        const { resolved, intent } = await loopTurnRoute(ctx, principal, signal);
        const withheld = Object.entries(BUDDY_ROLE_GATED_CHAT_TOOLS).flatMap(([name, action]) => (ctx.allowsGlobal(principal, action) ? [] : [name]));
        const companion = await selectCompanion(ctx.db, agentUserId);
        const voice = companion === undefined ? "" : voiceText(companionVoice(companion, ctx.now()));
        const round: ChatRound = { ctx, owner, principal, resolved, offer: ctx.chatTools(withheld), signal, voice, intent };
        const sentAt = ctx.now();
        await stampSeen(ctx.db, agentUserId, sentAt);
        await appendChatEntries(ctx.buddyDb, owner, [{ kind: "user", text }], sentAt);
        for (let index = 1; ; index += 1) {
          const { reply, called, stopped } = await runRound(round, index < BUDDY_ROUNDS_MAX);
          if (stopped || !called) {
            await react(owner, { event: "talk", record: String(sentAt) });
            return { reply };
          }
        }
      } catch (err) {
        // The caller's request is the turn's only cancel. Every later round would answer a client that has gone, so a
        // turn stopped by it ends here and says so, rather than surfacing the provider's abort as an unmodelled fault.
        throwIfCancelled(signal, err);
        throw err;
      }
    },
    chatTranscript: async ({ principal }: ListBuddySessionsParams): Promise<readonly BuddyTranscriptEntry[]> => {
      await requireCallerAgent(ctx, principal.userId);
      return transcriptOf(await selectChatEntries(ctx.buddyDb, principal.userId));
    },
  };
}
