// Pure rules of memory recall: the tiered bridge over a pool of digest positions, the query shape, the `{{memory}}` block format,
// the block identity string, the live-window boundary and which digests a player's strikes leave out. Rows arrive as structural shapes so the rules name no
// domain type.

import type { CharacterId, ChatId, MessageId } from "#ids";

/** The block-level identity of one digest/segment block. `search.corpus` dedupes ranked blocks by this
 *  key, and `memory`'s tiered bridge passes the surviving keys as `MemoryQueryOptions.candidates`.
 *  `scopedCharacterId` carries the egocentric POV: two scoped-group characters can produce digests for
 *  the SAME `(chatId, tier, blockIdx)` from different POVs, so it's part of the key — always a real
 *  branded `CharacterId`, never `''` or null. */
export interface BlockKey {
  readonly chatId: ChatId;
  readonly tier: number;
  readonly blockIdx: number;
  readonly scopedCharacterId: CharacterId;
}

/** What the bridge reads of a stored digest: its grid position and the bucket that produced it. */
export interface BridgeRow {
  readonly tier: number;
  readonly blockIdx: number;
  readonly scopedCharacterId: CharacterId;
}

/** The stable string identity of a block key (the `byKey` map key). */
export function blockKeyStr(k: BlockKey): string {
  return `${k.chatId}|${k.tier}|${k.blockIdx}|${k.scopedCharacterId}`;
}

/** How many tier-0 blocks one tier-`t` digest covers (`fanOutᵗ`) — the one home of the tier-grid span. */
function tierSpan(fanOut: number, tier: number): number {
  return fanOut ** tier;
}

/** The tier-0 blockIdx range a tier-`k` digest at `blockIdx` covers: `[blockIdx·fanOutᵏ, (blockIdx+1)·fanOutᵏ − 1]`.
 *  Tier 0 is the identity range. */
export function tier0RangeOf(fanOut: number, tier: number, blockIdx: number): { readonly startIdx: number; readonly endIdx: number } {
  const span = tierSpan(fanOut, tier);
  return { startIdx: blockIdx * span, endIdx: (blockIdx + 1) * span - 1 };
}

/** Compute the tiered bridge block keys from a recall pool's digests: coarse high-tier digests for the distant
 *  past and fine tier-0 digests for the most recent `fanOut` blocks, so the injected story stays roughly constant
 *  as the chat grows. A tier-0 digest inside a surfaced higher-tier span is never also surfaced.
 *
 *  The pool is a union of buckets and the grid is per bucket: two independently built histories both start at
 *  tier 0 block 0, so `(tier, blockIdx)` names one block per bucket. The walk runs once per bucket and the results
 *  concatenate in first-seen bucket order, each bucket's keys chronological within itself. */
export function computeBridge(scope: { readonly chatId: ChatId }, digests: readonly BridgeRow[], fanOut: number): BlockKey[] {
  const buckets = new Map<CharacterId, BridgeRow[]>();
  for (const d of digests) {
    const rows = buckets.get(d.scopedCharacterId) ?? [];
    rows.push(d);
    buckets.set(d.scopedCharacterId, rows);
  }
  return [...buckets.values()].flatMap((rows) => bucketBridge(scope.chatId, rows, fanOut));
}

/** The coverage walk for one bucket: every row here shares a `scopedCharacterId`. */
function bucketBridge(chatId: ChatId, digests: readonly BridgeRow[], fanOut: number): BlockKey[] {
  const scopeOf = new Map<string, CharacterId>();
  for (const d of digests) {
    scopeOf.set(`${d.tier}:${d.blockIdx}`, d.scopedCharacterId);
  }
  return bridgePositions(digests, fanOut).map((position) => toKey(chatId, scopeOf, position.tier, position.blockIdx));
}

/** A digest's place on the tier grid. */
export interface GridPosition {
  readonly tier: number;
  readonly blockIdx: number;
}

/** The tiered bridge over one history's digest positions, chronological: the highest non-overlapping tiers for the
 *  distant past and the most recent `fanOut` tier-0 blocks verbatim. A tier-0 block inside a surfaced higher-tier span
 *  is never also surfaced, and a gap no digest covers is skipped. */
