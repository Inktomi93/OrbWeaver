// domain/chat/assembly/history-budget — the SHAPE fit-pass.
//
// Hard-cap safety net for stateless completion runners (vLLM / OpenRouter / custom-openai) where WE
// build the prompt and the backend won't protect us: vLLM 400s on overflow, OpenRouter silently
// middle-out-compresses by default. Reserves system prompt + output budget, then drops the OLDEST turns
// until the conversation fits, ALWAYS keeping the most recent turn. NOT compaction (that is the graceful
// agent-sdk-only layer above this).
//
// This is the FINAL SHAPE step, applied by the engine AFTER shape() returns (it needs the runner's
// resolved system-prompt token count + output reserve + window, known only post-BUILD/per-runner). The
// §8 cache breakpoint is an OFFSET-FROM-END, so a front-drop here preserves it structurally — no
// retagging needed. Token counting via the kit estimator (advisory; truth is provider `usage`).

import type { ContextLimit } from "@orb/contracts/chat";
import type { FactSource } from "@orb/contracts/inference";
import { materializeOutputReserve } from "@orb/contracts/preset";
import type { MessageId } from "@orb/kit/ids";
import { estimateTokens, windowInputRoom } from "@orb/kit/tokens";
import type { SquashRow } from "./role-squash.ts";

interface HistoryBudget {
  /** The model's trustworthy TOTAL context window in tokens. Undefined when unknown (custom-openai's
   *  placeholder) — then only `softMaxTokens` can impose a ceiling. */
  readonly windowTokens?: number | undefined;
  /** The most input the model accepts, where a tier stated it. It already excludes the reply on a
   *  vendor that states the pair, so it is NOT reduced by the reserve again. Undefined ⇒ the window less the
   *  reserve alone. */
  readonly maxInputTokens?: number | undefined;
  /** User's `maxContextTokens` working-set cap. Lowers the ceiling. */
  readonly softMaxTokens?: number | undefined;
  /** Tokens reserved for the completion — MUST mirror the runner's effective `max_tokens`. */
  readonly reserveOutputTokens: number;
  /** Tokens the assembled system prompt (static + dynamic) will occupy. */
  readonly systemTokens: number;
}

interface FitResult {
  readonly history: SquashRow[];
  /** How many oldest turns were dropped (0 = fit as-is / no ceiling). For logging + trace. */
  readonly droppedCount: number;
  /** The id of the earliest-KEPT turn — the "last message inside context" boundary a client can render a
   *  divider at. `null` when nothing was dropped, or the fit-pass never ran, or no kept turn carries an
   *  id (a hand-built/preview call with bare `{role,content}` rows). */
  readonly earliestKeptMessageId: MessageId | null;
  /** The kept history's estimated token cost (message content + per-message overhead) — the "N used" the
   *  preview budget renders. Zero when there is no history. */
  readonly usedTokens: number;
  /** The room the fit packs system + history into, the number it trims at: the hard window's input room (the stated
   *  input cap when there is one, else the window less the output reserve) after the estimator discount, or the soft
   *  cap less the reserve, whichever is smaller. `null` when neither is finite (no trustworthy ceiling ⇒ no trim). */
  readonly ceilingTokens: number | null;
}

// Per-message wire overhead: the role markers the estimator doesn't see.
const PER_MESSAGE_OVERHEAD = 4;

// The estimated tokens system + history may occupy. The model window is HARD (the server 400s or drops the oldest
// kept rows past it) and the estimator's error is proportional, so the window's input room — the stated input cap,
// else what the output reserve leaves (the reserve being an exact `max_tokens`) — is discounted by `safeTokenWindow`.
// A stated input cap already excludes the reply on a vendor that states the pair, so the reserve is not subtracted
// from it twice. The soft cap is the user's own working-set knob, measured in the same estimate the preview shows,
// so it is taken as stated. A non-finite window (a preview with no resolved capability) is no hard window at all.
function hardWindowOf(budget: HistoryBudget): number | undefined {
  return budget.windowTokens !== undefined && Number.isFinite(budget.windowTokens) ? budget.windowTokens : undefined;
}

function hardRoomOf(budget: HistoryBudget): number {
  const window = hardWindowOf(budget);
  return window === undefined ? Number.POSITIVE_INFINITY : windowInputRoom(window, budget.reserveOutputTokens, budget.maxInputTokens);
}

function softRoomOf(budget: HistoryBudget): number {
  return budget.softMaxTokens === undefined ? Number.POSITIVE_INFINITY : budget.softMaxTokens - budget.reserveOutputTokens;
}

