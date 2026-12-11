// One room on the stage: create its characters and chat, write the shared prefix once, run each case's steps
// through orb's real chat verbs, and read each provider call's usage off the assistant rows the verbs return.
// It registers every row it creates for removal, and the run releases those rows on a stop signal too.
import { errorMessage } from "@orb/kit/error-message";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import type { OrbApi } from "../../floor/http/stage-trpc.ts";
import { childExitCode } from "../../floor/process/proc-signals.ts";
import type { EditStep, Measure, ProbeStep, RoomRun, TurnStep } from "../contract/plan.ts";
import { isTurnStep, judgedReplies, plannedReplies } from "../contract/plan.ts";
import type { CallUsage, CaseRun, RoomCaseResult, RoomResult } from "../contract/types.ts";
import { CASE_PLANS, ROOMS } from "../lib/fixture.ts";

refuseDirectInvocation(import.meta.url, "pnpm cache:check");

/** The newest page of a chat; every probe chat is far shorter. */
const MESSAGE_PAGE = 100;
/** Every probe row's name starts with this, so a leftover is recognisable in any stage DB. */
export const PROBE_PREFIX = "cache-check";

/** Undo steps for rows a run created, run newest first. A failed undo is collected, never dropped. */
export class ProbeRows {
  readonly #undo: (() => Promise<unknown>)[] = [];

  add(undo: () => Promise<unknown>): void {
    this.#undo.push(undo);
  }

  /** Run every undo; return the failures, each as a message. */
  async release(): Promise<readonly string[]> {
    const failures: string[] = [];
    for (const undo of this.#undo.splice(0).reverse()) {
      // every teardown failure is returned to the run, which prints it and exits as a tool error; one failure must not strand the rows after it.
      try {
        await undo();
      } catch (error) {
        failures.push(errorMessage(error));
      }
    }
    return failures;
  }
}

/** The stops a run answers: Ctrl-C and a supervisor's stop. */
const STOP_SIGNALS = ["SIGINT", "SIGTERM"] as const;

type StopListener = (signal: NodeJS.Signals) => void;

/** How a run hears a stop and ends its process: `process` in the tool, a recorder in a test. */
export interface StopHost {
  readonly on: (signal: NodeJS.Signals, listener: StopListener) => void;
  readonly off: (signal: NodeJS.Signals, listener: StopListener) => void;
  readonly exit: (code: number) => void;
}

/**
 * Every probe row set a run holds open. The first SIGINT or SIGTERM releases each open set, newest first, waits for a
 * release already under way, reports every failed undo and exits with the shell's code for the signal; a second stop
 * exits at once. Without this a Ctrl-C would leave the stage holding the probe key, the probe connection as the chat
 * binding and the raised turn cap.
 */
export class ProbeRun implements Disposable {
  readonly #open: ProbeRows[] = [];
  readonly #releasing = new Set<Promise<readonly string[]>>();
  readonly #host: StopHost;
  readonly #report: (leftover: string) => void;
  #stopping = false;

  constructor(host: StopHost, report: (leftover: string) => void) {
    this.#host = host;
    this.#report = report;
    for (const signal of STOP_SIGNALS) {
      host.on(signal, this.#onStop);
    }
  }

  /** A row set the stop handler releases until {@link ProbeRun.close} has released it. */
  open(): ProbeRows {
    const rows = new ProbeRows();
    this.#open.push(rows);
    return rows;
  }

  /** Release one set; return its failed undos. */
  async close(rows: ProbeRows): Promise<readonly string[]> {
    const pending = rows.release();
    this.#releasing.add(pending);
    try {
      return await pending;
    } finally {
      this.#releasing.delete(pending);
      this.#open.splice(this.#open.indexOf(rows), 1);
    }
  }

  readonly #onStop = (signal: NodeJS.Signals): void => {
    const code = childExitCode({ code: null, signal, error: undefined });
    if (this.#stopping) {
      this.#host.exit(code);
      return;
    }
    this.#stopping = true;
    // The handler replaced the default stop, so every path out of the release must still end the process.
    this.#releaseAll().then(
      (leftovers) => {
        for (const leftover of leftovers) {
          this.#report(leftover);
        }
        this.#host.exit(code);
      },
      (error: unknown) => {
        this.#report(errorMessage(error));
        this.#host.exit(code);
      },
    );
  };

  async #releaseAll(): Promise<readonly string[]> {
    const inFlight = [...this.#releasing];
    const leftovers: string[] = [];
    for (const rows of this.#open.toReversed()) {
      leftovers.push(...(await rows.release()));
    }
    for (const failures of await Promise.all(inFlight)) {
      leftovers.push(...failures);
    }
    return leftovers;
  }

  [Symbol.dispose](): void {
    for (const signal of STOP_SIGNALS) {
      this.#host.off(signal, this.#onStop);
    }
  }
}