export function bridgePositions(digests: readonly GridPosition[], fanOut: number): GridPosition[] {
  const present = new Set<string>();
  let maxTier = 0;
  let lastTier0 = -1;
  let firstTier0 = Number.POSITIVE_INFINITY;
  for (const d of digests) {
    present.add(`${d.tier}:${d.blockIdx}`);
    maxTier = Math.max(maxTier, d.tier);
    if (d.tier === 0) {
      lastTier0 = Math.max(lastTier0, d.blockIdx);
      firstTier0 = Math.min(firstTier0, d.blockIdx);
    }
  }
  if (lastTier0 < 0) {
    return []; // no aged-out tier-0 blocks → nothing to bridge
  }

  // The fine zone = the most-recent `fanOut` tier-0 blocks; the coarse zone is everything before it.
  const fineStart = Math.max(0, lastTier0 - fanOut + 1);
  const keys: GridPosition[] = [];

  // Coarse past: greedily cover [firstTier0, fineStart) with the highest non-overlapping tier.
  let p = firstTier0 === Number.POSITIVE_INFINITY ? 0 : firstTier0;
  while (p < fineStart) {
    const t = highestCoveringTier(present, p, { coarseEnd: fineStart, maxTier, fanOut });
    if (t === null) {
      p += 1; // a gap (no digest at any tier covers p) — skip it
      continue;
    }
    const span = tierSpan(fanOut, t);
    keys.push({ tier: t, blockIdx: Math.floor(p / span) });
    p += span;
  }

  // Recent past: the fine tier-0 blocks [fineStart, lastTier0].
  for (let b = fineStart; b <= lastTier0; b += 1) {
    if (present.has(`0:${b}`)) {
      keys.push({ tier: 0, blockIdx: b });
    }
  }
  return keys;
}

/** The highest tier `t` whose digest covers tier-0 position `p` without crossing the fine zone: `p` aligned to
 *  `fanOutᵗ`, the digest present, and the covered span fully inside `[…, coarseEnd)`. `null` ⇒ no digest at any
 *  tier covers `p` (a gap). */
function highestCoveringTier(
  present: ReadonlySet<string>,
  p: number,
  grid: { readonly coarseEnd: number; readonly maxTier: number; readonly fanOut: number },
): number | null {
  for (let t = grid.maxTier; t >= 0; t -= 1) {
    const span = tierSpan(grid.fanOut, t);
    if (p % span !== 0) {
      continue; // not aligned to this tier's grid
    }
    if (p + span > grid.coarseEnd) {
      continue; // the span would spill into the fine zone — too coarse here
    }
    if (present.has(`${t}:${Math.floor(p / span)}`)) {
      return t;
    }
  }
  return null;
}

/** A key carrying the block's own bucket owner, so a union of buckets keys each block to the digest that produced
 *  it. Only `present` positions reach here, so a missing owner is a defect of the walk. */
function toKey(chatId: ChatId, scopeOf: ReadonlyMap<string, CharacterId>, tier: number, blockIdx: number): BlockKey {
  const scopedCharacterId = scopeOf.get(`${tier}:${blockIdx}`);
  if (scopedCharacterId === undefined) {
    throw new Error(`computeBridge: no scope owner for ${tier}:${blockIdx}`);
  }
  return { chatId, tier, blockIdx, scopedCharacterId };
}

/** Format the ordered recalled keys into the `{{memory}}` string: each block's stored distilled `text`, blank-line
 *  separated, in the given order. A key with no row in `byKey` is dropped (a search hit outside the loaded scope),
 *  and so is a blank body. `rendered` is the ordered subset that contributed, which is the recall trace's admitted
 *  set. */
export function formatMemory<K extends BlockKey>(
  orderedKeys: readonly K[],
  byKey: ReadonlyMap<string, { readonly text: string }>,
): { text: string; rendered: readonly K[] } {
  const parts: string[] = [];
  const rendered: K[] = [];
  for (const key of orderedKeys) {
    const row = byKey.get(blockKeyStr(key));
    if (row === undefined) {
      continue;
    }
    const body = row.text.trim();
    if (body.length > 0) {
      parts.push(body);
      rendered.push(key);
    }
  }
  return { text: parts.join("\n\n"), rendered };
}

/** A player's strike as recall matches it. The endpoints are the covered span's first and last message ids.
 *  `scopedCharacterId` records the bucket of the item the host struck (null: the room's shared bucket); it does not
 *  limit what the strike leaves out. */
