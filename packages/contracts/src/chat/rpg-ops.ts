// The chat data and injected ops the rpg domain consumes. Runtime types (AbortSignal, resolved connections,
// tool wires) stay with their owners; each consumer types its op signature over these shapes.

import type { CharacterId, ChatId, ChatTurnId, ConsentingHostId, MessageId, MessageVariantId, PresetId, RpgGameId, UserId } from "@orb/kit/ids";
import type { MessageRole } from "@orb/kit/message-role";
import type { ChatMembership, Principal } from "#identity";
import type { ProseOverrides } from "#prose-slot";
import type { ChatRpgPointer, RpgGameTemplate, RpgParticipantActor } from "#rpg";
import type { ChatInjection } from "./assemble.ts";
import type { TurnAbortReason } from "./bus.ts";
import type { HandoffCardPair, HandoffHealArgs } from "./handoff-context.ts";

/** The turn-kind axis of a chat turn. */
const TURN_KINDS = ["send", "swipe", "continue", "generate", "impersonate", "auto", "force"] as const;
export type TurnKind = (typeof TURN_KINDS)[number];

/** Model-plane story evidence keeps hidden spans; consumers slice the loaded chronological transcript. */
export interface RpgTurnTranscriptMessage {
  readonly role: MessageRole;
  readonly speakerName: string | null;
  readonly content: string;
  readonly tokens: number;
}

/** The completed turn's captured facts, never re-resolved against a later host or preset. The resolved
 *  connection, the terminal tool calls and the cancellation signal ride beside it in the consumer's own
 *  turn-context type. */
interface RpgTurnFacts {
  /** Continuation replaces its selected variant snapshot; other kinds write a new variant. */
  readonly kind: TurnKind;
  readonly transcript: readonly RpgTurnTranscriptMessage[];
  /** A registry-name collision withheld the folded channel; distinct from an incapable connection. */
  readonly terminalToolsCollided: readonly string[];
  /** The route refused the folded declarations as written (a strict-tool ceiling), so the channel never rode. */
  readonly terminalToolsWithheld: boolean;
  /** The initiator owns cancellation, independently of the frozen host's execution authority. */
  readonly triggeredBy: UserId;
  /** The turn's captured prose view, never a later re-resolve after commit. */
  readonly prose: ProseOverrides;
}

// Nominal by a private member, so no literal, spread or `satisfies` produces one; `orb/room-token-mint` confines
// the mints and refuses a cast.
declare class RoomAdmissionMint {
  private roomAdmission(): void;
}
declare class RoomClaimMint {
  private roomClaim(): void;
}

/** Proof that a membership gate loaded the caller's present seat in `chatId`. Chat mints it; a consumer domain
 *  receives it from {@link GetMembership} and spends it on {@link ClaimChatOp}. */
export interface RoomAdmission extends RoomAdmissionMint {
  readonly chatId: ChatId;
}

/** Proof that `chatId` was claimed. A room write door that a claim must precede takes it. */
export interface RoomClaim extends RoomClaimMint {
  readonly chatId: ChatId;
}

/** CLAIM a chat: the husk-to-real transition. Idempotent, one-way, and a no-op on an already-claimed or vanished
 *  room. The room is the admitted one, so a claim cannot target a room its gate did not load. Call it before your
 *  own canon write, because the claim replays the creation stats over the canon present at claim. */
export type ClaimChatOp = (admission: RoomAdmission) => Promise<RoomClaim>;

/** A present member's role plus the admission a claim spends. */
interface AdmittedMembership extends ChatMembership {
  readonly admission: RoomAdmission;
}

/** The caller's PRESENT role in a chat, or `null` (not a present member, or no such chat; one leak-free answer). */
export type GetMembership = (chatId: ChatId, userId: UserId) => Promise<AdmittedMembership | null>;

/** May `principal` act as the chat's host, as `can(principal, "host", …)` decides over their PRESENT seat? The gate a
 *  restore overlay asks before it writes room state only the host may create: a re-import reaches its room through
 *  the importer's claim on a character, so an ex-host still arrives with a handed-off room's id. `false` for a
 *  non-member and a missing chat alike. */
