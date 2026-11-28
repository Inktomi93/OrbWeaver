// The stream/turn lifecycle store: holds the ghost turn per chat as a discriminated-union state
// machine. Transitions are strict `set(next, true)` replace — a dropped field is a typecheck error.
// Token churn stays isolated: only a component subscribed to that chat's slot re-renders on a delta.
//
// Write ownership: every action here is bus-only (called only from `applyChatBusEvent`) except
// `markStopping` + its guarded `recoverAfterStopFailure`, which the composer's Stop button reaches via
// `data/bus` wrappers for instant feedback and rejected-request recovery, and `releaseHandover`, which the
// transcript also calls once it shows a closed turn's committed row (`chatStream` itself may only be
// imported inside data/bus/ — lint rule `orb/chat-stream-writes-in-bus-only`). The slot does not close there — it
// closes only on the bus's turnAborted (or a race-won turnCompleted).

import type { CharacterId, ChatId, ChatTurnId, MessageId } from "@orb/kit/ids";
import { omitKey } from "@orb/kit/objects";
import { perfMark, perfMeasure } from "#lib";
import type { ChatStreamApi, GhostHandover, RecallState, TurnSlot } from "./chat-stream-types.ts";
import { createGatedStore } from "./create-gated-store.ts";

// Mark names are per-chat so concurrent rooms never cross-measure: beginTurn stamps the start, the
// first delta onto a pending slot measures TTFT, and the terminal events measure end-to-end latency.
const turnStartMark = (chatId: ChatId): string => `turn-begin:${chatId}`;
const ttftMeasure = (chatId: ChatId): string => `turn-ttft:${chatId}`;
const turnLatencyMeasure = (chatId: ChatId): string => `turn-latency:${chatId}`;

/** The per-chat turn slot — one phase at a time, fields per phase (never optional-field soup).
 *
 *  `committedMessageId` (the three LIVE phases): the canon row THIS turn wrote, once its
 *  `messageCommitted` has been seen — null until then. It is the ghost's HANDOVER signal: the seam applies
 *  that event's `view` carrier into the message-list cache (`data/invalidation.ts` applyCanonView), so the
 *  instant this is stamped the canon list already holds the ghost's own bytes and the ghost has nothing
 *  left to show (`use-message-items.ts`). Stamped for an ASSISTANT commit only — the caller's own user row
 *  commits inside the same live slot on a `send`, and standing that down as the turn's output would blank
 *  the ghost for the whole turn. */
interface ChatStreamState {
  readonly turns: Readonly<Record<string, TurnSlot>>;
  /** Absent chat ⇒ idle (memory off / no recall this turn). */
  readonly recalls: Readonly<Record<string, RecallState>>;
}

/** The stable "no turn" slot — frozen so selectors returning it never mint a fresh object per render. */
const IDLE_TURN: TurnSlot = Object.freeze({ phase: "idle" as const });
/** The stable "recalling" state — frozen so the selector returns one reference for the whole window. */
const RECALLING: RecallState = Object.freeze({ phase: "recalling" as const });
/** The stable "downloading" state: recall is waiting out the first download of a built-in model. */
const DOWNLOADING: RecallState = Object.freeze({ phase: "downloading" as const });

const useChatStreamStore = createGatedStore<ChatStreamState>("chat-stream", (): ChatStreamState => ({ turns: {}, recalls: {} }));

/** Is this slot live under a turn other than `turnId`? The first turn holds the ghost until its own terminal. A send
 *  the lock refuses still accepts and aborts, and a `generate` streams beside a send; neither may touch it. */
function heldByAnotherTurn(slot: TurnSlot, turnId: ChatTurnId): boolean {
  return (slot.phase === "pending" || slot.phase === "streaming" || slot.phase === "stopping") && slot.turnId !== turnId;
}

function slotOf(chatId: ChatId): TurnSlot {
  return useChatStreamStore.getState().turns[chatId] ?? IDLE_TURN;
}

