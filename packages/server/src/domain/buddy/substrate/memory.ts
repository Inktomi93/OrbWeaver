// domain/buddy/substrate/memory — the buddy's memory grid (D55's principles, owner ruling for the buddy): one tier-0
// digest per build, and a consolidation one tier up for every `BUDDY_MEMORY_FAN_OUT` kept children, to
// `BUDDY_MEMORY_MAX_TIER`. Recall walks the grid with the shared `bridgePositions` engine over kept rows only, and
// shows each as a digest arc; it never shows a transcript line.

import { bridgePositions } from "@orb/kit/recall";
import { estimateTokens } from "@orb/kit/tokens";
import type { BuddyLoopEntry, BuddyStepUsage } from "../contract/loop.ts";
import type { BuddyContext } from "../contract/service.ts";
import type { BuddyConnection } from "./connection.ts";
import { usageOf } from "./connection.ts";

/** How many children one consolidation covers. */
export const BUDDY_MEMORY_FAN_OUT = 4;
/** The highest tier a consolidation reaches. */
export const BUDDY_MEMORY_MAX_TIER = 3;

interface Placed {
  readonly tier: number;
  readonly blockIdx: number;
}

/** The tier-0 blocks a memory covers, as `[start, end)`. */
export function spanOf(place: Placed): { readonly start: number; readonly end: number } {
  const width = BUDDY_MEMORY_FAN_OUT ** place.tier;
  return { start: place.blockIdx * width, end: (place.blockIdx + 1) * width };
}

/** The parent a kept memory consolidates into, or `null` at the top tier. */
export function parentOf(place: Placed): Placed | null {
  return place.tier >= BUDDY_MEMORY_MAX_TIER ? null : { tier: place.tier + 1, blockIdx: Math.floor(place.blockIdx / BUDDY_MEMORY_FAN_OUT) };
}

/** The children a parent covers, in order. */
export function childrenOf(parent: Placed): readonly Placed[] {
  return Array.from({ length: BUDDY_MEMORY_FAN_OUT }, (_, index) => ({ tier: parent.tier - 1, blockIdx: parent.blockIdx * BUDDY_MEMORY_FAN_OUT + index }));
}

/** The kept memories recall shows, oldest first, cut from the oldest end to `budgetTokens`. */
export function recalledArcs<M extends Placed & { readonly text: string }>(kept: readonly M[], budgetTokens: number): readonly M[] {
  const byPlace = new Map(kept.map((memory) => [`${String(memory.tier)}:${String(memory.blockIdx)}`, memory]));
  const arcs = bridgePositions(kept, BUDDY_MEMORY_FAN_OUT).flatMap((place) => {
    const memory = byPlace.get(`${String(place.tier)}:${String(place.blockIdx)}`);
    return memory === undefined ? [] : [memory];
  });
  const shown: M[] = [];
  let used = 0;
  for (const arc of arcs.toReversed()) {
    used += estimateTokens(arc.text);
    if (used > budgetTokens) {
      break;
    }
    shown.unshift(arc);
  }
  return shown;
}

const DIGEST_INSTRUCTION =
  "Summarize this piece of work in a few sentences, as a memory you keep of it: what the user wanted, what you made and how it ended. Write only the summary.";
const CONSOLIDATION_INSTRUCTION =
  "These are memories of consecutive pieces of work. Join them into one shorter memory that keeps what matters. Write only the memory.";

/** The text a build's digest is written from: what the user asked and what the buddy answered, in order. */
export function digestSourceOf(record: readonly BuddyLoopEntry[]): string {
  return record
    .flatMap((entry) => {
      if (entry.kind === "user") {
        return [`User: ${entry.text}`];
      }
      return entry.kind === "assistant" && entry.text !== "" ? [`Buddy: ${entry.text}`] : [];
    })
    .join("\n");
}

/** One memory-writing model call: a build's digest, or a consolidation of kept children. The caller charges its usage. */
export async function writeMemoryText(
  ctx: Pick<BuddyContext, "runChatTurn">,
  input: { readonly resolved: BuddyConnection; readonly kind: "digest" | "consolidation"; readonly source: string; readonly signal: AbortSignal },
): Promise<{ readonly text: string; readonly usage: BuddyStepUsage }> {
  const result = await ctx.runChatTurn({
    connection: input.resolved,
    params: {},
    systemPrompt: { static: input.kind === "digest" ? DIGEST_INSTRUCTION : CONSOLIDATION_INSTRUCTION, dynamic: "" },
    signal: input.signal,
    history: [{ role: "user", content: [{ type: "text", text: input.source }] }],
  });
  return { text: result.reply.trim(), usage: usageOf(result) };
}