export interface RecallStrike {
  readonly scopedCharacterId: CharacterId | null;
  readonly tier: number;
  readonly messageStartId: MessageId;
  readonly messageEndId: MessageId;
  readonly contentHash: string;
}

/** A covered span in message seqs, first and last inclusive. */
export interface SeqSpan {
  readonly seqStart: number;
  readonly seqEnd: number;
}

/**
 * A strike's span in seqs: each endpoint at its live message's seq, else at the seq the strike stored for it.
 *
 * @remarks
 * The ids stay the match, since only the host's reorder renumbers seqs and the ids follow it. A stored seq answers
 * for an endpoint whose message is gone: a delete never renumbers, so the struck turns that survive still sit between
 * the two seqs, and a member deleting their own message at a span's edge cannot lift the host's strike. The ends are
 * ordered rather than left inverted and empty, so a span whose ends crossed still covers something.
 */
export function resolveStrikeSpan(stored: SeqSpan, live: { readonly seqStart: number | undefined; readonly seqEnd: number | undefined }): SeqSpan {
  const start = live.seqStart ?? stored.seqStart;
  const end = live.seqEnd ?? stored.seqEnd;
  return { seqStart: Math.min(start, end), seqEnd: Math.max(start, end) };
}

/**
 * Whether re-sequencing the room's live messages from `before` to `after` takes a message out of the strike's span.
 *
 * @remarks
 * A strike stores only its endpoints, so the turns it covers are whatever sits between them by seq. A reorder renumbers
 * live messages, and a move that carries an endpoint past the other end, past a gone endpoint's stored seq, or a
 * struck turn out past an end changes that set: a struck turn would reach memory again. The host's reorder is
 * cosmetic and the strike is a privacy act, so such a move is refused. A move that brings a turn into the span only
 * over-drops, the safe side. `after` maps every message `before` maps.
 */
export function reorderLiftsStrike(
  strike: SeqSpan & Pick<RecallStrike, "messageStartId" | "messageEndId">,
  before: ReadonlyMap<MessageId, number>,
  after: ReadonlyMap<MessageId, number>,
): boolean {
  const spanUnder = (seqs: ReadonlyMap<MessageId, number>): SeqSpan =>
    resolveStrikeSpan(strike, { seqStart: seqs.get(strike.messageStartId), seqEnd: seqs.get(strike.messageEndId) });
  const from = spanUnder(before);
  const to = spanUnder(after);
  for (const [id, seq] of before) {
    const moved = after.get(id) ?? seq;
    if (seq >= from.seqStart && seq <= from.seqEnd && (moved < to.seqStart || moved > to.seqEnd)) {
      return true;
    }
  }
  return false;
}

/** A pooled digest as strike matching reads it: its grid position, bucket, staleness hash and resolved span, as
 *  endpoint ids and as seqs. Both are null when the span cannot be resolved from stored segments and messages. */
export interface StrikeCandidate extends BridgeRow {
  readonly contentHash: string;
  readonly span: { readonly startId: MessageId; readonly endId: MessageId } | null;
  readonly seqSpan: SeqSpan | null;
}

/** A strike with its endpoints resolved to seqs by {@link resolveStrikeSpan}. */
export interface ResolvedStrike extends RecallStrike {
  readonly seqSpan: SeqSpan;
}

/** Which pooled digests a room's strikes leave out: each struck digest with the strike that names it, and each
 *  longer summary retelling a struck span with the strike it retells. */
export interface StrikeMatch<R, S> {
  readonly struck: ReadonlyMap<R, S>;
  readonly coversStruck: ReadonlyMap<R, S>;
}

/**
 * Match strikes to pooled digests.
 *
 * @remarks
 * A STRIKE NAMES A SPAN OF THE STORY, NOT ONE BUCKET'S COPY OF IT. Every bucket digests the same block grid (a scoped
 * bucket only skips blocks its character did not witness), so the group summary and each character's own summary of
 * one scene share tier and endpoints. A strike names every digest, in any bucket, whose tier and span endpoints are
 * the strike's, or whose current hash is the strike's stored hash (the hash is bound to the struck item's bucket and
 * position, so it only re-finds that item). Grid position alone never matches: a re-sliced block at the same
 * position covers different messages.
 *
 * A SUMMARY AT THE STRIKE'S TIER OR ABOVE WHOSE SPAN SHARES A SEQ WITH THE STRIKE'S OWN SPAN RETELLS IT, in any
 * bucket, whether or not a summary of the struck scene is still pooled. The build can drop a scene's summary (a blank
 * re-summary) and keep the longer summary built from it, so overlap is tested against the strike's seqs, never
 * against matched rows. Within one grid, overlap is containment: same-tier blocks are disjoint and arcs hold whole
 * blocks. The grid moves with no write to the strikes (a block size change, a hide shifting every later block, a fork
 * carrying a strike onto the struck turns it copied into a block still open there), and then a summary holding any
 * struck turn retells part of the scene. Such a summary is left out whole, with the unstruck turns it also holds, as
 * is a scoped longer summary over a block its character never witnessed: over-dropping a retelling is the safe side.
 */
