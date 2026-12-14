// The host-gated roster ops other domains drive by injection (saved rosters, rpg scene seating). The chat
// service implements them and gates each on host authority. Their params stay beside them (D367).

import type {
  BulkImportChatsResult,
  BulkImportInjectionInput,
  BulkImportMessageInput,
  BulkImportSeatKnobs,
  ChatMetadata,
  ChatScopedParams,
  GroupConfig,
  GroupConfigInput,
  ParticipantView,
  PendingGenerationObservationInput,
  SeatKnobs,
} from "@orb/contracts/chat";
import type { ParticipantRoleState, Principal } from "@orb/contracts/identity";
import type { UserMacroValues } from "@orb/contracts/preset";
import type { CharacterId, ChatId, ChatParticipantId, MessageId, PersonaId, UserId } from "@orb/kit/ids";

/** One resolved chat to bulk-import into an existing character. The SUPERSET shape — every field
 *  `export/verbs/export-chat.ts` round-trips out of the db, so an orbweaver export re-imports losslessly
 *  (plain ST is the lossy subset: orb-only fields arrive empty). `importHash` is the per-chat dedup oracle
 *  (`chats.importHash`); `updatedAt` is the ST last-activity (import computes `Math.max(send_dates)`, not
 *  `now`); `parentRef` is the branch parent's source filename (resolved character-wide by the op); per-chat
 *  prose rides in {@link injections} from BOTH arms (an ST `note_prompt` is converted to one row by the ST
 *  mapper), and does NOT round-trip back out through the jsonl leg (export has no unambiguous inverse from a
 *  LIST of injections into ST's single `note_prompt` slot); `isRealConversation` puts the chat in the memory-build
 *  offer's scope. */
export interface BulkImportChatInput {
  readonly title: string;
  readonly importedFrom: string;
  readonly importHash: string;
  /** The whole-file hash a row imported before the content identity carries; the claim lookup tries it after
   *  `importHash`. Absent for a door whose file hash IS its identity (the orb-native chat bundle). */
  readonly fileHash?: string;
  readonly anchorPersonaId: PersonaId | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly parentRef: string | null;
  readonly isRealConversation: boolean;
  readonly messages: readonly BulkImportMessageInput[];
  readonly pendingGenerationObservations?: readonly PendingGenerationObservationInput[];
  /** The ADDITIONAL character seats beyond the run's primary (a GROUP room). Empty/absent ⇒ the founding
   *  roster is host + the one primary character, byte-identically today's ST import. Every id is
   *  ownership-gated exactly like the primary before any row is written. */
  readonly characterIds?: readonly CharacterId[];
  /** Per-seat knobs the founding roster rows are born with — absent/empty ⇒ every seat takes the
   *  column defaults, byte-identically an import without knobs. The live producer is the ST GROUP wave: ST's
   *  `disabled_members` is a per-member MUTE and orb has one too (`chat_participants.disabled`), so the flag
   *  now TRAVELS instead of being reported as lost. A knob for a character the room does not seat is refused
   *  by the write op. */
  readonly seatKnobs?: readonly BulkImportSeatKnobs[];
  /** The room-behavior blob (`chats.metadata`) this chat is born with — the group config a
   *  multi-character room needs to render and generate correctly. Absent ⇒ `metadata` stays NULL, which is
   *  exactly what an ST import writes today. Callers pass an ALREADY-PARSED {@link ChatMetadata}; the column's
   *  `$type` is this same shape, so there is one home and no re-spell. An orb-native bundle instead passes the
   *  RAW carried blob (a portable file is external bytes, never a trusted parsed value) — either way the write
   *  op runs it through the column's OWN `parseChatMetadata` read seam, so there is exactly one validation home
   *  and a corrupt sub-blob heals to its default instead of landing a shape every reader must then guard. */
  readonly metadata?: ChatMetadata | Record<string, unknown>;
  // ── The orb-native fidelity arm. Every field below is ABSENT on the ST jsonl path, and absent means
  // "exactly what an ST import writes today".
  /** `chats.starred`. Absent ⇒ false (the column default). */
  readonly starred?: boolean;
  /** `chats.archived`. Absent ⇒ false (the column default). */
  readonly archived?: boolean;
  /** `chats.everShared`: another human once held a seat in the exported room. Absent ⇒ false. */
  readonly everShared?: boolean;
  /** The portable compaction checkpoint (D25) — the summary text + the seq it covers through. Absent ⇒ null. */
  readonly compactSummary?: string | null;
  readonly compactedAtSeq?: number | null;
  /** The per-chat ChoiceBlock variable flush (`chats.variableValues`) — the CONFIG plane. Absent ⇒ null. Its
   *  runtime sibling (`runtimeVariables`) is DERIVED from the carried per-variant deltas and does not travel. */
  readonly variableValues?: Record<string, string> | null;
  /** The per-chat user-macro input picks (`chats.userMacroValues`). Absent ⇒ null. */
  readonly userMacroValues?: UserMacroValues | null;
  /** The chat's whole prose plane, verbatim — the ONE per-chat prose door. An orb-native bundle supplies its
   *  whole `chat_injections` list; the ST arm supplies the single row it converted `note_prompt` + ST's
   *  recorded placement knobs into. Absent/empty ⇒ none. One list, never a text field beside it: with ST's
   *  placement honored a bare string cannot say where the note goes. */
  readonly injections?: readonly BulkImportInjectionInput[];
}

