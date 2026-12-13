// Shared owner data and injected operations; implementations and authority resolution stay in server domains.
// An op two server domains read keeps its params here beside it (D367).

import type {
  AdmittedFunder,
  AssetId,
  CharacterId,
  ChatId,
  ChatParticipantId,
  ConsentingHostId,
  EmbedGenerationId,
  PresetId,
  UserId,
  WorldEntryId,
} from "@orb/kit/ids";
import type { BlockKey } from "@orb/kit/recall";
import type { IanaTimeZone } from "@orb/kit/time";
import type { Principal } from "#identity";
import type { PromptTemplateMode } from "#imagery";
import type { BindingActor } from "#inference";
import type { UserMacroSpec } from "#preset";
import type { RegexScriptRow } from "#regex";
import type { TagView } from "#tag";
import type { ThemeBackground, ThemeOverride } from "#theme";
import type { DroppedAppendFanEvent, DurableChatBusEvent, LiveOnlyChatBusEvent, PromptTransform, TurnInitiator } from "./bus.ts";
import type { GuidedSteer } from "./metadata.ts";
import type { CharacterRegexSlice } from "./regex-tiers.ts";
import type { HistoryFloorSeq, SeatRenderPolicy } from "./roster.ts";
import type { TurnOutcome } from "./views.ts";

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

declare const viewerVisibilityBrand: unique symbol;

/** ONE human's read-visibility over ONE chat — membership AND the D16 canon floor as a SINGLE value, because
 *  they are one inseparable answer. `historyFloorSeq` is the INCLUSIVE `messages.seq` floor this viewer may
 *  read from (`NO_HISTORY_FLOOR` = 0 = unclamped); it is DERIVED by the one resolver
 *  (`substrate/auth/clamp::resolveHistoryFloorSeq`), never re-computed by the consumer. There is deliberately
 *  no "member: yes" projection without the floor — a consumer that only wants membership still receives the
 *  floor, so "forgot to clamp" is unrepresentable rather than merely discouraged.
 *
 *  Branded, so a hand-built answer does not compile. Only chat's resolver mints one, in a chat-private registry that a
 *  canon read checks by object identity, so a spread copy with a defaulted floor is refused when the read runs. */
export interface ViewerVisibility {
  readonly [viewerVisibilityBrand]: true;
  /** The chat this answer was resolved for. A canon read refuses the answer for any other chat: a host's unclamped,
   *  hidden-reading answer for their own room would otherwise open another room's pre-join and hidden canon. */
  readonly chatId: ChatId;
  readonly historyFloorSeq: HistoryFloorSeq;
  /** The D106 hidden-content verdict for THIS viewer: `true` ⇒ they read hidden-class spans
   *  (`<lie>`/`<ofilter>`) verbatim — the host reveal plane; `false` ⇒ a member, whose canon must be
   *  hidden-stripped before any cross-domain consumer serves the body. Chat's ONE `viewerReadsHidden` home derives
   *  it from the seat. The answer carries no role, so a cross-domain consumer (the plugin realm) can only read the
   *  verdict and never re-derives the host bit itself (Spine-Identity-and-Auth §2c). */
  readonly readsHidden: boolean;
}

/** THE cross-domain viewer-visibility op (the D-ledger read-visibility entry). Any NON-chat domain that must
 *  decide "may this human see this chat's CONTENT" consumes this — never a membership read of its own, and
 *  never a second clamp home (a mirrored floor computation in another domain is the defect class the plugin
 *  fan-out already demonstrated).
 *
 *  `null` = NOT a present member (or no such chat — one leak-free answer, the `GetMembership` posture). `null`
 *  is the sentinel precisely BECAUSE the alternative (`{ member: false, historyFloorSeq: 0 }`) reads as
 *  "no floor in force" to a caller that forgets to test membership first: a floor of 0 means UNCLAMPED, so a
 *  non-member would inherit the widest possible visibility on the exact code path where the check was
 *  skipped. `null` fails CLOSED under `?.` / `if (v === null)` and cannot be misread as a permissive floor.
 *
 *  STANDALONE + principal-free (the `GetMembership`/`ExtractQuiet` precedent — the consumer's own authority
 *  gate runs around it) and compose-wired: `userId` is the VIEWER whose visibility is being resolved and MUST
 *  be a server-resolved identity, never a caller-supplied one (the injected-op caller-gate rule — an op whose
 *  params drop the caller is a latent cross-tenant hole). */
export type ResolveViewerVisibility = (chatId: ChatId, userId: UserId) => Promise<ViewerVisibility | null>;

/** Is the caller a present participant of the chat? */
export type CallerInChatOp = (caller: Principal, chatId: ChatId) => Promise<boolean>;

/** The room picture or prompt preview a caller asks for: its mode and the character it is of, if it names one. */
interface RoomPictureAsk {
  readonly mode: PromptTemplateMode;
  readonly subjectCharacterId: CharacterId | undefined;
}

/** Whose authority a room picture spends, and what of that authority's past pictures the caller may reuse. */
export interface RoomRunAs {
  readonly principal: Principal;
  /** The account the picture spends: the room's consenting host, which the seat check just proved. */
  readonly funder: AdmittedFunder;
  /** The epoch-ms instant a member's history floor opens at: only pictures made at or after it are theirs to reuse.
   *  `null` when the caller reads the room's whole history (the host, or a member with full visibility). */
  readonly reuseFloorAt: number | null;
  /** Whether the picture may join a gallery of the run-as principal's character. `false` for a member while the
   *  host's member-pictures switch is off: the host has withheld its characters, so no member picture lands there. */
  readonly mayJoinGallery: boolean;
}