function inputRoom(budget: HistoryBudget): number {
  return Math.min(hardRoomOf(budget), softRoomOf(budget));
}

/** Which limit the fit's room comes from — the model window or the preset cap, whichever leaves less room — or
 *  `null` when neither bounds the context. What the Preview bar and the divider explain the room against; a window
 *  carries `windowSource`, the source that won it. */
export function contextLimitOf(budget: HistoryBudget, windowSource: FactSource | null): ContextLimit | null {
  const window = hardWindowOf(budget);
  if (window !== undefined && hardRoomOf(budget) <= softRoomOf(budget)) {
    return { kind: "window", tokens: window, source: windowSource };
  }
  return budget.softMaxTokens === undefined ? null : { kind: "cap", tokens: budget.softMaxTokens };
}

// The reported room never drops below one token: `0` is the wire's "unbounded", and a reserve that eats the whole
// window is the opposite.
function reportedRoom(room: number): number {
  return Math.max(1, room);
}

/** The whole context the fit allows — its system + history room plus the output reserve — or `null` when no
 *  window or soft cap bounds it. The ceiling every "used plus reserve" comparison reads, so the managed-compaction
 *  triggers and the fit agree on where the context is full. */
export function fitCeilingTokens(budget: HistoryBudget): number | null {
  const room = inputRoom(budget);
  return Number.isFinite(room) ? reportedRoom(room) + budget.reserveOutputTokens : null;
}

/** The most the history can cost and still fit beside the system prompt: what a row that rides alone must stay under.
 *  Infinite when no window or soft cap bounds the context. */
export function historyRoomTokens(budget: HistoryBudget): number {
  return inputRoom(budget) - budget.systemTokens;
}

// The trim chunk as a fraction of `ceiling − reserveOutputTokens`, before the hard window's estimator discount:
//  a larger chunk moves the cut, and so breaks the cached prefix, less often.
//
//  The prompt cache is an exact prefix, so a fit that drops one row per turn rewrites the whole kept
//  history every turn. The cut snaps to a grid of chunks counted from the history's start instead, so
//  consecutive turns pick the same cut until growth crosses the next boundary. The grid is derived from the rows
//  and the budget alone, because the fit is stateless. The room excludes the system prompt: its dynamic half
//  changes per turn, and a chunk that changes size moves every boundary. A module constant, not config: no
//  user or deployment varies it.
const HISTORY_TRIM_CHUNK_FRACTION = 0.1;

// The chunk the cut snaps to. Stable per chat: it reads only the ceiling and the output reserve.
function trimChunkTokens(ceiling: number, reserveOutputTokens: number): number {
  return Math.max(1, Math.round(HISTORY_TRIM_CHUNK_FRACTION * (ceiling - reserveOutputTokens)));
}

// The first row at or after `minimalCut` that starts on a chunk boundary, where a row's start is the summed cost
// of every row before it. Every row this drops beyond the minimal cut starts inside that cut's chunk.
function chunkAlignedCut(history: readonly SquashRow[], minimalCut: number, chunk: number): number {
  let start = history.slice(0, minimalCut).reduce((sum, turn) => sum + historyTurnTokens(turn), 0);
  const boundary = Math.ceil(start / chunk) * chunk;
  let cut = minimalCut;
  for (const turn of history.slice(minimalCut)) {
    if (start >= boundary) {
      break;
    }
    start += historyTurnTokens(turn);
    cut += 1;
  }
  return cut;
}

/** What ONE history row costs the fit: its estimated content tokens plus the per-message wire overhead, plus what its
 *  attachments cost (`substrate/attachment-cost.ts`), which no text count sees. The one cost rule; the marker re-head
 *  after a trim (`substrate/wire-history` fitWireHistory) prices with it too. */
export function historyTurnTokens(turn: {
  readonly content: string;
  readonly extraTokens?: number;
  readonly passageTokens?: number;
  readonly attachmentTokens?: number;
}): number {
  return (turn.passageTokens ?? estimateTokens(turn.content)) + PER_MESSAGE_OVERHEAD + (turn.extraTokens ?? 0) + (turn.attachmentTokens ?? 0);
}