/** The chat-owned bulk-import write op. Throws `DomainNotFoundError` when the target character is not the importer's.
 *  The importer is a principal because the dedup-skip persona heal writes host-only room state, which it may do
 *  only while the importer may act as that room's host. */
export type BulkImportChatsOp = (args: {
  readonly importer: Principal;
  readonly characterId: CharacterId;
  readonly chats: readonly BulkImportChatInput[];
}) => Promise<BulkImportChatsResult>;

declare const ownerResolved: unique symbol;

/**
 * An owner and one of that owner's characters, as one owner-scoped lookup answered them.
 * @remarks ONE MINT: `resolveOwnedCharacter` in `packages/server/src/domain/import/substrate/owned-character.ts`, which pairs
 * the owner it scoped the lookup by with the id the lookup returned. `orb/no-unsafe-cast` refuses the mark in every
 * other file, so a caller cannot pair a loose owner with a character it never resolved under that owner.
 */
export interface OwnedCharacter {
  readonly ownerId: UserId;
  readonly characterId: CharacterId;
  readonly [ownerResolved]: true;
}

/** Which of these import hashes one of the owner's characters already holds as imported rooms: the identity
 *  {@link BulkImportChatsOp} skips a transcript by. A read: it writes nothing. A character that is not the
 *  owner's holds none. */
export type FindImportedChatHashes = (args: { readonly owned: OwnedCharacter; readonly hashes: readonly string[] }) => Promise<ReadonlySet<string>>;

/** One strike a chat bundle carried, re-linked onto this box's ids. A null `scopedCharacterId` is the shared
 *  bucket. It carries no content hash: the target summarizes the span again, so it matches by its endpoints. */
export interface ImportedMemoryStrike {
  readonly scopedCharacterId: CharacterId | null;
  readonly tier: number;
  readonly messageStartId: MessageId;
  readonly messageEndId: MessageId;
  readonly topicAnchor: string | null;
  readonly createdAt: number;
}

/** The chat-owned write of a restored room's strikes. A re-import reaches its room through the importer's claim on a
 *  character, so the op writes only when `importer` may act as the room's host; a strike the room already holds is
 *  kept as it is, so a repeated restore never doubles one. */
export type ImportMemoryStrikesOp = (args: {
  readonly chatId: ChatId;
  readonly importer: Principal;
  readonly strikes: readonly ImportedMemoryStrike[];
}) => Promise<void>;

/** The participant read model; only the server's captured role representation differs from the wire view. */
export interface ParticipantData extends Omit<ParticipantView, "role"> {
  readonly role: ParticipantRoleState;
}

/** Host-only write of the `chatMetadata.group` sub-blob. */
export interface SetGroupConfigParams extends ChatScopedParams {
  readonly config: GroupConfigInput;
}

/** Add a character to the roster (host-only). */
export interface AddCharacterToChatParams extends ChatScopedParams {
  readonly characterId: CharacterId;
}

/** Re-stamp one AI-driven seat by its `participantId`; `patch` carries only the knobs to change. An empty patch is
 *  a no-op that still returns the current view. */
export interface SetSeatKnobsParams extends ChatScopedParams {
  readonly participantId: ChatParticipantId;
  readonly patch: SeatKnobs;
}

export type SetGroupConfigOp = (params: SetGroupConfigParams) => Promise<GroupConfig>;

export type AddCharacterToChatOp = (params: AddCharacterToChatParams) => Promise<ParticipantData>;

export type SetSeatKnobsOp = (params: SetSeatKnobsParams) => Promise<ParticipantData>;