type TurnOutcome = Awaited<ReturnType<OrbApi["chat"]["send"]["mutate"]>>;
type MessageView = TurnOutcome["messages"][number];
type ChatId = MessageView["chatId"];

function usageOf(message: MessageView): CallUsage {
  return {
    id: message.generationId ?? message.id,
    promptTokens: message.tokensIn,
    readTokens: message.cacheReadTokens,
    writeTokens: message.cacheWriteTokens,
  };
}

function measuredCalls(replies: readonly MessageView[], measure: Measure): readonly CallUsage[] {
  return replies.slice(replies.length - judgedReplies(measure, replies.length)).map(usageOf);
}

type MessagePage = Awaited<ReturnType<OrbApi["chat"]["listMessages"]["query"]>>["messages"];

async function pageOf(api: OrbApi, chatId: ChatId): Promise<MessagePage> {
  return (await api.chat.listMessages.query({ chatId, limit: MESSAGE_PAGE })).messages;
}

async function lastReplyId(api: OrbApi, chatId: ChatId): Promise<MessageView["id"]> {
  const last = (await pageOf(api, chatId)).findLast((m) => m.role === "assistant");
  if (last === undefined) {
    throw new Error("the chat has no assistant row to continue or swipe");
  }
  return last.id;
}

const NO_RUN: CaseRun = { calls: [], replyCosts: [] };

/** A room's chat, and the in-chat notes its cases have set and not yet removed. */
interface RoomChat {
  readonly chatId: ChatId;
  readonly notes: InjectionId[];
}

type InjectionId = Awaited<ReturnType<OrbApi["chat"]["setChatInjection"]["mutate"]>>["id"];

async function runTurn(api: OrbApi, chatId: ChatId, step: TurnStep): Promise<TurnOutcome> {
  // One fixed clock zone, so a probe's prompt bytes never vary with the box the tool runs on.
  const timeZone = UTC_TIME_ZONE;
  switch (step.kind) {
    case "send":
      return await api.chat.send.mutate({ chatId, content: step.content, timeZone });
    case "continue":
      return await api.chat.continueTurn.mutate({ chatId, messageId: await lastReplyId(api, chatId), timeZone });
    case "swipe":
      return await api.chat.swipe.mutate({
        chatId,
        messageId: await lastReplyId(api, chatId),
        timeZone,
        ...(step.guidance === undefined ? {} : { guided: { action: "swipe", input: step.guidance } }),
      });
    case "generate":
      return await api.chat.generate.mutate({ chatId, timeZone });
    default:
      throw new Error(`unhandled cache-check turn step ${JSON.stringify(step satisfies never)}`);
  }
}

async function runEdit(api: OrbApi, room: RoomChat, step: EditStep): Promise<void> {
  const { chatId } = room;
  switch (step.kind) {
    case "note": {
      const note = await api.chat.setChatInjection.mutate({ chatId, position: "in_chat", depth: step.depth, role: step.role, content: step.content });
      room.notes.push(note.id);
      return;
    }
    case "clear-notes":
      for (const injectionId of room.notes.splice(0)) {
        await api.chat.deleteChatInjection.mutate({ chatId, injectionId });
      }
      return;
    case "commit":
      await api.chat.commitMessage.mutate({ chatId, content: step.content, timeZone: UTC_TIME_ZONE });
      return;
    case "edit": {
      const target = (await pageOf(api, chatId)).filter((m) => m.role === "user").at(-1 - step.userRowsBack);
      if (target === undefined) {
        throw new Error(`the chat has no user row ${step.userRowsBack} above the newest to edit`);
      }
      await api.chat.editMessage.mutate({ chatId, messageId: target.id, content: step.content, timeZone: UTC_TIME_ZONE });
      return;
    }
    case "delete-last-exchange": {
      const page = await pageOf(api, chatId);
      const from = page.findLastIndex((m) => m.role === "user");
      if (from === -1) {
        throw new Error("the chat has no user row to delete an exchange from");
      }
      await api.chat.deleteMessages.mutate({ chatId, messageIds: page.slice(from).map((m) => m.id) });
      return;
    }
    default:
      throw new Error(`unhandled cache-check edit step ${JSON.stringify(step satisfies never)}`);
  }
}