function setSlot(chatId: ChatId, next: TurnSlot, action: string): void {
  const turns = { ...useChatStreamStore.getState().turns, [chatId]: next };
  // Replace-mode set — carry `recalls` through untouched so a slot write never drops the recall axis.
  useChatStreamStore.setState({ turns, recalls: useChatStreamStore.getState().recalls }, true, action);
}

/** Write (or, with `next === null`, CLEAR to idle) one chat's recall state, carrying `turns` through untouched
 *  (replace-mode set — a recall write must never drop the turn axis). */
function setRecall(chatId: ChatId, next: RecallState | null, action: string): void {
  const current = useChatStreamStore.getState().recalls;
  const recalls = next === null ? omitKey(current, chatId) : { ...current, [chatId]: next };
  useChatStreamStore.setState({ turns: useChatStreamStore.getState().turns, recalls }, true, action);
}

// ── rAF-batched token accumulation (task #20) ──────────────────────────────────────────────────────
// A streaming turn emits many small `delta` chunks; committing each one straight to the store re-rendered
// the ghost row per chunk (side-eye: 181 commits / ~50 "nested-update" warnings for ONE short turn). Fix:
// buffer the chunks per chat and flush the ACCUMULATED text to the store once per animation frame, so the
// ghost commits at frame cadence, not per token. The buffer is append-in-arrival-order, so the flushed
// text is byte-identical to the per-chunk path — only the commit CADENCE changes, never the bytes/order.
//
// Terminals (complete/abort) and `markStopping` flush the pending buffer for that chat SYNCHRONOUSLY first
// (so no trailing token is dropped and the phase transition lands AFTER the text it followed). In a
// non-browser env (vitest/node — no `requestAnimationFrame`) the scheduler runs the flush SYNCHRONOUSLY,
// preserving the store's synchronous per-delta contract.

interface PendingTokens {
  text: string;
  reasoning: string;
}

const pendingTokensByChat = new Map<ChatId, PendingTokens>();
const scheduledChats = new Set<ChatId>();
let flushScheduled = false;

// Browser flushes share a frame; off-browser callers apply deltas synchronously.
type FrameScheduler = (flush: () => void) => void;
// Read rAF off globalThis via a local all-optional shape (the OrbBusHandle posture): this file rides in
// DOM-less programs too (the node test graph imports it), where a bare `requestAnimationFrame` reference
// does not compile. The runtime value is the real browser rAF when present, undefined under vitest/node.
const maybeRaf = (globalThis as { requestAnimationFrame?: (cb: () => void) => number }).requestAnimationFrame;
const frameScheduler: FrameScheduler =
  maybeRaf !== undefined
    ? (flush): void => {
        maybeRaf(flush);
      }
    : (flush): void => flush();

/** Flush one chat's buffered tokens into its slot (pending→streaming or streaming/stopping append). No-op
 *  if nothing is buffered or the slot is no longer live (a terminal raced in). */
function flushChat(chatId: ChatId): void {
  const pending = pendingTokensByChat.get(chatId);
  if (pending === undefined) {
    return;
  }
  pendingTokensByChat.delete(chatId);
  scheduledChats.delete(chatId);
  const slot = slotOf(chatId);
  if (slot.phase === "pending") {
    setSlot(
      chatId,
      {
        phase: "streaming",
        turnId: slot.turnId,
        intent: slot.intent,
        speakerCharacterId: slot.speakerCharacterId,
        targetMessageId: slot.targetMessageId,
        committedMessageId: slot.committedMessageId,
        text: pending.text,
        reasoning: pending.reasoning,
      },
      "turn/delta",
    );
    return;
  }
  if (slot.phase === "streaming" || slot.phase === "stopping") {
    setSlot(chatId, { ...slot, text: slot.text + pending.text, reasoning: slot.reasoning + pending.reasoning }, "turn/delta");
  }
  // idle/completed/aborted: a terminal raced past — drop the buffered tail (the durable canon stands).
}

