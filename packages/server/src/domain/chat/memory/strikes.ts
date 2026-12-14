// domain/chat/memory/strikes — the memory view's read and the host's strike and restore, run after the verbs' gates
// (`verbs/memory-strikes.ts`) through `ChatContext.memoryStrikes`.
//
// A STRIKE NAMES A SPAN OF THE STORY. Recall leaves out every bucket's summary of a struck span and every other
// summary holding a struck turn (`matchStrikes` in `packages/kit/src/recall/index.ts`). So the view shows one struck entry per
// span (the item the host struck, else the first listed copy, else the shortest summary still retelling it once the
// scene's own summaries are gone) and marks every other item left out `retellsStruck`; a strike whose stored
// character is null (the shared bucket, or a character since deleted) is carried by the shared copy. A strike on an
// already struck span answers the standing strike; a restore lifts the span for every bucket.
//
// A MEMBER SEES ONLY WHAT THEIR FLOOR ALLOWS. An item is listed to a member with a D16 join floor only when the
// whole span it covers sits at or above that floor (containment, not overlap: a summary that straddles the floor
// retells history the member may not read). An item whose span cannot be resolved is not listed to them, and the
// unmatched-strike list (anchors of scenes that may be below the floor) is withheld. The host is never floored.
//
// STRIKE IDS GO TO THE HOST ONLY. A member may see that an item is struck and its text (it retells turns they can
// read), but only the host restores, so a member's view carries no strike id.
//
// THE STRIKE NAMES WHAT THE HOST READ. The item key carries the digest's content hash; a key whose digest is gone,
// was summarized again, or no longer resolves to its messages is refused `memory_item_stale`, never landed on
// whatever sits at that position now. The strike stores the covered span's endpoint message ids, so a re-summary
// of the same messages stays struck (`chatMemoryStrikes` in `packages/db/src/schema/chat.ts`). The one place a
// strike leaves the prompt is recall (`dropStruck` in `recall/recall.ts`).
//
// A MEMBER'S DELETE NEVER LIFTS A STRIKE. Every writer stores the endpoints' seqs beside their ids, and the host's
// reorder re-stamps them; an endpoint whose message is gone resolves to its stored seq (`resolveStrikeSpan` in
// `packages/kit/src/recall/index.ts`), so the struck turns that survive stay inside the span. A delete at the tail
// frees its seq for the next append, which the span then covers too: over-dropping is the safe side.
//
// A HOST'S REORDER NEVER LIFTS A STRIKE. A strike covers whatever sits between its endpoints by seq, so a move that
// carries an endpoint past the other end (live or gone) or a struck turn out past an end would return struck turns to
// memory. The strike is a privacy act and the reorder is cosmetic, so `moveMessage` refuses such a move
// (`reorderLiftsStrike` in `packages/kit/src/recall/index.ts`); the host restores the strike first to make it.
//
// A FORK RE-KEYS EACH STRIKE ONTO EVERY FORK POSITION ITS SPAN OVERLAPS. The fork slices its own grid from its first
// copied ingestible message, so under a history floor its blocks cut the story at other seqs than the room's. A strike
// of tier k lands on every complete tier-k position of the fork (tier-0 blocks, and the arcs `tier0RangeOf` builds from
// them) whose seq span shares a seq with the strike's span; a strike that overlaps no fork position (wholly below the
// floor, or wholly past the fork point) is not carried. Tiers do not cross: a fork arc holding a re-keyed block is left
// out by `matchStrikes`'s overlap rule. The one position still open at the fork (a partial last block, or an arc
// missing a child) has no end message yet, so the strike lands there on just the struck turns the fork copied into it;
// the block that later closes around them holds that span and is left out by the same rule. This holds whatever
// shortens the copied tail: a fork point, rows hidden from the prompt, or a verbatim window under the block size.
// The grid uses the forker's memory config, since the forker hosts the fork.
// When several strikes land on one position, the one whose whole span the fork copied wins, else the oldest: the winner's
// anchor and hash then still name a scene the fork holds. The content hash carries, so an unmoved scene's summary reads
// as unchanged since the strike.
//
// A GRID THAT MOVES IN PLACE RE-KEYS NOTHING. A block size change or a hide re-slices a room's blocks with no write to
// its strikes; `matchStrikes` leaves out every summary holding a struck turn, so the strike still holds, and the first
// listed of the lowest tier carries it in the view.
//
// A FORKER NEVER READS AN ANCHOR THAT RETELLS TURNS BELOW THEIR FLOOR. A carried strike whose span the fork did not copy
// whole keeps no topic anchor: the forker hosts the fork and reads its unmatched list, so the anchor would retell turns
// their floor withheld.