async function runStep(api: OrbApi, room: RoomChat, step: ProbeStep): Promise<CaseRun> {
  if (!isTurnStep(step)) {
    await runEdit(api, room, step);
    return NO_RUN;
  }
  const outcome = await runTurn(api, room.chatId, step);
  if (outcome.aborted) {
    throw new Error(`the ${step.kind} turn aborted (${outcome.abortReason ?? "no reason"})`);
  }
  const replies = outcome.messages.filter((m) => m.role === "assistant");
  // A generate only answers the prefix, so any reply count serves; a send or continue must match the plan.
  const expected = plannedReplies(step);
  if (step.kind === "generate" ? replies.length === 0 : replies.length !== expected) {
    throw new Error(`the ${step.kind} turn produced ${replies.length} replies; the plan needs ${step.kind === "generate" ? "one or more" : expected}`);
  }
  return { calls: measuredCalls(replies, step.measure), replyCosts: replies.map((m) => m.costUsd) };
}

async function runSteps(api: OrbApi, room: RoomChat, steps: readonly ProbeStep[]): Promise<CaseRun> {
  const calls: CallUsage[] = [];
  const replyCosts: (number | null)[] = [];
  for (const step of steps) {
    const ran = await runStep(api, room, step);
    calls.push(...ran.calls);
    replyCosts.push(...ran.replyCosts);
  }
  return { calls, replyCosts };
}

type CharacterId = Awaited<ReturnType<OrbApi["character"]["create"]["mutate"]>>["id"];

async function openRoom(api: OrbApi, roomRun: RoomRun, probe: { readonly tag: string; readonly rows: ProbeRows }): Promise<ChatId> {
  const { tag, rows } = probe;
  const room = ROOMS[roomRun.room];
  const characterIds: CharacterId[] = [];
  for (const card of room.cards) {
    const created = await api.character.create.mutate({
      input: {
        handle: `${PROBE_PREFIX}-${tag}-${card.key}`,
        name: card.name,
        description: card.description,
        greetings: [{ text: card.greeting }],
        systemPrompt: card.systemPrompt,
      },
    });
    rows.add(() => api.character.remove.mutate({ characterId: created.id }));
    characterIds.push(created.id);
  }
  // Temporary: hidden from the chat list, so a run on a copy of the dev DB never shows up in its sidebar.
  const started = await api.chat.startChat.mutate({ characterIds, opening: room.opening, title: `${PROBE_PREFIX} ${tag}`, temporary: true });
  const chatId = started.chat.id;
  rows.add(() => api.chat.delete.mutate({ chatId }));
  if (room.group !== null) {
    await api.chat.setGroupConfig.mutate({ chatId, config: room.group });
  }
  return chatId;
}

/** Run a room's cases in one chat on the currently bound chat connection, after writing its prefix once. Every
 *  row it creates is registered on `rows`; the caller releases them. `tag` keeps its handles unique. A failed
 *  step fails its own case and the room goes on to the next; a failed prefix fails every case in the room. */
export async function runRoom(api: OrbApi, roomRun: RoomRun, probe: { readonly tag: string; readonly rows: ProbeRows }): Promise<RoomResult> {
  let room: RoomChat;
  let prefix: CaseRun;
  // the failure becomes an `error` result on every case in the room; judgeRoom (run.ts) maps each to a verdict "ERROR" outcome, runRoute prints it with formatOutcome, and exitFor returns EXIT.toolError for any ERROR outcome. Ends if a room-open failure stops producing ERROR outcomes.
  try {
    room = { chatId: await openRoom(api, roomRun, probe), notes: [] };
    prefix = await runSteps(api, room, ROOMS[roomRun.room].prefixSteps);
  } catch (error) {
    return { prefixCosts: [], cases: roomRun.cases.map((c) => ({ case: c, error: `the room's prefix failed: ${errorMessage(error)}` })) };
  }
  const cases: RoomCaseResult[] = [];
  let opening = prefix.calls;
  for (const c of roomRun.cases) {
    // the failure becomes this case's `error` result with its message; judgeRoom (run.ts) maps it to a verdict "ERROR" outcome, runRoute prints it with formatOutcome, and exitFor returns EXIT.toolError for any ERROR outcome. Ends if a step failure stops producing an ERROR outcome.
    try {
      const run = await runSteps(api, room, CASE_PLANS[c].steps);
      cases.push({ case: c, run: { calls: [...opening, ...run.calls], replyCosts: run.replyCosts } });
      opening = [];
    } catch (error) {
      cases.push({ case: c, error: errorMessage(error) });
    }
  }
  return { prefixCosts: prefix.replyCosts, cases };
}