export type PermitsRoomHost = (principal: Principal, chatId: ChatId) => Promise<boolean>;

/** Merge the healed `metadata.rpg` `{gameId}` pointer into the chat. Chat stores the pointer blind: the truth is the
 *  game row. A detach is {@link DetachRpgPointer}. */
export type SetRpgPointer = (chatId: ChatId, pointer: ChatRpgPointer) => Promise<void>;

/** Drop the chat's `metadata.rpg` pointer: the host's heal of a pointer whose game is gone. An explicit host write, so
 *  it spends the host's admission on the room's claim (D166). */
export type DetachRpgPointer = (admission: RoomAdmission) => Promise<void>;

/** Resolve a chat's PRESENT participants into rpg actor refs plus display name and avatar. */
export type ResolveRpgParticipants = (chatId: ChatId) => Promise<readonly RpgParticipantActor[]>;

/** The selected-lineage canon of a chat sliced to the last `maxTokens` (newest-first fill, oldest-to-newest
 *  order). Room-plane; hidden-class spans stay intact for the model plane. */
export type ResolveCanonWindow = (chatId: ChatId, opts: { readonly maxTokens: number }) => Promise<readonly RpgTurnTranscriptMessage[]>;

/** The BORN-STATE corpus one character's populate round reads: the card's authored prose and the room's OPENING
 *  line. Deliberately not the story window, so a beat that already happened cannot bleed into the born state. */
export interface RpgCardCorpus {
  /** The card's display name, the `targetRef` the round's inventory writes must name. */
  readonly name: string;
  /** The card's authored prose (description, personality, scenario), labeled and joined. Empty sections are omitted. */
  readonly card: string;
  /** The room's OPENING line (the first canon slot's selected body, edits included). `""` when the room has no message. */
  readonly opening: string;
}

/** Resolve one roster character's {@link RpgCardCorpus}. `null` means no such card under the room host, or a
 *  hostless room: the caller refuses the round. */
export type ResolveRpgCardCorpus = (chatId: ChatId, characterId: CharacterId) => Promise<RpgCardCorpus | null>;

/** The text of the latest user message, read for a turn that carries none of its own; `null` before any user message. */
export type GetPendingUserText = (chatId: ChatId) => Promise<string | null>;

/** The call args of a game turn's gather. `pendingUserText` and `respondsToLatestUserTurn` tell it whether this
 *  turn answers a player's dice stamp; `steerIdentity` is chat's resolved `{{user}}`/`{{char}}` pair for the host-authored steering note;
 *  `regenSlotMessageId` is the assistant slot a swipe or reroll regenerates; `prose` is the turn preset's prose
 *  overrides, absent meaning every slot resolves to its shipped default. */
export interface GatherTurnContextArgs<Signal> {
  readonly chatId: ChatId;
  /** The turn's FUNDER, whose chat connection the rpg delivery verdict reads. */
  readonly funderUserId: ConsentingHostId;
  readonly pendingUserText: string | undefined;
  readonly respondsToLatestUserTurn: boolean;
  readonly steerIdentity?: { readonly user: string | undefined; readonly char: string } | undefined;
  readonly regenSlotMessageId?: MessageId | undefined;
  readonly prose?: ProseOverrides | undefined;
  /** The turn's cancel: it ends the delivery verdict's connection resolve. */
  readonly signal: Signal;
}

/** What a game turn's gather contributes, minus the runtime-typed terminal tools. Chat merges `macros` into the
 *  turn's macro values, `injections` into its single injection list and `tools` into the attached tool names,
 *  and learns no rpg type. */