function flushAll(): void {
  flushScheduled = false;
  for (const chatId of [...scheduledChats]) {
    flushChat(chatId);
  }
}

/** Buffer a chunk and ensure a flush is scheduled (ONE frame for all chats coalesces a token burst; the
 *  default off-browser scheduler runs it synchronously, preserving the per-delta contract). */
function scheduleDelta(chatId: ChatId, textPart: string, reasoningPart: string): void {
  const pending = pendingTokensByChat.get(chatId) ?? { text: "", reasoning: "" };
  pending.text += textPart;
  pending.reasoning += reasoningPart;
  pendingTokensByChat.set(chatId, pending);
  scheduledChats.add(chatId);
  if (!flushScheduled) {
    flushScheduled = true;
    frameScheduler(flushAll);
  }
}

/** Drain any buffered tokens for `chatId` NOW — called before a terminal/stopping transition so the last
 *  streamed tokens land before the phase change (never dropped, never reordered after the terminal). */
function flushPending(chatId: ChatId): void {
  if (scheduledChats.has(chatId)) {
    flushChat(chatId);
  }
}

type LiveSlot = Extract<TurnSlot, { readonly phase: "pending" | "streaming" | "stopping" }>;

/** The ghost a closing live slot hands over, or null when the turn committed no row for it to wait on. */
function handoverOf(slot: LiveSlot): GhostHandover | null {
  if (slot.committedMessageId === null) {
    return null;
  }
  return {
    committedMessageId: slot.committedMessageId,
    intent: slot.intent,
    targetMessageId: slot.targetMessageId,
    speakerCharacterId: slot.speakerCharacterId,
    text: slot.phase === "pending" ? "" : slot.text,
    reasoning: slot.phase === "pending" ? "" : slot.reasoning,
  };
}

/** The write API — every action but `markStopping` is consumed only by `applyChatBusEvent`. */
// Fire-and-forget notification, not state anyone reads back — homing it as store state would only
// invite a stray selector and a fresh render on every send.
const userMessageCommittedListeners = new Map<ChatId, Set<() => void>>();

/** Subscribe to "a user-role messageCommitted for `chatId` was observed" (fired once per such event).
 *  Returns an unsubscribe the caller must invoke. */
export function subscribeUserMessageCommitted(chatId: ChatId, listener: () => void): () => void {
  const set = userMessageCommittedListeners.get(chatId) ?? new Set<() => void>();
  set.add(listener);
  userMessageCommittedListeners.set(chatId, set);
  return (): void => {
    const current = userMessageCommittedListeners.get(chatId);
    if (current === undefined) {
      return;
    }
    current.delete(listener);
    if (current.size === 0) {
      userMessageCommittedListeners.delete(chatId);
    }
  };
}

