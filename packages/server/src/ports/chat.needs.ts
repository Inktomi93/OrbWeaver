// The retained parent a generation-observation session records under.

import type { ProseOverrides } from "@orb/contracts";
import type {
  CharacterRegexSlice,
  ChatInjection,
  ChatRpgGatherData,
  SeatRenderPolicy,
  TeachingIdentity,
  TeachingKnobs,
  VisibleRoomRef,
} from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import type { RegexScriptRow } from "@orb/contracts/regex";
import type { TagView } from "@orb/contracts/tag";
import type { ThemeBackground, ThemeOverride } from "@orb/contracts/theme";
import type {
  AssetId,
  CharacterId,
  ChatId,
  ChatTurnId,
  ConsentingHostId,
  EmbedGenerationId,
  MessageId,
  MessageVariantId,
  PresetId,
  UserId,
  WorldEntryId,
} from "@orb/kit/ids";
import type { BlockKey } from "@orb/kit/recall";

/** A retained source fences late responses; absent source ids mean the room itself is the parent. */
export interface GenerationObservationParent {
  readonly chatId: ChatId;
  readonly turnId: ChatTurnId;
  readonly sourceMessageId: MessageId | null;
  readonly sourceVariantId: MessageVariantId | null;
}

/** Opens a retained observation sink for an admitted host-door call. `Callback` is the provider's report callback,
 *  a runtime type contracts cannot name. */
export type BeginGenerationObservationOp<Callback> = (parent: GenerationObservationParent) => Callback;

/** Does the invite's minter still hold the authority to mint a signup invite: enabled, and a global admin? */
export type SignupMinterCheckOp = (minterUserId: UserId) => Promise<boolean>;

// The per-seat card-derived decoration a roster projection needs, resolved from ONE character read (the
//  render policy, the raw theme + background overrides, and the card name/avatar) — replaces
//  four separate reads of the same `characters` row per participant. `card` is null for a human/agent
//  seat, no resolvable host, or a gone/mid-delete card.
// The render policy and its source come from `resolveSeatRenderPolicy`, never from two separate reads.
interface SeatDeco extends SeatRenderPolicy {
  /** The raw, unmerged per-character theme override; null for a card-less seat. Chat never reads the themes
   *  table — the override/global/default cascade is a client concern. */
  readonly themeOverride: ThemeOverride | null;
  /** The raw, unmerged per-character carried BACKGROUND source (the `themeOverride` twin); null for a
   *  card-less seat. The true-solo takeover + cascade are a client concern (the app-shell resolver). */
  readonly backgroundOverride: ThemeBackground | null;
  /** The card's display name + avatar; null for a human/agent seat, no host, or a gone card. */
  readonly card: { readonly name: string; readonly avatarAssetId: AssetId | null } | null;
}

/** Accepted tag identities resolved under the card owner's authority. The member-card read exposes
 * identities only to that owner and clamps guests to names. */
export type ResolveCharacterTagsOp = (params: {
  readonly ownerId: UserId;
  readonly characterId: CharacterId;
}) => Promise<readonly Pick<TagView, "id" | "name">[]>;

/** Resolves a roster member's full card-derived decoration in ONE read. `characterId: null` (a human/agent
 *  seat) or `ownerId: null` (no consenting host) yields the bare global floor + a null card — fail-closed; the
 *  second answers `no-host` as its render source. */
export type ResolveSeatDecoOp = (params: { readonly ownerId: UserId | null; readonly characterId: CharacterId | null }) => Promise<SeatDeco>;

export type ResolveSeatDecosOp = (params: {
  readonly ownerId: UserId;
  readonly characterIds: readonly CharacterId[];
}) => Promise<ReadonlyMap<CharacterId, SeatDeco>>;

/** memory's digest write payload → `embeddings.store`. `contentHash` is the staleness/collapse key;
 *  `key.scopedCharacterId` is always a real CharacterId (the synthetic group-as-character bucket, or a seated
 *  character, never a sentinel/null).
 */
export interface MemoryDigestInput {
  /** The room host whose encoder embeds the digest; the write spends that account, so it takes the consent proof. */
  readonly ownerId: ConsentingHostId;
  readonly model: string;
  readonly key: BlockKey;
  readonly text: string;
  readonly contentHash: string;
  readonly topicAnchor: string;
  readonly keywords: readonly string[];
  readonly isGroup: boolean;
  readonly speakerCharacterIds: readonly CharacterId[];
}
/** memory's verbatim-segment CHUNK write payload → `embeddings.storeSegments`. `(chatId, blockIdx, chunkIdx)`
 *  is the upsert key; segments are shared per chat, not scope-keyed. One chunk covers the whole block in the
 *  overwhelming majority of cases — a block too big for the embed model's window becomes N chunks rather than
 *  one truncated row, each carrying the honest span of the messages its text contains. */
