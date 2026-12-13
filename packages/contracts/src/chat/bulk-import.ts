// @orb/contracts/chat/bulk-import — the chat-OWNED bulk-import op input (Option B; D34). `import` maps its ST
// parse (`ParsedChat`, which stays import-owned) onto these CANONICAL chat shapes and calls `chat`'s
// `createBulkImportChats` op; the chat op learns nothing about SillyTavern. Persona attribution is
// pre-resolved to ids by import (so the op is persona-agnostic). A cross-boundary shape shared by import +
// chat → contracts (D34).
//
// VOCABULARY (vocabulary-map row 41): `BulkImportChatInput.characterIds` is not `.roster`.
// Row 41's word for the founding / seated CHARACTER IDS an import writes is `characterIds`, and
// this is the wire field that carries them. `roster` remains RESERVED for the saved TEMPLATE concept
// (`rosterPreset`, "Rosters" — row 48); the `SeatKnobs` import below still comes from `./roster.ts`, which
// is separate row-44 residue and moves under its own row.

import type { CharacterId, ChatId, MessageId, MessageVariantId, PersonaId, UserId } from "@orb/kit/ids";
import type { VarOp } from "@orb/kit/macro";
// Strip mode: these schemas also read imported files, which can carry keys this release does not declare.
import type { MessageKind } from "@orb/kit/message-author";
import type { MessageRole } from "@orb/kit/message-role";
import { z } from "zod";
import type { Principal } from "#identity";
import type { GenerationUsage } from "../inference/usage.ts";
import { storedGenerationUsageLegSchema } from "../inference/usage.ts";
import type { UserMacroValues } from "../preset/index.ts";
import type { CHAT_INJECTION_POSITIONS } from "./assemble.ts";
import type { VariantMetadata } from "./messages.ts";
import type { ChatMetadata } from "./metadata.ts";
import type { SeatKnobs } from "./roster.ts";
import type { TokenProvenance } from "./token-provenance.ts";

// Normalized completed facts travel by local transcript position, never by private funding or connection ids.
const pendingGenerationObservationInputSchema = z
  .object({
    turnIndex: z.int().nonnegative(),
    ordinal: z.int().nonnegative(),
    sourceMessageIndex: z.int().nonnegative().nullable(),
    sourceVariantIdx: z.int().nonnegative().nullable(),
    leg: storedGenerationUsageLegSchema,
  })
  .strip()
  .superRefine((row, ctx) => {
    if (row.sourceMessageIndex === null && row.sourceVariantIdx !== null) {
      ctx.addIssue({ code: "custom", path: ["sourceVariantIdx"], message: "a source variant requires its message position" });
    }
  });
export type PendingGenerationObservationInput = z.infer<typeof pendingGenerationObservationInputSchema>;

export const pendingGenerationObservationsSchema = z.array(pendingGenerationObservationInputSchema).superRefine((rows, ctx) => {
  const ordinals = new Set<string>();
  const parents = new Map<number, string>();
  for (const [index, row] of rows.entries()) {
    const key = `${row.turnIndex}/${row.ordinal}`;
    const parent = JSON.stringify([row.sourceMessageIndex, row.sourceVariantIdx]);
    if (ordinals.has(key)) {
      ctx.addIssue({ code: "custom", path: [index, "ordinal"], message: "a logical turn cannot repeat an observed ordinal" });
    }
    if (parents.has(row.turnIndex) && parents.get(row.turnIndex) !== parent) {
      ctx.addIssue({ code: "custom", path: [index], message: "a logical turn has one retained source parent" });
    }
    ordinals.add(key);
    parents.set(row.turnIndex, parent);
  }
}) satisfies z.ZodType<PendingGenerationObservationInput[]>;

/** One resolved variant (swipe) row for a bulk-imported message (D26 — the SELECTED variant carries the
 *  rendered content). `idx` is 0-based within the slot's pool; the economics subset is what an ST import
 *  carries (the rest of `message_variants` stays null). */