export const chatStream: ChatStreamApi = {
  beginTurn: (chatId, turn) => {
    if (heldByAnotherTurn(slotOf(chatId), turn.turnId)) {
      return;
    }
    // Discard any un-flushed buffer from a prior turn on this chat so a rapid begin never inherits stale
    // tokens (a terminal normally drains it first; this closes the begin-races-an-unflushed-frame edge).
    pendingTokensByChat.delete(chatId);
    scheduledChats.delete(chatId);
    perfMark(turnStartMark(chatId));
    setSlot(chatId, { phase: "pending", committedMessageId: null, providerWait: null, ...turn }, "turn/begin");
  },
  closeDeadTurn: (chatId, openTurnIds) => {
    const slot = slotOf(chatId);
    if (isLiveTurnPhase(slot.phase) && "turnId" in slot && !openTurnIds.includes(slot.turnId)) {
      pendingTokensByChat.delete(chatId);
      scheduledChats.delete(chatId);
      setSlot(chatId, IDLE_TURN, "turn/dead");
    }
  },
  appendDelta: (turnId, delta) => {
    const slot = slotOf(delta.chatId);
    if (heldByAnotherTurn(slot, turnId)) {
      return;
    }
    // A delta with no live turn (raced past a terminal event) is dropped — invalidation already
    // refetched the durable canon. TTFT is measured at the FIRST token's ARRIVAL (not the batched flush)
    // so the metric stays honest; the token itself rides the rAF-batched buffer (scheduleDelta).
    if (slot.phase === "pending" && !scheduledChats.has(delta.chatId)) {
      perfMeasure(ttftMeasure(delta.chatId), turnStartMark(delta.chatId));
    }
    if (slot.phase === "pending" || slot.phase === "streaming" || slot.phase === "stopping") {
      scheduleDelta(delta.chatId, delta.kind === "text" ? delta.text : "", delta.kind === "reasoning" ? delta.text : "");
    }
  },
  completeTurn: (chatId, turnId, messageId) => {
    if (heldByAnotherTurn(slotOf(chatId), turnId)) {
      return;
    }
    flushPending(chatId); // land any buffered tail tokens BEFORE the terminal so none are dropped.
    const slot = slotOf(chatId);
    if (slot.phase === "pending" || slot.phase === "streaming" || slot.phase === "stopping") {
      perfMeasure(turnLatencyMeasure(chatId), turnStartMark(chatId));
      setSlot(chatId, { phase: "completed", intent: slot.intent, messageId, handover: handoverOf(slot) }, "turn/complete");
    }
  },
  abortTurn: (chatId, turnId, reason) => {
    if (heldByAnotherTurn(slotOf(chatId), turnId)) {
      return;
    }
    flushPending(chatId); // land any buffered tail tokens BEFORE the terminal.
    const slot = slotOf(chatId);
    if (slot.phase === "pending" || slot.phase === "streaming" || slot.phase === "stopping") {
      perfMeasure(turnLatencyMeasure(chatId), turnStartMark(chatId));
      setSlot(chatId, { phase: "aborted", intent: slot.intent, reason, handover: handoverOf(slot) }, "turn/abort");
    }
  },
  notifyUserMessageCommitted: (chatId) => {
    const set = userMessageCommittedListeners.get(chatId);
    if (set === undefined) {
      return;
    }
    // Snapshot before firing — an unsubscribe inside a listener must not mutate the set mid-iteration.
    for (const listener of [...set]) {
      listener();
    }
  },
  markStopping: (chatId) => {
    flushPending(chatId); // land buffered tokens first so a stop never blanks accumulated text.
    const slot = slotOf(chatId);
    if (slot.phase === "pending") {
      setSlot(
        chatId,
        {
          phase: "stopping",
          turnId: slot.turnId,
          intent: slot.intent,
          speakerCharacterId: slot.speakerCharacterId,
          targetMessageId: slot.targetMessageId,
          committedMessageId: slot.committedMessageId,
          text: "",
          reasoning: "",
        },
        "turn/stopping",
      );
      return "pending";
    }
    if (slot.phase === "streaming") {
      setSlot(chatId, { ...slot, phase: "stopping" }, "turn/stopping");
      return "streaming";
    }
    // idle / stopping / completed / aborted: idempotent no-op (the double-abort guard).
    return null;
  },
  recoverAfterStopFailure: (chatId, previousPhase) => {
    flushPending(chatId);
    const slot = slotOf(chatId);
    if (slot.phase !== "stopping") {
      return;
    }
    if (previousPhase === "streaming" || slot.text !== "" || slot.reasoning !== "") {
      setSlot(chatId, { ...slot, phase: "streaming" }, "turn/stop-failed");
      return;
    }
    setSlot(
      chatId,
      {
        phase: "pending",
        turnId: slot.turnId,
        intent: slot.intent,
        speakerCharacterId: slot.speakerCharacterId,
        targetMessageId: slot.targetMessageId,
        committedMessageId: slot.committedMessageId,
        providerWait: null,
      },
      "turn/stop-failed",
    );
  },
  markCommitted: (chatId, messageId, turnId) => {
    const slot = slotOf(chatId);
    if (turnId !== undefined && heldByAnotherTurn(slot, turnId)) {
      return;
    }
    // Live phases only. A commit with no live slot is somebody else's write (a narrator post, another
    // device's edit) — the canon refetch owns it and there is no ghost to hand over to.
    if (slot.phase !== "pending" && slot.phase !== "streaming" && slot.phase !== "stopping") {
      return;
    }
    if (slot.committedMessageId === messageId) {
      return; // idempotent — a replayed commit must not re-render every ghost subscriber.
    }
    setSlot(chatId, { ...slot, committedMessageId: messageId }, "turn/committed");
  },
  releaseHandover: (chatId, messageId) => {
    const slot = slotOf(chatId);
    if ((slot.phase === "completed" || slot.phase === "aborted") && slot.handover?.committedMessageId === messageId) {
      setSlot(chatId, { ...slot, handover: null }, "turn/handover-released");
    }
  },
  setProviderWait: (chatId, turnId, phase) => {
    const slot = slotOf(chatId);
    // Only the turn's own PENDING slot carries the wait: once a token streams, the reply itself is the progress.
    if (slot.phase !== "pending" || slot.turnId !== turnId) {
      return;
    }
    const providerWait = phase === "started" ? null : phase;
    if (slot.providerWait !== providerWait) {
      setSlot(chatId, { ...slot, providerWait }, "turn/provider-wait");
    }
  },
  setRecallPhase: (chatId, phase, count) => {
    // `recalling` is a stable frozen ref (one reference across the whole window → no churn); `recalled` carries
    // its count (null coalesces to 0 — a surfaced-nothing recall is still a completed recall, "retrieved: 0").
    const next = { recalling: RECALLING, downloading: DOWNLOADING, recalled: { phase: "recalled", count: count ?? 0 } } as const satisfies Record<
      typeof phase,
      RecallState
    >;
    setRecall(chatId, next[phase], "recall/phase");
  },
  resetRecall: (chatId) => {
    if (useChatStreamStore.getState().recalls[chatId] !== undefined) {
      setRecall(chatId, null, "recall/reset");
    }
  },
};