export interface ChatRpgGatherData {
  readonly macros: Readonly<Record<string, string>>;
  readonly injections: readonly ChatInjection[];
  /** `injections` as an AI-to-AI beat should read them, present only when they differ: the note that answers the
   *  player's own dice stamp is left out, because a chained beat answers another character. */
  readonly chainInjections?: readonly ChatInjection[] | undefined;
  readonly tools: readonly string[];
  /** The `{{expr::...}}` activation a game turn contributes: a data-only `rpg` binding shaped as a tree of
   *  scalars, lists and maps. Absent means `{{expr::rpg...}}` renders empty (non-game). */
  readonly celBindings?: Readonly<Record<string, unknown>> | undefined;
  /** The keep-last-X card wire knob (0 = every history card collapses to its stub). */
  readonly cardKeepLastX: number;
}

/** The `forkChat` to rpg clone call args. Carries the fork's id remaps (an entry off the map is dropped) and the
 *  forker's source-room posture, which drives the host-secret strip. */
export interface ForkGameArgs {
  readonly sourceChatId: ChatId;
  readonly newChatId: ChatId;
  /** The fork's slot remap (source `messages.id` to fork id). */
  readonly slotIdMap: ReadonlyMap<MessageId, MessageId>;
  /** The fork's variant remap (source `messageVariants.id` to fork id); a variant with no entry drops its rpg rows. */
  readonly variantIdMap: ReadonlyMap<MessageVariantId, MessageVariantId>;
  /** `readsHidden` is the source-room host verdict: a non-host forker never had host-plane access to the source's
   *  secrets, so the clone strips them. `userId` is the ownership axis for the `gmPresetId` carry gate. */
  readonly forker: { readonly userId: UserId; readonly readsHidden: boolean };
}

/** Clone the source's game onto the fork. A non-game source (or rpg unwired) is a no-op: the fork ships plain, with no pointer. */
export type ForkGameOp = (args: ForkGameArgs) => Promise<void>;

/** RPG's unexecuted contribution to a chat-owned atomic birth batch. `Statement` is the consumer's database
 *  statement handle, which contracts cannot name. */
export interface ChatRpgGameBirthPlan<Statement> {
  readonly gameId: RpgGameId;
  readonly statements: readonly Statement[];
}

/** The draft-time game birth plan: rpg builds its own table statements and minted id, chat folds them into the
 *  room's creation batch. */
export type PlanGameBirthOp<Statement> = (chatId: ChatId, params: RpgGameTemplate) => ChatRpgGameBirthPlan<Statement>;

/** The GM seat holder's FK-derived kind. Chat branches only on the `agent` arm. */
type GmSeatHolderKind = { readonly kind: "human" } | { readonly kind: "agent" };

/** The GM seat holder's kind for the game rooted at this chat, or `null` for a non-game, an AI-narrator seat or a
 *  vanished holder. */
export type ResolveGmSeatHolderKindOp = (chatId: ChatId) => Promise<GmSeatHolderKind | null>;

/** The chat's app-tier PROSE overrides, resolved for the room host. A hostless or stale room resolves `{}`, so
 *  every slot falls to its shipped default. */
export type ResolveChatProseOp = (chatId: ChatId) => Promise<ProseOverrides>;

// The rest of the chat-rpg seam: chat's `ChatRpgOps` and rpg's own ops object both type their members by these, so
// the owner's verb and the consumer's slot name one op. A runtime type (a statement handle, a resolved turn, a tool
// wire) is a type parameter each side fills from its own imports.

/** A completed turn's facts plus the runtime values contracts cannot name: the resolved connection the post-commit
 *  round runs on, the params the turn sent, the folded terminal tool calls and the turn's cancellation signal. A
 *  completed turn's captured inputs are never re-resolved against a later host or preset. */
export interface RpgTurnRuntime<Connection, Ask, ToolCall, Signal> extends RpgTurnFacts {
  readonly connection: Connection;
  /** The turn's question to its route door: the params it sent, its word lists expanded once with the names it stated. */
  readonly ask: Ask;
  /** Null means no usable folded channel; an empty array means it ran and recorded no calls. */
  readonly terminalToolCalls: readonly ToolCall[] | null;
  readonly signal: Signal;
}