import type { HandoffCardPair, MemoryItemKey, MemoryItemStrikeView, MemoryItemView, MemoryView, UnmatchedStrikeView } from "@orb/contracts/chat";
import { NO_HISTORY_FLOOR } from "@orb/contracts/chat";
import type { BatchStmt } from "@orb/db/query";
import type { CharacterId, ChatId, MessageId, UserId } from "@orb/kit/ids";
import type { ResolvedStrike, StrikeMatch } from "@orb/kit/recall";
import { matchStrikes, reorderLiftsStrike, tier0RangeOf } from "@orb/kit/recall";
import type { ChatContext, MemoryStrikeOps } from "#src/domain/chat/contract/context.ts";
import { CHAT_OP_CODES, ChatOperationError } from "#src/domain/chat/contract/errors.ts";
import { loadParticipants } from "#src/domain/chat/persistence/participants-read.ts";
import { loadMaxMessageSeq } from "#src/domain/chat/persistence/queries.ts";
import { loadPresentHostUserId } from "#src/domain/chat/persistence/reactions.ts";
import { classifyParticipant } from "#src/domain/chat/substrate/participant-actor.ts";
import { memoryOffReason, memoryViewStatus } from "../substrate/memory-view.ts";
import { resolveCfg } from "./constants.ts";
import { sliceBlocks } from "./generate/substrate/transcript.ts";
import { loadIngestSlotIds } from "./persistence/queries.ts";
import type { StoredMemoryStrike } from "./persistence/strikes.ts";
import {
  deleteSpanStrikes,
  findSpanStrike,
  IMPORTED_STRIKE_HASH,
  insertMemoryStrike,
  insertMemoryStrikesStatement,
  loadDigestAt,
  loadRecentWindowStart,
  loadResolvedStrikes,
  loadRoomDigests,
  loadSpeakersOf,
  resolveDigestSpans,
  restampMemoryStrikesStatement,
} from "./persistence/strikes.ts";

/** The bucket every speaker recalls, as the turn resolves it (`gatherMemory`): the room's synthetic group character,
 *  else its first seated character. Null in a room with no character seated. */
async function resolveSharedBucket(ctx: ChatContext, chatId: ChatId, hostUserId: UserId): Promise<CharacterId | null> {
  const groupId = (await ctx.findSyntheticGroupCharacter({ ownerId: hostUserId, chatId }))?.characterId;
  if (groupId !== undefined) {
    return groupId;
  }
  const seats = await loadParticipants(ctx.db, chatId);
  for (const seat of seats) {
    const actor = classifyParticipant(seat);
    if (actor?.kind === "character") {
      return actor.characterId;
    }
  }
  return null;
}

function spanKey(strike: Pick<StoredMemoryStrike, "tier" | "messageStartId" | "messageEndId">): string {
  return `${strike.tier}:${strike.messageStartId}:${strike.messageEndId}`;
}

type Strike = StoredMemoryStrike & ResolvedStrike;
interface Carried {
  readonly strike: Strike;
  readonly own: boolean;
}
interface CarrierRow {
  readonly scopedCharacterId: CharacterId;
  readonly tier: number;
}

// Per struck span, the listed summary of the scene itself: the copy in the bucket the host struck, else the first.
function ownCarriers<R extends CarrierRow>(visible: readonly R[], struck: ReadonlyMap<R, Strike>, sharedBucket: CharacterId | null): Map<string, R> {
  const own = new Map<string, R>();
  for (const d of visible) {
    const strike = struck.get(d);
    if (strike === undefined) {
      continue;
    }
    const struckBucket = strike.scopedCharacterId ?? sharedBucket;
    const current = own.get(spanKey(strike));
    if (current === undefined || (current.scopedCharacterId !== struckBucket && d.scopedCharacterId === struckBucket)) {
      own.set(spanKey(strike), d);
    }
  }
  return own;
}

// Per struck span with no listed summary of its own, the shortest listed summary still retelling it.
function retellingCarriers<R extends CarrierRow>(visible: readonly R[], covers: ReadonlyMap<R, Strike>, own: ReadonlyMap<string, R>): Map<string, R> {
  const retelling = new Map<string, R>();
  for (const d of visible) {
    const strike = covers.get(d);
    if (strike === undefined || own.has(spanKey(strike))) {
      continue;
    }
    const current = retelling.get(spanKey(strike));
    if (current === undefined || d.tier < current.tier) {
      retelling.set(spanKey(strike), d);
    }
  }
  return retelling;
}