/** The principal a room picture or prompt preview runs as: the room host (D298). Refuses a caller the room does not
 *  admit and a member's subject that is not a present character seat, with the leak-free not-found, and a member's
 *  portrait or named subject while the host's member-pictures switch is off. */
export type ResolveRoomRunAsOp = (caller: Principal, chatId: ChatId, ask: RoomPictureAsk) => Promise<RoomRunAs>;

/** Is the memory subsystem on for this host? */
export type IsMemoryEnabledOp = (hostUserId: UserId) => Promise<boolean>;

export type ResolveSeatDecosOp = (params: {
  readonly ownerId: UserId;
  readonly characterIds: readonly CharacterId[];
}) => Promise<ReadonlyMap<CharacterId, SeatDeco>>;

/**
 * `requestTurn` — the NON-HUMAN turn seam. PRINCIPAL-FREE by design: it
 * is NOT on `ChatService` and never routed — it is an injected op the composition root hands automation's
 * `trigger_turn` arm and the Tier-2 plugin membrane's `turn.trigger` host-fn. The verb resolves the funding
 * host from the room itself (never a caller-supplied id), gates the initiator's membership, threads the origin
 * onto the reply slot, and runs the turn through the SAME engine path a human send clears — the per-chat turn
 * lock and the cascade-depth cap included. (Automation's own rate gate is the spend wall, and
 * it sits in the arm above this op.)
 */
export interface RequestTurnParams {
  readonly chatId: ChatId;
  /** The non-human origin stamped on the reply slot (`"automation"` | `"plugin"`) — the cascade guard's label
   *  (depth is the lever, not the label). A caller may not pass `"human"` here (see the verb's guard), and
   *  `"import"` names only slots the bulk-import seam wrote, never a requested turn. */
  readonly initiator: Exclude<TurnInitiator, "import">;
  /** The responsible human (D19): the rule AUTHOR / plugin INSTALLER. Owns attribution and abort rights and
   *  must be a PRESENT participant (else a leak-free NOT_FOUND). The room's frozen host funds and runs the
   *  turn. */
  readonly triggeredBy: UserId;
  /** The parent depth + 1. Stamped on the reply slot so the reply's events resolve
   *  their cascade depth; the verb REFUSES a value past `AUTOMATION_DEPTH_HARD_CAP` (the plugin-path belt —
   *  automation's dispatch gate already bounds its own path). */
  readonly automationDepth: number;
  /** Force the speaker; absent ⇒ normal arbitration. */
  readonly speakerCharacterId?: CharacterId | undefined;
  /** A one-turn guided steer (the rendered `guidedTemplate`) placed via GATHER→BUILD, exactly like a human
   *  send's `guided`. */
  readonly guided?: GuidedSteer | undefined;
  /** The binding actor whose own chat binding the turn folds before the funder's (an automation rule's). */
  readonly actor?: BindingActor | undefined;
  /** The clock the turn's time macros read. No viewer drives this turn, so the caller states its ruled zone:
   *  an automation rule's own stamped clock, else UTC. */
  readonly timeZone: IanaTimeZone;
}
export type RequestTurnOp = (params: RequestTurnParams) => Promise<TurnOutcome>;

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

/** `seq: null` has no durable cursor: a live-only event, or a dropped append that still fans (D342). */
export type ChatLivePublish =
  | { readonly seq: number; readonly event: DurableChatBusEvent }
  | { readonly seq: null; readonly event: LiveOnlyChatBusEvent | DroppedAppendFanEvent };

export interface TurnRetrievalEvents {
  readonly onRerankUnavailable: () => void;
  readonly onIndexUnavailable: () => void;
  /** A built-in model the retrieval needs is downloading; the retrieval still waits for it. */
  readonly onModelDownloading?: (() => void) | undefined;
}

/** Register a prompt transform; idempotent by id, so a re-register replaces the prior one. */
export type RegisterPromptTransformOp<Signal> = (transform: PromptTransform<Signal>) => void;

/** Deregister a prompt transform by id; a no-op for an unknown id. */
export type UnregisterPromptTransformOp = (id: string) => void;

/** A user's per-chat read of the chat's authored user macros. */
export type ReadChatUserMacrosOp = (chatId: ChatId) => Promise<readonly UserMacroSpec[]>;

/** The common chat-scoped verb input: the acting principal and the room. */
export interface ChatScopedParams {
  readonly principal: Principal;
  readonly chatId: ChatId;
}

/** One present character seat of a room (`kind='character'`, not departed): the participant row and the card it
 *  seats. A roster preset classifies and re-stamps seats by it; a host handoff offers a subset of them. */
export interface PresentCharacterSeat {
  readonly participantId: ChatParticipantId;
  readonly characterId: CharacterId;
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

/** The room-membership gate: resolves for a participant, throws for anyone else. Chat owns the guard and every
 *  consumer domain takes it as an injected op. */
export type RequireParticipantOp = (principal: Principal, chatId: ChatId) => Promise<void>;

/** The room-host gate, the host twin of {@link RequireParticipantOp}: resolves for the room's host, throws for anyone else. */
export type RequireHostOp = (principal: Principal, chatId: ChatId) => Promise<void>;

/** The room's present host, or `null` for a hostless room. A consumer domain that filters a room's attachments by
 *  owner reads the host through this op, because it reads neither the roster nor `chats`. */
export type ResolveChatHostOp = (chatId: ChatId) => Promise<UserId | null>;

/** Narrow the present host's room-tier rows to what a non-host member of `chatId` may read: the room-tier part of
 *  that member's display read. Nothing while the host withholds their display scripts; otherwise only the enabled
 *  display-pass rows the room's levers apply. The caller has already gated membership and resolved the host. */
export type RoomTierForMemberOp = (chatId: ChatId, hostRows: readonly RegexScriptRow[]) => Promise<RegexScriptRow[]>;