/** The narrow read hook — a component re-renders only when ITS chat's slot changes. */
export function useTurnSlot(chatId: ChatId | null): TurnSlot {
  return useChatStreamStore((s) => (chatId === null ? IDLE_TURN : (s.turns[chatId] ?? IDLE_TURN)));
}

/** Phase-only read for chrome (Stop button, spinner) — token churn never reaches subscribers. */
export function useTurnPhase(chatId: ChatId | null): TurnSlot["phase"] {
  return useChatStreamStore((s) => (chatId === null ? "idle" : (s.turns[chatId] ?? IDLE_TURN).phase));
}

/** The chat's MEMORY-RECALL state for the header brain-icon (#313) — `null` is idle (memory off / no recall
 *  this turn). Its own store axis, so it never re-renders on a token delta and a delta never re-renders it. */
export function useRecallState(chatId: ChatId | null): RecallState | null {
  return useChatStreamStore((s) => (chatId === null ? null : (s.recalls[chatId] ?? null)));
}

/** The live turn's voiced speaker — stable across every token delta (only text/reasoning change per
 *  delta), so this never re-renders on a delta. `null` off-turn or for a narrator/persona-less turn. */
export function useTurnSpeakerCharacterId(chatId: ChatId | null): CharacterId | null {
  return useChatStreamStore((s) => {
    if (chatId === null) {
      return null;
    }
    const slot = s.turns[chatId] ?? IDLE_TURN;
    return slot.phase === "pending" || slot.phase === "streaming" || slot.phase === "stopping" ? slot.speakerCharacterId : null;
  });
}