export interface BulkImportVariantInput {
  readonly idx: number;
  readonly content: string;
  readonly model: string | null;
  readonly provider: string | null;
  readonly tokensOut: number | null;
  readonly tokenProvenance: TokenProvenance;
  readonly reasoning: string | null;
  readonly ttftMs: number | null;
  readonly genStartedAt: number | null;
  readonly genFinishedAt: number | null;
  /** The variant's sidecar as the bundle carries it — the same closed `VariantMetadata` the column stores,
   *  so an import round-trip cannot widen it back into a bag. */
  readonly metadata: VariantMetadata | null;
  /** The variant's INPUT token count. An orb-native bundle carries the recorded usage figure. The ST jsonl
   *  arm supplies it for a `user`/`system` slot: ST has ONE `extra.token_count` — the count of the row's own
   *  TEXT, not an API usage split — so on a non-assistant row it is an inbound count and belongs here, not in
   *  {@link tokensOut}. ("ST carries no inbound count" is a claim about ST's FIELD NAMES, not about what
   *  the value means.) */
  readonly tokensIn?: number | null;
  /** The swipe's runtime-variable ops (`message_variants.variable_delta`), orb-native only. Carrying
   *  the DELTAS is what lets a restore re-derive `chats.runtimeVariables`, which is a cache and therefore
   *  does not travel. Absent ⇒ null (the ST arm's shape). */
  readonly variableDelta?: readonly VarOp[] | null;
  /** Native normalized economics; absent preserves the legacy interchange writer. */
  readonly usage?: GenerationUsage;
}

/** One `chat_injections` row carried by an importing chat. The per-chat prose plane, and this LIST is its ONE
 *  door for BOTH arms — an orb-native bundle carries the whole list verbatim, and the ST arm converts its single
 *  `note_prompt` (plus the `note_depth`/`note_position`/`note_role` knobs ST records beside it) into exactly one
 *  row. A bare string cannot be the door: with ST's placement honored it could not say where the note goes. */
export interface BulkImportInjectionInput {
  readonly position: (typeof CHAT_INJECTION_POSITIONS)[number];
  readonly depth: number;
  readonly role: MessageRole;
  readonly content: string;
  readonly order: number | null;
  readonly createdAt: number;
}

/** One resolved message slot for a bulk-imported chat. Attribution is SLOT-level (D26): the chat op stamps
 *  `authorUserId` (user turns) / `characterId` (assistant turns) itself from the run's owner/character;
 *  `personaId` is pre-resolved by import (the persona the user RP'd as, or null). `selectedIdx` selects the
 *  rendered variant out of `variants`. */
export interface BulkImportMessageInput {
  readonly role: MessageRole;
  readonly createdAt: number;
  readonly personaId: PersonaId | null;
  readonly variants: readonly BulkImportVariantInput[];
  readonly selectedIdx: number;
  /** WHICH roster character voices this assistant slot — the multi-character arm. ABSENT (or null) ⇒ the
   *  run's primary `characterId`, which is byte-identically the ST-import behavior (a single-character
   *  transcript has exactly one voice, and the op stamped it unconditionally before this field existed).
   *  A non-primary id MUST appear in the chat's {@link BulkImportChatInput.characterIds} — the op ownership-gates
   *  every seat, so an unrostered or foreign id is refused, never silently seated. Ignored on a `user` slot
   *  (attribution there is `authorUserId` + `personaId`). */
  readonly characterId?: CharacterId | null;
  /** The slot's DECLARED PURPOSE (`messages.kind`, D129) — carried through the import boundary rather than
   *  re-derived on the far side, because purpose is a per-row fact and every inference for it (role ×
   *  attribution × the room's dial) degrades. ABSENT ⇒ `DEFAULT_MESSAGE_KIND` (`standard`): a plain ST
   *  transcript declares no purpose, and saying so here is the explicit default D217 asks for.
   *
   *  `narrator` ALSO routes attribution: the row is voiced by the room's SYNTHETIC group identity — the
   *  `output:"narrator"` grammar, where one message voices all the seated characters and is authored by the per-room
   *  `__group__<chatId>` character rather than any roster card (`domain/chat/verbs/turn.ts` mints it the same
   *  way for a live narrator round). That id cannot be supplied by the caller — it is keyed by a chatId the
   *  write op mints — so the DECLARATION is what rides, and the op resolves the identity through the SAME
   *  injected minter the turn verb uses. It wins over {@link characterId} when both are set. (This field
   *  replaced a `narrator?: boolean` flag: two spellings of one axis is exactly the overload D129 unwinds,
   *  and the flag could not carry `comment` at all.) Ignored on a `user` slot for attribution purposes. */
  readonly kind?: MessageKind;
}

/** One seat's KNOBS for a bulk-imported room, keyed by the seat it configures. Derived from
 *  {@link SeatKnobs} — the ONE home for what an AI seat's knobs ARE (D80) — rather than re-spelling
 *  `disabled`, so a knob added there travels here without a second vocabulary.
 *
 *  WHY A PARALLEL LIST rather than a richer `roster`: every existing caller states its characters as a flat
 *  `CharacterId[]` and a room's characters are not the same question as a seat's dial. `characterId` may name the
 *  run's PRIMARY as well as an extra roster seat — ST disables members by position, and position 0 is
 *  disable-able like any other. The write op REFUSES a knob naming a character the chat does not seat (the
 *  `assertSeatedSpeakers` posture: an unseatable id is a caller defect, never a silent drop). */