/** Build the `HistoryBudget` from the resolved knobs — the ONE fit-budget derivation the engine turn AND the
 *  previewFit read, so the boundary can't drift between them. `windowTokens` = the model's TOTAL window;
 *  `maxInputTokens` = its stated input cap (`maxInputTokensOf`), undefined when no tier stated one;
 *  `maxContextTokens` = the user's soft cap (undefined ⇒ the window is the ceiling); the reserve is
 *  materialized from `maxOutputTokens` and held under `outputCeiling`, the model's stated `output.maxTokens.max`
 *  (undefined when no model resolved or the cap is a guess), because the wire clamps `max_tokens` to a stated cap; `systemTokens` = the
 *  assembled system-prompt cost. */
export function buildHistoryBudget(args: {
  readonly windowTokens: number;
  readonly maxInputTokens: number | undefined;
  readonly maxContextTokens: number | undefined;
  readonly maxOutputTokens: number | undefined;
  readonly systemTokens: number;
  readonly outputCeiling: number | undefined;
}): HistoryBudget {
  const reserve = materializeOutputReserve(args.maxOutputTokens);
  return {
    windowTokens: args.windowTokens,
    maxInputTokens: args.maxInputTokens,
    softMaxTokens: args.maxContextTokens,
    reserveOutputTokens: args.outputCeiling === undefined ? reserve : Math.min(reserve, args.outputCeiling),
    systemTokens: args.systemTokens,
  };
}

/**
 * Trim `history` (oldest-first) so that `system + history + reservedOutput` fits the effective context
 * ceiling. The ceiling is the smaller of the model window and the user's soft cap; when neither is known
 * the history is returned untouched (we never trim blind). A trim snaps its cut forward to the next chunk
 * boundary ({@link HISTORY_TRIM_CHUNK_FRACTION}): every row it drops beyond the minimal fit starts inside the
 * minimal cut's chunk. The IRREDUCIBLE TAIL — the newest id-bearing turn and everything after it — is
 * always kept, even when it alone exceeds the budget (the caller may warn, but we never silently drop the
 * user's current turn). Trailing id-less rows are shape synthetics
 * (continuation/group nudge, depth-0 injections) riding the turn they follow: anchoring the guarantee on
 * the newest ROW instead would, under a blown budget, keep only the nudge and drop the real message —
 * and leave the preview's boundary unnameable (no kept row carries an id).
 */
export function fitHistoryToWindow(history: readonly SquashRow[], budget: HistoryBudget): FitResult {
  const ceiling = Math.min(hardWindowOf(budget) ?? Number.POSITIVE_INFINITY, budget.softMaxTokens ?? Number.POSITIVE_INFINITY);
  const room = inputRoom(budget);
  const cost = historyTurnTokens;
  // No trustworthy ceiling → don't trim (e.g. custom-openai with no knob set). Still report the full cost so
  // a preview shows honest usage even when nothing can be dropped.
  if (!Number.isFinite(ceiling)) {
    return {
      history: [...history],
      droppedCount: 0,
      earliestKeptMessageId: null,
      usedTokens: history.reduce((sum, t) => sum + cost(t), 0),
      ceilingTokens: null,
    };
  }

  const promptBudget = room - budget.systemTokens;

  // The irreducible-tail anchor: the newest id-bearing turn (falling back to the newest row when no row
  // carries an id — hand-built histories keep the old newest-row guarantee).
  let irreducibleFrom = history.length - 1;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]?.messageId !== undefined) {
      irreducibleFrom = i;
      break;
    }
  }

  // Walk newest→oldest. Rows at/after the anchor are always kept regardless of budget (irreducible).
  let used = 0;
  let keepFrom = history.length; // index of the oldest KEPT turn
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    if (turn === undefined) {
      continue;
    }
    const next = used + cost(turn);
    if (next > promptBudget && i < irreducibleFrom) {
      break;
    }
    used = next;
    keepFrom = i;
  }

  if (keepFrom === 0) {
    return { history: [...history], droppedCount: 0, earliestKeptMessageId: null, usedTokens: used, ceilingTokens: reportedRoom(room) };
  }
  // The irreducible tail still wins over the grid: the cut never passes the newest id-bearing turn.
  const cut = Math.min(chunkAlignedCut(history, keepFrom, trimChunkTokens(ceiling, budget.reserveOutputTokens)), irreducibleFrom);
  const kept = history.slice(cut);
  return {
    history: kept,
    droppedCount: cut,
    earliestKeptMessageId: kept.find((t) => t.messageId !== undefined)?.messageId ?? null,
    usedTokens: kept.reduce((sum, t) => sum + cost(t), 0),
    ceilingTokens: reportedRoom(room),
  };
}