export interface StoreSegmentParams {
  /** The room host whose encoder embeds the chunk; the write spends that account, so it takes the consent proof. */
  readonly ownerId: ConsentingHostId;
  readonly model: string;
  readonly generationId: EmbedGenerationId;
  readonly generationEpoch: number;
  readonly chatId: ChatId;
  readonly blockIdx: number;
  readonly chunkIdx: number;
  readonly seqStart: number;
  readonly seqEnd: number;
  readonly text: string;
  readonly contentHash: string;
}

/** Which scopes to dereference for one turn. Every field is already caller-gated. */
interface ResolveRegexSourcesArgs {
  /** The turn's frozen `runAsUserId`, the host. Gates the global, preset and character slices. */
  readonly ownerId: UserId;
  /** The chat's resolved active preset, or null when the system default prompt config stood in. */
  readonly presetId: PresetId | null;
  /** The present characters, in roster order. */
  readonly characterIds: readonly CharacterId[];
  /** The room, or null for a read outside any room (its chat slice is then empty). */
  readonly chatId: ChatId | null;
}

/** The four resolved slices, each ordered by its junction position. The consumer unions and dedupes them. */
interface ResolvedRegexSources {
  readonly hostGlobal: readonly RegexScriptRow[];
  readonly preset: readonly RegexScriptRow[];
  /** Per seat, in roster order: each seated character is its own tier. */
  readonly character: readonly CharacterRegexSlice[];
  readonly chat: readonly RegexScriptRow[];
}

export type ResolveRegexSources = (args: ResolveRegexSourcesArgs) => Promise<ResolvedRegexSources>;

/** One enabled entry of a world book attached to the room, as the turn's lore pool expands it. `metadata` stays raw:
 *  the pool's resolvers read it. */
export interface HostChatBookEntry {
  readonly id: WorldEntryId;
  readonly title: string;
  readonly content: string;
  readonly enabled: boolean;
  readonly priority: number;
  readonly keys: unknown;
  readonly ignoreBudget: boolean;
  readonly metadata: unknown;
}

/** The enabled entries of the books attached to the room that its host owns (D64): the room-scope arm of the turn's
 *  lore pool. world-info implements it over the same read the room's book rack lists, so the rack and the prompt never
 *  disagree about which books the room applies. */
export type LoadHostChatBookEntries = (args: { readonly chatId: ChatId; readonly hostUserId: UserId }) => Promise<readonly HostChatBookEntry[]>;

/** The one input a teaching contribution reasons from, assembled once per turn and handed to every contribution.
 *  `runAsUserId` is the turn's frozen host. */
export interface TeachingContext {
  readonly chatId: ChatId;
  readonly runAsUserId: UserId;
  readonly knobs: TeachingKnobs;
  /** Whether this turn writes a reply. False for the composer fill, which writes into the composer, so a contribution
   *  whose tool's output joins the reply offers nothing then. */
  readonly writesReply: boolean;
  /** The turn preset's composed prose overrides. Required, so a contribution cannot emit different bytes than
   *  another contributor resolving the same slot, which would defeat the double-teach collapse on content. */
  readonly prose: ProseOverrides;
  /** The names a host override's `{{user}}`/`{{char}}` bind to. Required for the same byte-identity reason as `prose`. */
  readonly identity: TeachingIdentity;
  /** This turn's rpg gather, or `null` for a non-game chat or unwired rpg, so a contribution can see what the game
   *  already teaches. It is the same object chat's own contribution projects. */
  readonly rpgGather: ChatRpgGatherData | null;
}

/** What one contribution contributes to a turn. Teach and attach travel together, so the two cannot drift apart. */
export interface TeachingCollection {
  readonly injections: readonly ChatInjection[];
  /** Registry tool names to attach to this turn; an unknown name throws at the tool-use registry. Empty means
   *  the turn is byte-identical to a tool-less one. */
  readonly toolNames: readonly string[];
}

/** One domain's entry in the per-turn teaching collection (D145): registered at the composition root and collected
 *  in `order` (ascending, ties by registration). */
export interface TeachingContribution {
  readonly order: number;
  readonly collect: (tctx: TeachingContext) => Promise<TeachingCollection>;
}

/**
 * The injected reverse-roster filter: of these CANDIDATE rooms, the ones this caller may see.
 *
 * It takes candidates rather than answering "every room this user is in": the candidates are the rooms an
 * attachment already points at, so the op filters a bounded set instead of enumerating a library. Rooms
 * come back NEWEST-FIRST (`chats.updatedAt` DESC, id breaking the tie) — a name sort is not available
 * (the server does not know the names) and recency is the order the user already reads their rooms in.
 */
export type ResolveVisibleRoomsOp = (principal: Principal, chatIds: readonly ChatId[]) => Promise<readonly VisibleRoomRef[]>;