// One listed entry carries each struck span, so the host can see and restore every strike leaving something out:
// the scene's own summary when one is listed, else, once the build dropped them, a longer summary retelling it.
function spanCarriers<R extends CarrierRow>(visible: readonly R[], match: StrikeMatch<R, Strike>, sharedBucket: CharacterId | null): Map<R, Carried> {
  const own = ownCarriers(visible, match.struck, sharedBucket);
  const carried = new Map<R, Carried>();
  for (const d of own.values()) {
    const strike = match.struck.get(d);
    if (strike !== undefined) {
      carried.set(d, { strike, own: true });
    }
  }
  for (const d of retellingCarriers(visible, match.coversStruck, own).values()) {
    const strike = match.coversStruck.get(d);
    if (strike !== undefined) {
      carried.set(d, { strike, own: false });
    }
  }
  return carried;
}

// A strike carried by a longer summary always reads as changed: the scene's own summary it was made on is gone.
function strikeView(carried: Carried, contentHash: string, isHost: boolean): MemoryItemStrikeView {
  const { strike } = carried;
  return {
    strikeId: isHost ? strike.id : null,
    changedSinceStrike: !carried.own || (strike.contentHash !== IMPORTED_STRIKE_HASH && strike.contentHash !== contentHash),
  };
}

// One entry per struck span that leaves nothing stored out.
function unmatchedSpans(strikes: readonly Strike[], match: StrikeMatch<unknown, Strike>, isHost: boolean): UnmatchedStrikeView[] {
  const matched = new Set([...match.struck.values(), ...match.coversStruck.values()].map(spanKey));
  const out = new Map<string, UnmatchedStrikeView>();
  for (const s of strikes) {
    const key = spanKey(s);
    if (!(matched.has(key) || out.has(key))) {
      out.set(key, { strikeId: isHost ? s.id : null, scopedCharacterId: s.scopedCharacterId, topicAnchor: s.topicAnchor });
    }
  }
  return [...out.values()];
}

export async function buildMemoryView(ctx: ChatContext, args: Parameters<MemoryStrikeOps["view"]>[0]): Promise<MemoryView> {
  const { chatId, floor, isHost } = args;
  const floored = floor !== NO_HISTORY_FLOOR;
  // The turn obeys the present host's switch; a room between hosts runs no turn, so it reads as the host's off.
  const hostUserId = await loadPresentHostUserId(ctx.db, chatId);
  const appModeOff = resolveCfg(ctx.readMemoryDefaults()).mode === "off";
  const cfg = hostUserId === null ? null : resolveCfg(await ctx.resolveMemoryConfig(hostUserId));
  const off = memoryOffReason({ appModeOff, hostEnabled: cfg !== null && cfg.mode !== "off" });
  if (off !== null || hostUserId === null || cfg === null) {
    return { status: { kind: "off", reason: off ?? "host-off" }, items: [], unmatchedStrikes: [], recentWindowStartsAt: null };
  }
  const [stored, strikes, sharedBucket, maxSeq, windowStart] = await Promise.all([
    loadRoomDigests(ctx.db, chatId),
    loadResolvedStrikes(ctx.db, chatId),
    resolveSharedBucket(ctx, chatId, hostUserId),
    loadMaxMessageSeq(ctx.db, chatId),
    loadRecentWindowStart(ctx.db, chatId),
  ]);
  const resolved = await resolveDigestSpans(ctx.db, chatId, stored, cfg.fanOut);
  const visible = floored ? resolved.filter((d) => d.seqSpan !== null && d.seqSpan.seqStart >= floor) : resolved;
  // Matched over every stored item, so a strike on a scene below the member's floor never reads as unmatched.
  const match = matchStrikes(resolved, strikes);
  const carrier = spanCarriers(visible, match, sharedBucket);
  const speakers = await loadSpeakersOf(
    ctx.db,
    visible.map((d) => d.id),
  );
  const items = visible.map((d): MemoryItemView => {
    const carried = carrier.get(d);
    return {
      key: { tier: d.tier, blockIdx: d.blockIdx, scopedCharacterId: d.scopedCharacterId, contentHash: d.contentHash },
      bucket: d.scopedCharacterId === sharedBucket ? "shared" : "scoped",
      topicAnchor: d.topicAnchor,
      text: d.text,
      keywords: [...d.keywords],
      speakers: speakers.get(d.id) ?? [],
      strike: carried === undefined ? null : strikeView(carried, d.contentHash, isHost),
      retellsStruck: carried === undefined && (match.struck.has(d) || match.coversStruck.has(d)),
    };
  });
  return {
    status: memoryViewStatus({
      maxSeq,
      verbatimWindow: cfg.verbatimWindow,
      blockSize: cfg.blockSize,
      storedItems: resolved.length,
      listedItems: items.length,
    }),
    items,
    unmatchedStrikes: floored ? [] : unmatchedSpans(strikes, match, isHost),
    // A boundary below the member's floor means everything they may read was in the reply's window.
    recentWindowStartsAt: windowStart === null || windowStart.seq < floor ? null : windowStart.id,
  };
}