export type BulkImportSeatKnobs = SeatKnobs & { readonly characterId: CharacterId };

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

/** The ids ONE imported chat was written under, index-aligned to the input that produced them. The
 *  orb-native bundle's cross-plane references are POSITIONAL (`messages[i].variants[j]`) precisely BECAUSE
 *  ids are not preserved across a box; this is the remap that turns those positions back into ids, so the
 *  caller can re-link the chat-anchored planes it owns (the rpg campaign) without the chat write op ever
 *  learning what an rpg game is. Alignment IS the contract: `messageIds[i]` is the row written for
 *  `messages[i]`, and `variantIds[i][j]` for `messages[i].variants[j]`. A `null` is a row the write refused
 *  ({@link BulkImportRefusedRow}); a message whose every variant was refused has no slot. */
export interface ImportedChatIdentity {
  readonly chatId: ChatId;
  readonly messageIds: readonly (MessageId | null)[];
  readonly variantIds: readonly (readonly (MessageVariantId | null)[])[];
}

/** One imported variant the write refused because its text is longer than `MESSAGE_TEXT_MAX_CHARS`. The rest of
 *  its chat still lands; a refused selected variant hands the selection to the message's first written one. */
export interface BulkImportRefusedRow {
  /** The chat's `importedFrom` source name. */
  readonly chat: string;
  /** The message's 0-based position in the input transcript. */
  readonly messageIndex: number;
  /** The variant's `idx` within its message. */
  readonly variantIdx: number;
  readonly field: "content" | "reasoning";
  readonly chars: number;
}

/** One input's re-link remap, the {@link ImportedChatIdentity} alignment over the room as it stands now.
 *  `aligned` pairs `messages[i]` with the slot the import wrote for it, and is `null` where that slot or variant
 *  was since deleted. `unproven-origin` is the refusal: the room's surviving slots no longer prove the seq its
 *  import numbered from, so no position can be paired with a row and the caller re-links nothing anchored. */
export type ImportedChatRemap =
  | {
      readonly kind: "aligned";
      readonly chatId: ChatId;
      readonly messageIds: readonly (MessageId | null)[];
      readonly variantIds: readonly (readonly (MessageVariantId | null)[])[];
    }
  | { readonly kind: "unproven-origin"; readonly chatId: ChatId };

/** The tallies `createBulkImportChats` returns for one bulk-import run. `realConversationsWritten` is the
 *  scope an import offers to build memory over. */
export interface BulkImportChatsResult {
  /** The remap resolved for EVERY input, in input order, whether this call wrote it or the scoped import claim
   * found it already present. This is the retry/re-link surface for cross-domain overlays; unlike `written`, it
   * is not a creation tally. */
  readonly remaps: readonly ImportedChatRemap[];
  /** What this run actually WROTE, in input order (a dedup-skipped input contributes nothing). A write that
   *  cannot say what it wrote forces its caller to re-derive the rows by a side-channel lookup: a caller that
   *  attaches to the written room needs its chat id. Cross-domain retry/re-link
   *  callers consume `remaps`, because this creation-only tally is intentionally empty on dedup. */
  readonly written: readonly ImportedChatIdentity[];
  readonly chatsImported: number;
  readonly chatsSkipped: number;
  readonly messagesImported: number;
  readonly variantsImported: number;
  readonly branchesLinked: number;
  /** The `isRealConversation` chats this run WROTE, in input order (a dedup-skipped input contributes none). */
  readonly realConversationsWritten: readonly ChatId[];
  /** How many ALREADY-IMPORTED chats this run back-filled persona attribution onto (the dedup-skip arm's
   *  HEAL). A re-import is idempotent by `importHash`, so a corpus imported before the mapper could resolve
   *  its persona would stay unattributed forever without this: the skip branch now fills the importer's seat's
   *  `activePersonaId` and, while the importer may act as the room's host, the room's `anchorPersonaId` and each
   *  user slot's `personaId`, **only where they are still NULL** — never overwriting a choice the owner made after
   *  the import. Counted per CHAT, and
   *  zero on a run that healed nothing (including every fresh import). */
  readonly chatsPersonaHealed: number;
  /** The variants this run refused as over-long, in input order. Empty when every row landed. */
  readonly refusedRows: readonly BulkImportRefusedRow[];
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