/** The message id a live SWIPE turn rerolls IN PLACE — the reroll's ghost occupies THIS committed row's
 *  slot (one row throughout, live nav) instead of appending a second row beside the old variant. Only a
 *  `swipe` intent replaces-in-place: `continue` also carries a `targetMessageId` but legitimately extends
 *  its target with a ghost APPENDED after it (the old text stays visible), and send/generate/impersonate
 *  carry none. Stable across every token delta (only text/reasoning change), so reading it never
 *  re-renders the list on a token. `null` off-turn, for a non-swipe intent, or a swipe with no target. */
export function useSwipeTargetMessageId(chatId: ChatId | null): MessageId | null {
  return useChatStreamStore((s) => {
    if (chatId === null) {
      return null;
    }
    const slot = s.turns[chatId] ?? IDLE_TURN;
    if (slot.phase !== "pending" && slot.phase !== "streaming" && slot.phase !== "stopping") {
      return null;
    }
    return slot.intent === "swipe" ? slot.targetMessageId : null;
  });
}

/** The canon row a LIVE turn has already committed — the ghost's HANDOVER signal (see `TurnSlot`): once
 *  the list carries this id, the seam has applied the same commit's `view` into it, so those bytes are on
 *  screen as CANON and the ghost must yield. `null` off-turn or before the commit lands. Stable across
 *  every token delta (only text/reasoning change), so reading it never re-renders the list on a token. */
export function useTurnCommittedMessageId(chatId: ChatId | null): MessageId | null {
  return useChatStreamStore((s) => {
    if (chatId === null) {
      return null;
    }
    const slot = s.turns[chatId] ?? IDLE_TURN;
    return slot.phase === "pending" || slot.phase === "streaming" || slot.phase === "stopping" ? slot.committedMessageId : null;
  });
}

/** A closed turn's ghost still waiting for its committed row to reach the list (see {@link GhostHandover}); null for a
 *  live, idle or released slot. Stable until the slot changes, so reading it never re-renders on a delta. */
export function useHeldGhost(chatId: ChatId | null): GhostHandover | null {
  return useChatStreamStore((s) => {
    const slot = chatId === null ? IDLE_TURN : (s.turns[chatId] ?? IDLE_TURN);
    return slot.phase === "completed" || slot.phase === "aborted" ? slot.handover : null;
  });
}

/** The committed row this turn's ghost streams AFTER rather than in place of: a `continue` target, which stays on screen
 *  as its own row while the extension streams below it. Live or held, so it holds across the slot's close. `null` for a
 *  fresh reply, a swipe (its ghost takes the target's place), or no turn. */
export function useGhostExtendsMessageId(chatId: ChatId | null): MessageId | null {
  return useChatStreamStore((s) => {
    const slot = chatId === null ? IDLE_TURN : (s.turns[chatId] ?? IDLE_TURN);
    if (slot.phase === "idle") {
      return null;
    }
    const placed = slot.phase === "completed" || slot.phase === "aborted" ? slot.handover : slot;
    return placed === null || placed.intent === "swipe" ? null : placed.targetMessageId;
  });
}

/** The committed row a closed turn's held ghost waits for, read outside render; null when nothing is held. */
export function heldGhostMessageId(chatId: ChatId): MessageId | null {
  const slot = slotOf(chatId);
  return slot.phase === "completed" || slot.phase === "aborted" ? (slot.handover?.committedMessageId ?? null) : null;
}

/** The ghost's voiced speaker: the live turn's, or a closed turn's held ghost's (see {@link useHeldGhost}). */
export function useGhostSpeakerCharacterId(chatId: ChatId | null): CharacterId | null {
  const live = useTurnSpeakerCharacterId(chatId);
  const held = useHeldGhost(chatId);
  return live ?? held?.speakerCharacterId ?? null;
}

/** True for pending/streaming/stopping — the render side must agree stopping is still live, or the
 *  ghost row unmounts the instant Stop is clicked. */
export function isLiveTurnPhase(phase: TurnSlot["phase"]): boolean {
  return phase === "pending" || phase === "streaming" || phase === "stopping";
}