function stale(chatId: ChatId): ChatOperationError {
  return new ChatOperationError(CHAT_OP_CODES.memoryItemStale, `chat ${chatId}: the remembered item has changed since it was read`);
}

export async function writeMemoryStrike(
  ctx: ChatContext,
  args: { readonly chatId: ChatId; readonly hostUserId: UserId; readonly item: MemoryItemKey },
): Promise<boolean> {
  const { chatId, hostUserId, item } = args;
  const digest = await loadDigestAt(ctx.db, chatId, item);
  if (digest === undefined || digest.contentHash !== item.contentHash) {
    throw stale(chatId);
  }
  const cfg = resolveCfg(await ctx.resolveMemoryConfig(hostUserId));
  const [resolved] = await resolveDigestSpans(ctx.db, chatId, [digest], cfg.fanOut);
  if (resolved === undefined || resolved.span === null || resolved.seqSpan === null) {
    throw stale(chatId);
  }
  const span = { tier: digest.tier, messageStartId: resolved.span.startId, messageEndId: resolved.span.endId };
  const standing = await findSpanStrike(ctx.db, chatId, span);
  if (standing !== undefined) {
    return false;
  }
  const sharedBucket = await resolveSharedBucket(ctx, chatId, hostUserId);
  const row = {
    ...span,
    ...resolved.seqSpan,
    scopedCharacterId: digest.scopedCharacterId === sharedBucket ? null : digest.scopedCharacterId,
    id: ctx.newMemoryStrikeId(),
    chatId,
    contentHash: digest.contentHash,
    topicAnchor: digest.topicAnchor,
    createdAt: ctx.now(),
  };
  if (await insertMemoryStrike(ctx.db, row)) {
    return true;
  }
  // The insert yielded to a strike that landed after the read; a concurrent restore between the two statements
  // is the one way it is gone again, and the item then reads as changed under the host.
  const kept = await findSpanStrike(ctx.db, chatId, span);
  if (kept === undefined) {
    throw stale(chatId);
  }
  return false;
}

export async function restoreMemoryStrike(ctx: ChatContext, args: Parameters<MemoryStrikeOps["restore"]>[0]): Promise<boolean> {
  return await deleteSpanStrikes(ctx.db, args.chatId, args.strikeId);
}

export async function reorderLiftsRoomStrike(ctx: ChatContext, args: Parameters<MemoryStrikeOps["reorderLiftsStrike"]>[0]): Promise<boolean> {
  const strikes = await loadResolvedStrikes(ctx.db, args.chatId);
  return strikes.some((strike) => reorderLiftsStrike(strike, args.before, args.after));
}

/** A copied ingestible message: its id in the fork, and its seq (a fork keeps every copied seq). */
interface ForkSlot {
  readonly id: MessageId;
  readonly seq: number;
}

/** One position of the fork's grid at a tier, by the copied messages at its two ends. */
interface ForkPosition {
  readonly first: ForkSlot;
  readonly last: ForkSlot;
}

/** The fork's grid at one tier: its complete positions, then the copied messages of the one position still open. */
interface ForkTier {
  readonly complete: readonly ForkPosition[];
  readonly open: readonly ForkSlot[];
}