export function matchStrikes<R extends StrikeCandidate, S extends ResolvedStrike>(rows: readonly R[], strikes: readonly S[]): StrikeMatch<R, S> {
  const struck = new Map<R, S>();
  const coversStruck = new Map<R, S>();
  if (strikes.length === 0) {
    return { struck, coversStruck };
  }
  for (const row of rows) {
    const strike = strikes.find(
      (s) =>
        s.contentHash === row.contentHash ||
        (s.tier === row.tier && row.span !== null && row.span.startId === s.messageStartId && row.span.endId === s.messageEndId),
    );
    if (strike !== undefined) {
      struck.set(row, strike);
    }
  }
  for (const row of rows) {
    const outer = row.seqSpan;
    if (struck.has(row) || outer === null) {
      continue;
    }
    const retold = strikes.find((s) => row.tier >= s.tier && outer.seqStart <= s.seqSpan.seqEnd && s.seqSpan.seqStart <= outer.seqEnd);
    if (retold !== undefined) {
      coversStruck.set(row, retold);
    }
  }
  return { struck, coversStruck };
}

/**
 * The cutoff meaning the last turn sent the whole history: the seq below which messages are not in the prompt is
 * −∞ when nothing is excluded, so every digest's scene is still in the live window and is dropped.
 */
export const LIVE_WINDOW_FULL_HISTORY_CUTOFF = Number.NEGATIVE_INFINITY;

/**
 * Whether the digest-span endpoint `seq` is still inside this turn's live history window, so the digest drops out
 * of `{{memory}}`. `cutoff` is the seq below which messages are not in the prompt. A seq at the cutoff is still in
 * the window; strictly below has aged out. Which endpoint to test is the caller's rule: a tier above zero is tested
 * on its span end, a tier-0 digest on its span start.
 */
export function inLiveWindow(seq: number, cutoff: number): boolean {
  return seq >= cutoff;
}

/** The resolved recall knobs the query reads. `mode` stays the caller's own literal union. */
export interface RecallKnobs<Mode extends string> {
  readonly mode: Mode;
  readonly keywordMatch: boolean;
  readonly minScore: number;
  readonly retrieveK: number;
  readonly rerankTo: number;
}

/** The recent turns the query is made of: the last `queryWindow` of `recent`, which runs oldest to newest. */
export function recallQueryWindow<T>(recent: readonly T[], queryWindow: number): readonly T[] {
  return recent.slice(Math.max(0, recent.length - queryWindow));
}

/** The recall query options the memory domain hands to digest search. */
export interface RecallQuery<Mode extends string> {
  readonly scope: { readonly chat: ChatId };
  readonly queryText: string;
  readonly scopedCharacterId: CharacterId;
  readonly mode: Mode;
  readonly keywordMatch: boolean;
  readonly minScore: number;
  readonly retrieveK: number;
  readonly rerankTo: number;
}

/** Build the recall query from the already rendered window text: the chat scope, the egocentric bucket and the
 *  resolved knobs. `candidates` is left absent; the bridge restriction is layered on by the caller. */
export function buildRecallQuery<Mode extends string>(
  cfg: RecallKnobs<Mode>,
  scope: { readonly chatId: ChatId; readonly scopedCharacterId: CharacterId },
  queryText: string,
): RecallQuery<Mode> {
  return {
    scope: { chat: scope.chatId },
    queryText,
    scopedCharacterId: scope.scopedCharacterId,
    mode: cfg.mode,
    keywordMatch: cfg.keywordMatch,
    minScore: cfg.minScore,
    retrieveK: cfg.retrieveK,
    rerankTo: cfg.rerankTo,
  };
}