/** A game turn's gather contribution plus the TERMINAL tools the contributor mounts on this turn. Chat attaches them
 *  with `tool_choice:"auto"` and never resolves, executes, recurses on or persists them; their calls return to the
 *  contributor on {@link RpgTurnRuntime.terminalToolCalls}, so the model answers in prose and emits structured state
 *  in one completion. Absent or empty means the turn is byte-identical to a tool-less one. */
export interface RpgGatherWithTools<Tool> extends ChatRpgGatherData {
  readonly terminalTools?: readonly Tool[] | undefined;
}

/** Whose persona the room's next turn speaks as: the turn's own voice persona, read by a turn's gather (`undefined`: the
 *  turn has none, so the user's default name stands), or the one the room's preview assembles, read outside a turn. */
export type NextTurnVoice = { readonly kind: "turn"; readonly personaName: string | undefined } | { readonly kind: "preview" };

/** A read outside a turn: the next turn's names as the room's preview assembles them. */
export const NEXT_TURN_PREVIEW: NextTurnVoice = { kind: "preview" };

/** The room's next turn's question to its route door on `connection`, minted before the turn assembles by the rule the
 *  turn applies (its preset, its host's stops, the names it states), for a read that answers for that turn's route.
 *  `Ask` is the runtime's minted question. */
export type ResolveNextTurnAskOp<Connection, Ask> = (chatId: ChatId, voice: NextTurnVoice, connection: Connection) => Promise<Ask>;

/** Post-commit notice that a game birth plan committed with its room. */
export type GameBirthCommittedOp = (chatId: ChatId) => void;

/** The game's GM-voice preset, resolved before preset resolution; `null` means not a game or no override. */
export type ResolvePresetOverrideOp = (chatId: ChatId) => Promise<PresetId | null>;

/** A game turn's gather contribution, or `null` for a non-game chat. `Result` adds the runtime-typed terminal tools. */
export type GatherTurnContextOp<Result extends ChatRpgGatherData, Signal> = (args: GatherTurnContextArgs<Signal>) => Promise<Result | null>;

/** The send path's hook after the user row commits, under the claim the user row took. */
export type RpgUserCommitOp = (claim: RoomClaim, messageId: MessageId) => Promise<void>;

/** Marks a turn that responds to the latest user slot, so only it may consume a queued die. */
export type MarkDicePreRollEligibleOp = (turnId: ChatTurnId) => void;

/** A committed turn's slot and the captured turn the post-commit flush runs on. `Turn` adds the resolved route,
 *  terminal calls and signal to {@link RpgTurnFacts}. */
export interface RpgTurnCompletedParams<Turn extends RpgTurnFacts> {
  /** The claim the turn's verb took on its room: the flush writes the room's game under it. */
  readonly claim: RoomClaim;
  readonly messageId: MessageId;
  readonly variantId: MessageVariantId;
  readonly turnId: ChatTurnId;
  readonly turn: Turn;
}

/** The post-commit flush of a turn's staged writes onto its committed variant. */
export type RpgTurnCompletedOp<Turn extends RpgTurnFacts> = (params: RpgTurnCompletedParams<Turn>) => Promise<void>;

/** Clears a failed turn's staging so it never flushes into its successor. */
export type RpgTurnAbortedOp = (chatId: ChatId, turnId: ChatTurnId, reason: TurnAbortReason) => Promise<void>;

/** Whether the game rooted at this chat withholds the reasoning channel from members. */
export type ResolveReasoningHostOnlyOp = (chatId: ChatId) => Promise<boolean>;

/** The rpg-side statements a host handoff commits in chat's swap batch. `Statement` is the consumer's handle. */
export type HandoffHealStatementsOp<Statement> = (args: HandoffHealArgs) => Promise<readonly Statement[]>;

/** Whether an accepted preset-copy offer would copy this room's GM voice into the nominee's library. */
export type HandoffWouldCopyGmPresetOp = (chatId: ChatId, nomineeUserId: UserId) => Promise<boolean>;

/** The post-swap move of each copied character's tracker rows onto its copy. */
export type HandoffRekeyActorsOp = (admission: RoomAdmission, cardCopies: readonly HandoffCardPair[]) => Promise<void>;