// The first position missing a block (a partial last block, or an arc missing a child) is the open one: every copied
// message from its first block on.
function forkTier(copied: readonly ForkSlot[], cfg: { readonly blockSize: number; readonly fanOut: number }, tier: number): ForkTier {
  const blocks = sliceBlocks(copied, cfg.blockSize);
  const complete: ForkPosition[] = [];
  for (let blockIdx = 0; ; blockIdx += 1) {
    const range = tier0RangeOf(cfg.fanOut, tier, blockIdx);
    const first = blocks[range.startIdx]?.rows.at(0);
    const last = blocks[range.endIdx]?.rows.at(-1);
    if (first === undefined || last === undefined) {
      return { complete, open: copied.slice(range.startIdx * cfg.blockSize) };
    }
    complete.push({ first, last });
  }
}

// The open position's struck turns: the strike lands on just those, and the block that closes around them contains
// them (`matchStrikes`).
function openPosition(open: readonly ForkSlot[], span: { readonly seqStart: number; readonly seqEnd: number }): ForkPosition | null {
  const struck = open.filter((slot) => slot.seq >= span.seqStart && slot.seq <= span.seqEnd);
  const first = struck.at(0);
  const last = struck.at(-1);
  return first === undefined || last === undefined ? null : { first, last };
}

interface CarriedStrike {
  readonly strike: StoredMemoryStrike;
  readonly tier: number;
  readonly position: ForkPosition;
  readonly whole: boolean;
}

// One carried strike per fork position, from the room's strikes oldest first.
function carryStrikes(strikes: readonly Strike[], copiedWhole: (strike: Strike) => boolean, tierAt: (tier: number) => ForkTier): CarriedStrike[] {
  const carried = new Map<string, CarriedStrike>();
  for (const strike of strikes) {
    const span = strike.seqSpan;
    const whole = copiedWhole(strike);
    const grid = tierAt(strike.tier);
    const overlapped = grid.complete.filter((position) => position.first.seq <= span.seqEnd && position.last.seq >= span.seqStart);
    const open = openPosition(grid.open, span);
    for (const position of open === null ? overlapped : [...overlapped, open]) {
      const key = spanKey({ tier: strike.tier, messageStartId: position.first.id, messageEndId: position.last.id });
      const current = carried.get(key);
      // Strikes arrive oldest first, so only a strike the fork copied whole displaces one it did not.
      if (current === undefined || (whole && !current.whole)) {
        carried.set(key, { strike, tier: strike.tier, position, whole });
      }
    }
  }
  return [...carried.values()];
}

export async function forkMemoryStrikes(ctx: ChatContext, args: Parameters<MemoryStrikeOps["forkStrikes"]>[0]): Promise<BatchStmt[]> {
  const { sourceChatId, slotIdMap } = args;
  const strikes = await loadResolvedStrikes(ctx.db, sourceChatId);
  if (strikes.length === 0) {
    return [];
  }
  const [cfg, ingest] = await Promise.all([
    ctx.resolveMemoryConfig(args.hostUserId).then(resolveCfg),
    loadMaxMessageSeq(ctx.db, sourceChatId).then((maxSeq) => loadIngestSlotIds(ctx.db, sourceChatId, maxSeq)),
  ]);
  const copied = ingest.flatMap((slot): ForkSlot[] => {
    const id = slotIdMap.get(slot.id);
    return id === undefined ? [] : [{ id, seq: slot.seq }];
  });
  const tiers = new Map<number, ForkTier>();
  const tierAt = (tier: number): ForkTier => {
    const grid = tiers.getOrInsertComputed(tier, () => forkTier(copied, cfg, tier));
    return grid;
  };
  const carried = carryStrikes(strikes, (strike) => slotIdMap.has(strike.messageStartId) && slotIdMap.has(strike.messageEndId), tierAt);
  const rows = carried.map(({ strike, tier, position, whole }) => ({
    id: ctx.newMemoryStrikeId(),
    chatId: args.newChatId,
    scopedCharacterId: strike.scopedCharacterId !== null && args.seatedCharacterIds.has(strike.scopedCharacterId) ? strike.scopedCharacterId : null,
    tier,
    messageStartId: position.first.id,
    messageEndId: position.last.id,
    seqStart: position.first.seq,
    seqEnd: position.last.seq,
    contentHash: strike.contentHash,
    topicAnchor: whole ? strike.topicAnchor : null,
    createdAt: args.createdAt,
  }));
  return rows.length === 0 ? [] : [insertMemoryStrikesStatement(ctx.db, rows)];
}

export function restampStrikesForHandoff(ctx: ChatContext, chatId: ChatId, pairs: readonly HandoffCardPair[]): BatchStmt[] {
  return pairs.map((c) => restampMemoryStrikesStatement(ctx.db, chatId, c.sourceCharacterId, c.characterId));
}
