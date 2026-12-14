// domain/chat/verbs/read — the chat read surface (listings, single-chat reads, dry-run prompt previews,
// resumable stream-ring reads). Pure reads: no canon mutation, no bus emit. Every chatId surface is
// membership-gated through the one `requireParticipant` chokepoint; listings are pure membership; the
// lineage/fork walks gate per-ancestor independently (a fork grants no parent membership).
//
// The dry-run previews (`previewAssembly`, `getShapeTrace`, `previewActionTemplates`) build the assemble ctx
// + render through the injected assembly ops (`ctx.assembly`) and return the BUILD product for inspection — no turn
// runs, nothing persists. Each gates at `requireHost` (matrix `host`): a RENDERED preview resolves the roster's
// cards at FULL fidelity, so a plain member reading one bypasses the D22 `memberCardVisibility` clamp —
// `main_prompt` renders `character.systemPrompt` (+ every co-speaker's), `post_history` the
// postHistoryInstructions, `char_description`/`scenario`/`dialogue_examples` the card text, and the `persona`
// marker another human's persona description.
// The member-gated read on this path builds NO rendered bytes: `previewContextFit` returns only the boundary id +
// budget numbers off a ctx it never serializes. Its gather still runs memory and databank retrieval on the host's
// encoder, so every preview refuses a host outside the room's consent set, a disabled host like a departed one.
//
// Deps not on `ChatContext`: `loadParticipantViews` resolves the roster read-model; `resolveConnection`
// resolves the model the previews need; `resolveForeignInputs` is the foreign half of the assemble ctx.

import { setImmediate as yieldToLoop } from "node:timers/promises";
import type {
  ActionTemplatesPreview,
  AssembleCharacter,
  AssembleContext,
  AssembledPrompt,
  AssemblePersona,
  AssemblyPreview,
  ChatInjection,
  ChatLibraryLens,
  ChatMetadata,
  ChatReasoningPart,
  ChatSeatPortrait,
  ContextFitAnswer,
  ContextFitPreview,
  ContextFitUnbound,
  DurableChatBusEvent,
  EffectiveRegexView,
  GroupConfig,
  HistoryPage,
  JoinHistoryVisibility,
  MemberCardView,
  MemberCardVisibility,
  MessageVariantSummary,
  MessageView,
  NextTurnVoice,
  RegexDisplayEntry,
  RenderPolicy,
  ResolveNextTurnAskOp,
  RoomInput,
  RoomSendAvailability,
  ShapeTrace,
  TeachingIdentity,
  TeachingKnobs,
  TurnKind,
  VariantWireView,
} from "@orb/contracts/chat";
import {
  buildIdentityNameContext,
  CHAT_LIST_MAX_LIMIT,
  CHAT_MESSAGE_LIST_MAX_LIMIT,
  DEFAULT_GROUP_CONFIG,
  NO_HISTORY_FLOOR,
  REGEX_VIEWER_SOURCE,
  resolveHostDisplayScripts,
  resolveNarratorRenderPolicy,
  TURN_HOST_UNAVAILABLE_OP_CODE,
} from "@orb/contracts/chat";
import { CRED_REVOKED_REASONS, REVOKED_KEY_CAUSES } from "@orb/contracts/credentials";
import type { ParticipantRoleState } from "@orb/contracts/identity";
import type { FactSource, GenerationRead, UnavailableCause } from "@orb/contracts/inference";
import { maxInputTokensOf, outputCeilingOf, reasoningReplayOf, roleLevelFor, turnsLevelFor } from "@orb/contracts/inference";
import type { GuidedActionKind, PromptConfig, TemplateDefId, UserIntent, UserMacroSpec } from "@orb/contracts/preset";
import {
  DEFAULT_FORMAT_STRINGS,
  DEFAULT_GUIDED_ACTIONS,
  DEFAULT_NAMES_BEHAVIOR,
  DEFAULT_PROMPT_CONFIG,
  GUIDED_ACTION_KINDS,
  TEMPLATE_DEFS,
} from "@orb/contracts/preset";
import type { ProseOverrides } from "@orb/contracts/prose";
import { isPresetProseSlotId, resolveProseText } from "@orb/contracts/prose";
import { isRpgEngaged } from "@orb/contracts/rpg";
import type { Db } from "@orb/db";
import type { ChatSendAsk, ChatTurnAsk, Resolved, TurnAsk, TurnRoute, TurnSystemRows } from "@orb/inference";
import { BREAKERS_AS_WRITTEN, chatTurnAsk, generationReadOf, NO_TOOLS, resolveCarryReasoning, turnAttachmentVerdict, turnRouteOf } from "@orb/inference";
import { projectBodyForPreview } from "@orb/kit/content";
import type { CharacterId, ChatId, ConsentingHostId, MessageId, ModelId, PersonaId, PresetId, UserId } from "@orb/kit/ids";
import { isAssistantPrefill } from "@orb/kit/injection";
import type { MacroRegistry, RowMacroNameContext } from "@orb/kit/macro";
import { globalMacroRegistry, resolveRowMacros } from "@orb/kit/macro";
import { NO_SEATS } from "@orb/kit/message-author";
import { DEFAULT_PERSONA_NAME } from "@orb/kit/persona";
import type { IanaTimeZone } from "@orb/kit/time";
import type { TokenCountMechanism } from "@orb/kit/tokens";
import { estimateTokens } from "@orb/kit/tokens";
import { getLog } from "#foundation/observability";
import { isWindowGuessed } from "#primitives/inference";
import { captureParticipantRole } from "#primitives/role-data";
import type { ParticipantData } from "#src/ports/chat.ts";
import type { ChatAssemblyOps } from "../assembly/ops.ts";
import type { MacroRenderEnv, TurnUserMacros } from "../contract/assembly-macros.ts";
import type { ChatContext, ChatServiceDeps, LoadParticipantViewsBatchOp, LoadParticipantViewsOp } from "../contract/context.ts";
import { ChatHostWithoutConsentError, ChatNotFoundError } from "../contract/errors.ts";
import type { ForeignInputs, HumanSeatPersona, ResolveForeignInputsOp } from "../contract/foreign.ts";
import { DEFAULT_CHAT_BEHAVIOR } from "../contract/foreign.ts";
import type {
  ChatEventBoundsParams,
  CheckSendAvailabilityParams,
  CountChatsParams,
  GetChatLineageParams,
  GetChatParams,
  GetMemberCardParams,
  GetRoomInputParams,
  GetShapeTraceParams,
  GetVariantWireParams,
  ListChatsParams,
  ListDisplayScriptsParams,
  ListEffectiveRegexParams,
  ListForksParams,
  ListMessagesParams,
  ListMessageVariantsParams,
  PreviewActionTemplatesParams,
  PreviewAssemblyParams,
  PreviewContextFitParams,
  ReplayChatEventsParams,
  ReplayLiveTurnParams,
  ResolveAuthorRenderPolicyParams,
} from "../contract/params.ts";
import type { PromptHistoryMemo, PromptHistoryRegexEnv } from "../contract/regex.ts";
import type { HistoryBudgetInput, HistoryMacroNames } from "../contract/results.ts";
import type { ChatService } from "../contract/service.ts";
import type { ChatBusReplayEvent, ChatDetailData, ChatEventAttach, ChatLineageData, ChatListPageData, ChatSummaryData } from "../contract/views.ts";
import { gateLineagePerAncestor, requireHost, requireParticipant } from "../guard.ts";
import { loadInlineReplyAssetIds } from "../persistence/message-asset-links.ts";
import { loadMessagePositions, positionCanonPage } from "../persistence/message-positions.ts";
import { stampsNarratorRowOf } from "../persistence/narrator-author.ts";
import { loadPageCursors } from "../persistence/page-cursors.ts";
import { loadParticipants, loadPresentVisibilityRows } from "../persistence/participants-read.ts";
import type { ChatEventLogRow } from "../persistence/queries.ts";
import {
  countMemberChats,
  listMemberChats,
  loadAncestorChain,
  loadCanonCues,
  loadCanonHistory,
  loadCanonProviderItems,
  loadCanonReasoningParts,
  loadChatEventBounds,
  loadChatEventPage,
  loadChatLastMessages,
  loadChatMessageStats,
  loadChatRow,
  loadForkChildren,
  loadMessagesPage,
  loadMessageVariantSummaries,
  loadVariantWire,
  loadViewerLastTurnAt,
  loadViewerLastTurns,
} from "../persistence/queries.ts";
import { assemblyTimeZone } from "../substrate/assembly-time-zone.ts";
import { clampMemberCard, isBelowHistoryFloor, resolveCardVisibility, resolveHistoryFloorSeq } from "../substrate/auth/index.ts";
import { toChatDetail } from "../substrate/chat-detail.ts";
import { loadChatIdentityProducer } from "../substrate/chat-identity.ts";
import { isCoveredByCompaction } from "../substrate/compaction-coverage.ts";
import { cueReplayFor } from "../substrate/cue-replay.ts";
import { composeProse } from "../substrate/index.ts";
import { projectViewForMember } from "../substrate/member-projection.ts";
import { scrubChatEventReplayForMember, stripMemberCardForViewer, viewerReadsHidden } from "../substrate/member-visibility.ts";
import { classifyParticipant } from "../substrate/participant-actor.ts";
import { hostUserIdOf } from "../substrate/participants-host.ts";
import {
  hostConsentOf,
  humanSeatPersonasOf,
  lorePersonaIdsOf,
  presentAndEnabledHumanUserIdsOf,
  seatsMultipleHumans,
} from "../substrate/participants-humans.ts";
import { createPromptHistoryMemos } from "../substrate/prompt-history-memo.ts";
import { windowSourceOf } from "../substrate/reads.ts";
import { drawsOnDisplay, regexAllowOf, resolveHostTierRegexEntries, resolveRegexTiers } from "../substrate/regex-tier.ts";
import { createSingleFlight } from "../substrate/single-flight.ts";
import { collectTeaching, resolveTeachingKnobs } from "../substrate/teaching.ts";
import type { TurnToolLists } from "../substrate/turn-intent.ts";
import { hostStopSequences, turnInChatInjections, turnToolLists } from "../substrate/turn-intent.ts";
import { eventViewMessageId, withViewPosition } from "../substrate/view-position.ts";
import { resolveViewerOwnedCharacterIds } from "../substrate/viewer-gallery.ts";
import { buildWireHistory, convertsToEmptyWireRow, replayToolMessageIds, shapeConvertFit } from "../substrate/wire-history.ts";

/** The per-chat DECEPTION-active verdict for the member reasoning-strip (§3.6): `true` ⇒ a non-host viewer loses
 *  the whole reasoning channel for this game. Resolved through the injected `ChatRpgOps.resolveReasoningHostOnly`
 *  (chat stays rpg-table-blind); `false` when rpg isn't wired / the chat is not a deception-active game — so a
 *  plain chat is byte-identical to the pre-P3 behavior. Only called on the NON-host path (the host reads verbatim). */
async function resolveReasoningHostOnly(ctx: ReadContext, chatId: ChatId): Promise<boolean> {
  return (await ctx.rpg?.resolveReasoningHostOnly(chatId)) ?? false;
}

/** The chat context with the `assembly/` entries the previews run. */
type ReadContext = ChatContext & { readonly assembly: ChatAssemblyOps };

/** The collaborators not on `ChatContext` (see the file header). */
interface ReadDeps {
  readonly assembly: ChatAssemblyOps;
  readonly openTurns: ChatServiceDeps["openTurns"];
  readonly loadParticipantViewsBatch: LoadParticipantViewsBatchOp;
  readonly loadParticipantViews: LoadParticipantViewsOp;
  readonly resolveConnection: ChatServiceDeps["resolveConnection"];
  /** The deterministic pre-send serveability verdict for the chat's own resolved connection. Reads the
   *  SAME chat-row routing overlay `resolveConnection` reads; fires no turn/API call. Wired at compose. */
  readonly checkSendAvailability: ChatServiceDeps["checkSendAvailability"];
  /** The foreign half of the assemble ctx (preset/persona/settings). The chat-internal half is gathered
   *  by `gatherAssembleContext`. */
  readonly resolveForeignInputs: ResolveForeignInputsOp;
}

/** The read slice of `ChatService` this grouped file owns. */
type ReadVerbs = Pick<
  ChatService,
  | "listChats"
  | "countChats"
  | "listForks"
  | "getChatLineage"
  | "getChat"
  | "checkSendAvailability"
  | "getRoomInput"
  | "getMemberCard"
  | "previewAssembly"
  | "previewActionTemplates"
  | "getShapeTrace"
  | "getVariantWire"
  | "previewContextFit"
  | "listEffectiveRegex"
  | "listDisplayScripts"
  | "listMessages"
  | "listMessageVariants"
  | "resolveAuthorRenderPolicy"
  | "replayLiveTurn"
  | "replayChatEvents"
  | "chatEventBounds"
>;

/** One parsed `chats` row as the persistence layer yields it — the input `buildSummaries` maps. Derived from
 *  the SINGLE-row read rather than from `listMemberChats`, whose rows carry the list's extra `recencyAt` sort
 *  key: the fork/lineage summaries come from `loadForkChildren`/`loadAncestorChain`, which have no
 *  such key, and hanging this alias off the list read made those two callers un-typeable. */
type ChatRowView = NonNullable<Awaited<ReturnType<typeof loadChatRow>>>;

/** The resolved preview substrate: the host, the resolved seated characters/personas, the connection `model`, and the
 *  cross-domain assemble inputs. The previews share this resolution. */
interface PreviewInputs extends RoomInputs {
  /** The room host the consent read proved; a preview gathers retrieval on its encoder. */
  readonly hostUserId: ConsentingHostId;
  /** The room host whose connection the preview resolved under (§8.4-3). */
  readonly funderUserId: ConsentingHostId;
  readonly model: ModelId;
  /** The host's resolved chat connection. Its routes stay on it: the next turn's route is asked of it once the preview
   *  knows the turn's needs ({@link previewRouteOf}). */
  readonly connection: Resolved<"chat">;
}

/** What the next turn's route carries, read for the preview off the route the turn is sent on ({@link TurnRoute}). */
interface PreviewRoute {
  readonly passageCounter: ReturnType<ChatContext["passageCounter"]>;
  /** The route's model capability with the preset's window — the SHAPE peek reads its `turns` cell (roleHandlingFloor /
   *  assistantPrefill) to shape faithfully, and the fit reads its window. */
  readonly capability: GenerationRead;
  /** The route carries offered tools, so stored tool exchanges replay. */
  readonly toolsCarried: boolean;
  /** A continued trailing row keeps its stamp on the route. */
  readonly assistantPrefill: boolean;
  /** What the route does with each attachment type, so attachments convert as the turn converts them. */
  readonly attachmentVerdict: Parameters<typeof buildWireHistory>[0]["attachmentVerdict"];
  /** The system-row facts the turn's cue replay reads on the route. */
  readonly systemRows: TurnSystemRows;
}

/** The tools the next turn offers, from the same gather the turn runs: the teaching collection's executed names over
 *  the wired tool ops, and the rpg gather's terminal declarations. */
type PreviewTurnTools = Pick<TurnToolLists, "definitions" | "terminal">;

/** The kind of turn a preview answers for: the room's next send. */
const PREVIEWED_TURN_KIND = "send" satisfies TurnKind;

/** The room-derived half of {@link PreviewInputs}: everything a read that never calls a model needs. It owns no
 *  connection, so a read that only inspects the room (the Regex section) resolves without one. */
interface RoomInputs {
  /** The previewed chat — carried so the registry build can stamp the GAME group's `MacroSourceRef.id`. */
  readonly chatId: ChatId;
  readonly hostUserId: UserId;
  readonly characterIds: readonly CharacterId[];
  readonly personaIds: readonly PersonaId[];
  /** The room seats more than one present human — the SHAPE name-stamp's multi-human rule. */
  readonly multiHuman: boolean;
  /** The room's effective GroupConfig — its `output` axis is the ONE the SHAPE peek resolves, so a preview
   *  renders the SAME seated-characters/per-speaker shape the next turn will (`TurnSpeakerShape.output`), never a pinned
   *  guess. A narrator room previews its joined-seated-characters `{{char}}` + `[Character — …]` framing; per-speaker is
   *  byte-unchanged. `DEFAULT_GROUP_CONFIG` for a room carrying no group blob. */
  readonly group: GroupConfig;
  /** The room's parsed `metadata` blob — the B1 offer-choices knob's room half, so the host's Preview shows
   *  the choices teach exactly when a live turn would emit it. Off the chat row `resolvePreviewInputs`
   *  already reads; the host half rides `foreign.chatBehavior`. */
  readonly metadata: ChatMetadata;
  readonly foreign: ForeignInputs;
  /** The GAME's authored user macros (the second definition home, owner ruling) — resolved with the
   *  other cross-domain preview inputs so the preview registry sees the SAME effective def set a real turn
   *  builds (game shadows preset). Empty for a non-game / disengaged chat. */
  readonly gameUserMacros: readonly UserMacroSpec[];
}

/** Map a loaded chat row + its canon stats + present roster → the light `ChatSummaryData`
 *  list row. `participantNames` are display names only — the heavy roster is `getChat`. */
interface ChatSummaryInputs {
  readonly row: ChatRowView;
  readonly stat: { messageCount: number; lastMessageAt: number | null };
  readonly viewerLastTurnAt: number | null;
  readonly participants: readonly ParticipantData[];
  readonly viewerUserId: UserId;
  /** The already-resolved per-caller scent line (see {@link buildSummaryPreview}) — `null` = nothing this
   *  viewer may see. Resolved by the caller so the mapper stays pure (no clamp re-derivation here). */
  readonly lastMessagePreview: string | null;
}

/**
 * The list row's participant display names — every present seat (humans AND characters) MINUS the viewer's
 * own seat.
 *
 * The names are what an untitled row shows as its title ("Alex, Niko"), and the viewer is in every chat they
 * can list, so their own name is a constant prefix carrying zero information while eating the width the row
 * has for the people it is ABOUT. Suppressing it makes the row read "Niko" — which is how a human names that
 * conversation. FLOOR: only when at least one OTHER seat remains, so a solo / self chat keeps its name
 * instead of collapsing to "Untitled chat".
 */
function summaryParticipantNames(participants: readonly ParticipantData[], viewerUserId: UserId): readonly string[] {
  const others = participants.filter((p) => p.userId !== viewerUserId);
  return (others.length > 0 ? others : participants).map((p) => p.displayName);
}

/**
 * The row's own faces — the PRESENT character seats, in seat order, off the roster views this
 * projection already loaded.
 *
 * It replaces a client-side whole-library join: every surface showing a chat row fetched
 * `character.list {limit: 500}` and indexed character ids into it, which cost a library-sized
 * read to decorate six rows and silently stopped resolving faces past the page ceiling. The roster resolver
 * already reads exactly these cards (it is what `participantNames` comes from), so the join belongs here.
 *
 * A human/agent/observer seat carries no character (`characterId === null`) and is not a face this slot
 * paints — the leading slot is the room's characters, and the viewer's own avatar on their own row would be the
 * same constant-prefix noise `summaryParticipantNames` suppresses from the title.
 */
function seatPortraits(participants: readonly ParticipantData[]): ChatSeatPortrait[] {
  const portraits: ChatSeatPortrait[] = [];
  for (const participant of participants) {
    if (participant.kind !== "character" || participant.characterId === null) {
      continue;
    }
    portraits.push({ characterId: participant.characterId, name: participant.displayName, avatarHash: participant.avatarHash });
  }
  return portraits;
}

function toChatSummary({ row, stat, viewerLastTurnAt, participants, viewerUserId, lastMessagePreview }: ChatSummaryInputs): ChatSummaryData {
  return {
    id: row.id,
    title: row.title,
    starred: row.starred,
    archived: row.archived,
    lastMessageAt: stat.lastMessageAt,
    viewerLastTurnAt,
    messageCount: stat.messageCount,
    lastMessagePreview,
    ...(isRpgEngaged(row.metadata.rpg)
      ? { isGame: true as const, gamePaused: false as const }
      : { isGame: false as const, gamePaused: row.metadata.rpg !== undefined }),
    participantNames: summaryParticipantNames(participants, viewerUserId),
    participantPortraits: seatPortraits(participants),
    // Derive the caller's role from the present roster already loaded for this row — no extra read. The
    // caller is a present member on every listing path (membership-gated), so the `find` resolves; fail to
    // the least-privileged `member` on the impossible miss (never grant host by default).
    viewerRole: participants.find((p) => p.userId === viewerUserId)?.role ?? captureParticipantRole("member"),
    updatedAt: row.updatedAt,
  };
}

/** The canon stats for a chat with no messages (absent from the batched aggregate). */
const EMPTY_STATS = { messageCount: 0, lastMessageAt: null } as const;

/** `listChats` page size when the caller names none — the `character.list` pair (50/100), deliberately the
 *  same numbers so the two library reads cost the same per page. The MAX ceiling is the shared
 *  `CHAT_LIST_MAX_LIMIT` (`@orb/contracts/chat` — the transport trust boundary references the same value); the
 *  `Math.min` below is the DoS backstop for internal callers that bypass the transport. */
const CHAT_LIST_DEFAULT_LIMIT = 50;

/**
 * The per-caller SCENT line for one listed chat — the newest visible row, projected to one plain-text line.
 *
 * THE MEMBER-VISIBILITY ARM (the reason this is not just "format the last message"): the preview is decided
 * against the viewer's OWN D16 history floor, resolved from their own participant row by the ONE clamp
 * resolver (`resolveHistoryFloorSeq`) — never stamped, never shared between viewers. Because the floor is a
 * MINIMUM `messages.seq`, the newest row is the last row that can clear it: `seq < floor` ⇒ the viewer's whole
 * readable window is empty ⇒ NO preview (not "the next one down" — a `from-join` member must see nothing of
 * the pre-join transcript, and walking backward would hand them exactly that). FAIL-CLOSED on an absent
 * membership row (`undefined` ⇒ no preview), so a listing path that ever stopped gating cannot leak a body.
 * The hidden-class strip is UNCONDITIONAL (inside `projectBodyForPreview`), so the veiled case is safe for
 * every viewer including the host — a `<lie>`'s truth is never list chrome.
 */
function buildSummaryPreview(
  last: Pick<MessageView, "seq" | "content" | "characterId" | "personaId"> | undefined,
  membership: { readonly role: ParticipantRoleState; readonly joinSeq: number; readonly joinHistoryVisibility: JoinHistoryVisibility } | undefined,
  macroNames: RowMacroNameContext,
): string | null {
  if (last === undefined || membership === undefined) {
    return null;
  }
  if (last.seq < resolveHistoryFloorSeq(membership)) {
    return null;
  }
  const preview = projectBodyForPreview(resolveRowMacros(last.content, last, macroNames));
  return preview.length > 0 ? preview : null;
}

/** Resolve a set of chat rows → `ChatSummaryData[]` (the canon stats, the last-message bodies, the caller's own
 *  visibility rows and the character seats each batched in ONE read — no N+1; the names per chat).
 *  Shared by listChats / listForks / getChatLineage. */
async function buildSummaries(ctx: ReadContext, deps: ReadDeps, rows: readonly ChatRowView[], viewerUserId: UserId): Promise<ChatSummaryData[]> {
  if (rows.length === 0) {
    return [];
  }
  const db = ctx.db;
  const chatIds = rows.map((r) => r.id);
  const stats = await loadChatMessageStats(db, chatIds);
  const lastMessages = await loadChatLastMessages(db, chatIds);
  const visibility = await loadPresentVisibilityRows(db, chatIds, viewerUserId);
  const viewerTurns = await loadViewerLastTurns(db, chatIds, viewerUserId);
  const batched = await deps.loadParticipantViewsBatch(chatIds);
  const enriched = rows.map((row) => ({ row, names: batched.get(row.id) ?? [] }));
  const identityNames = buildIdentityNameContext(await loadChatIdentityProducer(ctx.ownerReads, { messages: [...lastMessages.values()] }));
  return await Promise.all(
    enriched.map(async ({ row, names }) => {
      const last = lastMessages.get(row.id);
      const membership = visibility.get(row.id);
      const hostUserId = hostUserIdOf(names);
      let anchor: AssemblePersona | null = null;
      if (
        last !== undefined &&
        membership !== undefined &&
        last.seq >= resolveHistoryFloorSeq(membership) &&
        last.content.includes("{{") &&
        hostUserId !== null
      ) {
        const presentHumanUserIds = await presentAndEnabledHumanUserIdsOf(ctx, names);
        anchor = await resolveAnchorPersona(deps, {
          chatId: row.id,
          hostUserId,
          anchorPersonaId: row.anchorPersonaId,
          presentHumanUserIds,
          humanSeats: humanSeatPersonasOf(names, presentHumanUserIds),
        });
      }
      return toChatSummary({
        row,
        stat: stats.get(row.id) ?? EMPTY_STATS,
        viewerLastTurnAt: viewerTurns.get(row.id) ?? null,
        participants: names,
        viewerUserId,
        lastMessagePreview: buildSummaryPreview(last, membership, {
          ...identityNames,
          characterNames: names.filter((p) => p.kind === "character").map((p) => p.displayName),
          fallbackPersonaName: anchor?.name,
          fallbackPersonaDescription: anchor?.description,
        }),
      });
    }),
  );
}

/** The room host a preview may run as. A member's fit read gathers memory and databank retrieval on the host's encoder
 *  and reads the host's connection, so a disabled host refuses exactly as a departed one does, the rule `loadRoom`
 *  applies to a turn. Run it before any read of the host's connection. */
async function requireConsentingHost(ctx: ReadContext, chatId: ChatId): Promise<ConsentingHostId> {
  const consent = await hostConsentOf(ctx, await loadParticipants(ctx.db, chatId));
  if (consent.kind === "hostless") {
    throw new ChatNotFoundError(chatId);
  }
  if (consent.kind === "withheld") {
    throw new ChatHostWithoutConsentError(chatId);
  }
  return consent.hostUserId;
}

/** Resolve the {@link PreviewInputs} for a chat: the present roster → host + seated characters + personas, then the
 *  connection (`model`) + the cross-domain assemble inputs. A hostless room is unusable (leak-free
 *  NOT_FOUND).
 *
 *  A preview has no TRIGGERING human (no turn is running), so `{{user}}` for the prompt-config sections binds
 *  to the HOST's own active persona (the `human` trigger) — the preview already resolves everything else under
 *  the host (`runAsUserId`, the connection, the preset). A host with NO active persona takes the `none` arm ⇒
 *  the chat ANCHOR. Both arms are deterministic and host-scoped; neither can surface another member's persona
 *  on the host's own instrument.
 *
 *  It also runs the turn's GM-PRESET REDIRECT (see the block at the `resolveForeignInputs` call), so every
 *  surface built on these inputs — `previewAssembly`, `getShapeTrace`, `previewContextFit`,
 *  `previewActionTemplates` — answers about the preset the TURN
 *  assembles on a game chat — the same preset-redirect hop as the turn, so a preview never renders a preset
 *  the turn wouldn't. */
async function resolvePreviewInputs(
  ctx: ReadContext,
  deps: ReadDeps,
  chatId: ChatId,
  opts: PreviewInputsOpts & { readonly signal: AbortSignal },
): Promise<PreviewInputs> {
  const hostUserId = await requireConsentingHost(ctx, chatId);
  const connection = await deps.resolveConnection({ funderUserId: hostUserId, signal: opts.signal });
  const room = await resolveRoomInputs(ctx, deps, chatId, opts);
  return {
    ...room,
    hostUserId,
    funderUserId: hostUserId,
    model: connection.model,
    connection,
  };
}

/** The next turn's question to its route door, built from the ingredients the turn states ({@link chatTurnAsk}): the room
 *  preset, the host's stops, the breakers rendered as the preview renders, the names the turn states and the tools of
 *  the same gather. A preview has no pending Continue, so only an authored tail prefill asks for a continued row. */
async function nextTurnAsk(
  ctx: ReadContext,
  inputs: PreviewInputs,
  turn: {
    readonly assembleContext: AssembleContext;
    readonly tools: PreviewTurnTools;
    readonly inChatInjections: readonly ChatInjection[];
    readonly render: MacroRenderEnv;
  },
): Promise<ChatTurnAsk> {
  return await chatTurnAsk(ctx.wordedIntent, inputs.connection, {
    preset: turn.assembleContext.promptConfig.params,
    stops: hostStopSequences(inputs.foreign.chatBehavior),
    breakers: (breakers) => ctx.assembly.resolveSequenceBreakers(breakers, turn.assembleContext, turn.render),
    names: ctx.assembly.turnSpeakerNames(turn.assembleContext),
    tools: turn.tools.definitions,
    terminal: turn.tools.terminal,
    continues: turn.inChatInjections.some((injection) => isAssistantPrefill(injection.role, injection.depth)),
    structured: null,
  });
}

/** What the preview reads off the route the next turn is sent on ({@link turnRouteOf}), asked with that turn's ask. */
function previewRouteOf(ctx: ReadContext, ask: TurnAsk): PreviewRoute {
  const route: TurnRoute = turnRouteOf(ask);
  return {
    passageCounter: ctx.passageCounter(route.connection, "preview"),
    // The ask's connection carries the preset's window on a route whose request sets it, as the turn's does.
    capability: generationReadOf(route.connection),
    toolsCarried: route.carriesTools,
    assistantPrefill: route.prefill.honored,
    attachmentVerdict: (mediaType) => turnAttachmentVerdict(route, mediaType),
    systemRows: route.systemRows,
  };
}

interface PreviewInputsOpts {
  readonly anchorPersonaId: PersonaId | null;
  /** D8 / §7.1 — assemble as if THIS preset were the chat's active one (the preset editor's bound readout
   *  inspects a preset the room has not adopted). Rides the LANDED `ResolveForeignInputsOp.presetOverride`
   *  seam (minted for the rpg GM-voice redirect): compose resolves it owned-or-system under the HOST and
   *  falls back to the host's own default on a stale/unowned id — the lenient-id rule, so an override can
   *  never read a preset outside the host's library. Absent ⇒ the GM-preset redirect, else the host default.
   *
   *  EXPLICIT OUTRANKS THE REDIRECT: this is a host pointing at a candidate preset and asking what it would
   *  render here. Letting a game chat's `gmPresetId` win would answer a question nobody asked, on the one
   *  surface whose entire job is inspecting a preset the room has NOT adopted. */
  readonly presetOverride?: PresetId | undefined;
}

/** The room half of the preview inputs. */
async function resolveRoomInputs(ctx: ReadContext, deps: ReadDeps, chatId: ChatId, opts: PreviewInputsOpts): Promise<RoomInputs> {
  const { anchorPersonaId } = opts;
  const participants = await loadParticipants(ctx.db, chatId);
  const hostUserId = hostUserIdOf(participants);
  if (hostUserId === null) {
    throw new ChatNotFoundError(chatId);
  }
  // The room's effective output axis (narrator vs per-speaker) — read exactly as `getGroupConfigForChat` does
  // so the SHAPE peek renders the shape the next turn will send, not a pinned `per-speaker` guess.
  const chatRow = await loadChatRow(ctx.db, chatId);
  const group = chatRow?.metadata.group ?? DEFAULT_GROUP_CONFIG;
  const characterIds = participants.flatMap((r) => {
    const actor = classifyParticipant(r);
    return actor?.kind === "character" ? [actor.characterId] : [];
  });
  const hostPersonaId =
    participants.find((r) => {
      const actor = classifyParticipant(r);
      return actor?.kind === "human" && actor.userId === hostUserId;
    })?.activePersonaId ?? null;
  // THE GM-PRESET REDIRECT — the SAME early hop the turn runs (`verbs/turn.ts`: `resolvePresetOverride` before
  // the foreign read). A game chat assembles its `gmPresetId`, not the host's default preset; without this hop
  // every preview surface on a game chat would render the host's DEFAULT preset's templates
  // while the turn ships the GM preset's — the sections, the guided prompts, the format strings, the framings,
  // and the eleven rpg teaches. A preview is an HONESTY INSTRUMENT; a
  // preview that resolves a different preset than the turn is not a partial answer, it is a wrong one.
  //
  // PRECEDENCE mirrors the turn's, with one addition the turn has no analogue for: an EXPLICIT `presetOverride`
  // is the preset editor asking "what would THIS preset render in this room", so it outranks the redirect —
  // otherwise a host inspecting a candidate preset on a game chat would be shown the GM preset instead of the
  // one they clicked. Absent ⇒ the redirect ⇒ (no game / no gmPresetId) the host's own default, unchanged.
  const explicitPreset = opts.presetOverride;
  const gmPreset = explicitPreset !== undefined || ctx.rpg === null ? null : await ctx.rpg.resolvePresetOverride(chatId);
  const presetOverride = explicitPreset ?? gmPreset ?? undefined;
  // A preview is an HONESTY INSTRUMENT (see the file doc above) — it must not overstate what a live turn would
  // actually resolve, so the enabled axis narrows this exactly like `verbs/turn.ts`'s `loadRoom`.
  const previewPresentHumanUserIds = await presentAndEnabledHumanUserIdsOf(ctx, participants);
  const humanSeats = humanSeatPersonasOf(participants, previewPresentHumanUserIds);
  const foreign = await deps.resolveForeignInputs({
    chatId,
    runAsUserId: hostUserId,
    anchorPersonaId,
    presentHumanUserIds: previewPresentHumanUserIds,
    humanSeats,
    // A preview shows the next canon turn, which binds `{{user}}` to the anchor human whoever sends it, so the
    // trigger does not change what it renders.
    trigger: hostPersonaId !== null ? { kind: "human", userId: hostUserId, personaId: hostPersonaId } : { kind: "none" },
    voice: "anchor",
    ...(presetOverride !== undefined ? { presetOverride } : {}),
  });
  const gameUserMacros = ctx.rpg === null ? [] : await ctx.rpg.resolveUserMacros(chatId);
  return {
    chatId,
    hostUserId,
    characterIds,
    // The same rule as the live turn (`lorePersonaIdsOf`), so the preview shows the lore it sends.
    personaIds: lorePersonaIdsOf(humanSeats, anchorPersonaId),
    multiHuman: seatsMultipleHumans(previewPresentHumanUserIds),
    group,
    // The SAME row `group` came off — an absent row is a metadata-less room (⇒ every knob inherits).
    metadata: chatRow?.metadata ?? {},
    foreign,
    gameUserMacros,
  };
}

/** The PRNG every preview render draws from: stable, so `{{random}}`/`{{roll}}`/`{{pick}}` read the same on every poll. */
const PREVIEW_RANDOM = (): number => 0;

/** The per-preview user-macro build (WAVE MU) — registers the preset's and the game's macros with the stable
 *  {@link PREVIEW_RANDOM}, so a random-pick previews its FIRST-pool value and a re-poll never varies. Draws are
 *  discarded (a preview persists nothing). A plugin's guest runs once per turn and never in a preview, which any
 *  member's read may trigger: its macros are listed by name in the trace and render as they did before the plugin
 *  plane existed. `null` ⇒ no user macros ⇒ the process singleton (byte-identical). */
function buildPreviewMacros(ctx: ReadContext, inputs: PreviewInputs): TurnUserMacros | null {
  const pluginNames = ctx.listPluginMacros === null ? [] : ctx.listPluginMacros(inputs.hostUserId);
  return ctx.assembly.buildTurnUserMacros({
    preset: { source: { kind: "preset", id: inputs.foreign.presetId ?? null }, defs: inputs.foreign.promptConfig.userMacros },
    // The GAME's defs (shadowing the preset's on a name clash) — a preview of a game chat must render the
    // macro the TURN would render, not the one the game overrode.
    ...(inputs.gameUserMacros.length > 0 ? { game: { source: { kind: "game", id: inputs.chatId }, defs: inputs.gameUserMacros } } : {}),
    pluginNames,
    values: {},
    prng: PREVIEW_RANDOM,
  });
}

/** The render env a preview walks with: the preview registry (or the process singleton) and the stable preview PRNG,
 *  so no section, lore or persona render reaches kit's ambient `Math.random` and a re-poll never varies. */
function previewRender(registry: MacroRegistry | null): MacroRenderEnv {
  return { registry: registry ?? globalMacroRegistry, random: PREVIEW_RANDOM };
}

/** The PREVIEW's gather half — the rpg macro/CEL feed (D58) plus the S2 teaching collection
 *  (whose rpg-gather contributor carries a game's depth-0 state-block reminder), staged exactly as the turn path
 *  stages them so the host's honesty instrument shows what the model actually reads (without this the whole
 *  state block is INVISIBLE there, and a later teaching contributor would be invisible the same way).
 *  Read-only + turnless: no pending user text, `respondsToLatestUserTurn: false` (no dice-feed eligibility),
 *  nothing staged, nothing persisted. Non-game + nothing teaching ⇒ `{}` ⇒ a byte-identical build. */
async function previewGatherFields(
  ctx: ReadContext,
  args: {
    readonly chatId: ChatId;
    /** The room's frozen host (D19) — the identity the collection resolves under, exactly as a turn does. */
    readonly hostUserId: ConsentingHostId;
    /** The READER — whose chat connection the rpg delivery verdict reads (§8.4-3). */
    readonly funderUserId: ConsentingHostId;
    /** PROSE-1 — the previewed preset's teach/heading overrides, threaded for the same reason the whole gather
     *  is: the preview must show the bytes the model actually receives, and a host who re-authored a teach on
     *  this preset would otherwise read the shipped default on their own honesty instrument. */
    readonly prose: ProseOverrides;
    /** The B1 teaching knobs, resolved from the room's metadata over the host's per-user default — the preview
     *  runs the SAME resolution a turn runs, or the honesty instrument would under-report the choices teach. */
    readonly knobs: TeachingKnobs;
    /** The names a host prose OVERRIDE's `{{user}}`/`{{char}}` bind to — the same pair threaded to the rpg
     *  gather, so a teach resolved here is byte-identical to the one resolved there. */
    readonly identity: TeachingIdentity;
    readonly signal: AbortSignal;
  },
): Promise<{
  /** The fields spread into `gatherAssembleContext` (the BUILD half). */
  readonly fields: {
    rpgMacros?: Readonly<Record<string, string>>;
    teachingInjections?: readonly ChatInjection[];
    rpgCelBindings?: Readonly<Record<string, unknown>>;
  };
  /** The M2 keep-last-X card window this room's game contributes — NOT an assemble-ctx field: it is
   *  the WIRE knob the CONVERT step reads, and the preview's fit must price the same stubs the turn's does.
   *  ABSENT ≠ ZERO (`verbs/turn.ts::buildTurnContext` states the rule): only a game's gather contributes it,
   *  so a non-game chat previews with NO window, exactly as its turn converts with none. */
  readonly cardKeepLastX: number | undefined;
  readonly turnTools: PreviewTurnTools;
}> {
  const rpg =
    ctx.rpg === null
      ? null
      : await ctx.rpg.gatherTurnContext({
          chatId: args.chatId,
          funderUserId: args.funderUserId,
          pendingUserText: undefined,
          respondsToLatestUserTurn: false,
          steerIdentity: args.identity,
          prose: args.prose,
          signal: args.signal,
        });
  // The preview runs the SAME S2 collection a turn runs (`buildTurnContext`), for the same reason it runs the
  // gather at all: the host's honesty instrument must show every injection the model actually receives, not
  // just the ones chat happens to read itself. Empty collection ⇒ the field is omitted ⇒ byte-identical.
  const teaching = await collectTeaching(ctx.teaching, {
    chatId: args.chatId,
    runAsUserId: args.hostUserId,
    knobs: args.knobs,
    // The preview shows the next reply's turn.
    writesReply: true,
    prose: args.prose,
    identity: args.identity,
    rpgGather: rpg,
  });
  return {
    fields: {
      ...(rpg === null ? {} : { rpgMacros: rpg.macros, ...(rpg.celBindings !== undefined ? { rpgCelBindings: rpg.celBindings } : {}) }),
      ...(teaching.injections.length > 0 ? { teachingInjections: teaching.injections } : {}),
    },
    cardKeepLastX: rpg?.cardKeepLastX,
    // The turn offers the same two sets (`verbs/turn.ts`: `attachedToolNames`, `terminalTools`).
    turnTools: turnToolLists({
      kind: PREVIEWED_TURN_KIND,
      tools: ctx.tools,
      runAsUserId: args.hostUserId,
      names: teaching.toolNames,
      terminal: rpg?.terminalTools ?? [],
    }),
  };
}

/** The preview's gather (see {@link previewGatherFields}), with the identity binding a turn resolves: the host
 *  `steeringNote`'s `{{user}}` is the active persona and `{{char}}` the Ruling-B joined present characters (a preview
 *  has no triggering speaker). */
async function previewGather(
  ctx: ReadContext,
  inputs: PreviewInputs,
  chatId: ChatId,
  opts: { readonly deps: ReadDeps; readonly signal: AbortSignal },
): ReturnType<typeof previewGatherFields> {
  const { deps, signal } = opts;
  const participants = await deps.loadParticipantViews(chatId);
  return await previewGatherFields(ctx, {
    chatId,
    hostUserId: inputs.hostUserId,
    funderUserId: inputs.funderUserId,
    identity: {
      user: inputs.foreign.personas.active?.name,
      char: participants
        .filter((p) => classifyParticipant(p)?.kind === "character")
        .map((p) => p.displayName)
        .join(", "),
    },
    prose: composeProse({ preset: inputs.foreign.promptConfig.prose }),
    // The SAME precedence a turn resolves (room value over the frozen host's per-user default) — a preview
    // that resolved a different posture would be an honesty instrument telling a different story.
    knobs: resolveTeachingKnobs(inputs.metadata, inputs.foreign.chatBehavior ?? DEFAULT_CHAT_BEHAVIOR),
    signal,
  });
}

/** Build the assemble ctx for a preview from the resolved {@link PreviewInputs}. No persist, no turn. An
 *  Threads the preview user-macro registry
 *  (WAVE MU) so a previewed prompt resolves user macros exactly as a real turn would (stable-prng posture) AND
 *  the game turn's rpg gather (see {@link previewGatherFields}) so a game chat previews its real state block.
 *
 *  The gathered ctx is then SHAPED for the primary speaker exactly as a turn's round is
 *  (`shapeContextForSpeaker`, `cardScope: "merged"` — the same assumption `shapeNextTurn` already makes for
 *  the wire history): without it the preview rendered ONLY the primary character's card, while the real turn
 *  merges every present roster member's — so a multi-character room's preview under-reported both its prompt
 *  and its context cost. Solo / hand-built ctxs return unchanged (the shape is a no-op there).
 *
 *  RETURNS THE GAME'S WIRE KNOB ALONGSIDE THE CTX: `cardKeepLastX` comes off the SAME gather the
 *  ctx does, and the CONVERT step every fit-consuming preview now runs needs it. It is not an assemble-ctx
 *  field (the ctx is the BUILD plane, this is the WIRE plane), so it rides out as its own value rather than
 *  being smuggled onto a shape it does not belong to. */
async function buildPreviewContext(
  ctx: ReadContext,
  inputs: PreviewInputs,
  chatId: ChatId,
  opts: {
    readonly deps: ReadDeps;
    readonly macros: TurnUserMacros | null;
    /** The viewer's zone, for a preview that hands rendered text back (it must read the clock the turn will). */
    readonly timeZone?: IanaTimeZone | undefined;
    readonly signal: AbortSignal;
  },
): Promise<{ assembleContext: Awaited<ReturnType<ChatContext["gatherAssembleContext"]>>; cardKeepLastX: number | undefined; turnTools: PreviewTurnTools }> {
  const gather = await previewGather(ctx, inputs, chatId, opts);
  const gathered = await ctx.gatherAssembleContext(
    {
      chatId,
      retrieval: "strict",
      signal: opts.signal,
      runAsUserId: inputs.hostUserId,
      model: inputs.model,
      characterIds: inputs.characterIds,
      personaIds: inputs.personaIds,
      // A preview is assembled AS the host, so the host is who `speakers.user` speaks for — SHAPE's
      // null-stamp guard needs that identity or the preview would floor the host's own unstamped rows
      // while the real turn borrows for them.
      triggerUserId: inputs.hostUserId,
      multiHuman: inputs.multiHuman,
      ...gather.fields,
      timeZone: opts.timeZone,
      // Every build-stage render draws from the stable preview PRNG, and ChoiceBlock picks stay unresolved.
      prng: PREVIEW_RANDOM,
      choicePicks: "stable",
      // The preview render registry (WAVE MU) and its trace slice — absent ⇒ the pure build's singleton fallback
      // (byte-identical).
      ...(opts.macros !== null ? { macroRegistry: opts.macros.registry, macroTrace: opts.macros.trace } : {}),
    },
    inputs.foreign,
  );
  const primary = gathered.speakerRefs?.[0];
  // The room's OWN output axis — the same one `shapeNextTurn` threads below and a real turn reads off
  // `TurnSpeakerShape.output`: a NARRATOR room previews its all-seated-characters shape (joined `{{char}}` + `[Character — …]`
  // framing), a per-speaker room renders the primary speaker's turn byte-identically to before. A preview has
  // no arbitrated round, so `cardScope` stays pinned `merged` (narrator is always merged; per-speaker's
  // scoped fold is a per-round selection a shapeless peek can't make) — only the output axis is now honest.
  return {
    assembleContext:
      primary === undefined ? gathered : ctx.assembly.shapeContextForSpeaker(gathered, { ref: primary, output: inputs.group.output, cardScope: "merged" }),
    cardKeepLastX: gather.cardKeepLastX,
    turnTools: gather.turnTools,
  };
}

function chatCountFilter({ includeArchived, characterId, search, beforeRecencyAt }: CountChatsParams): ChatLibraryLens {
  const needle = search?.trim().toLowerCase() ?? "";
  return {
    ...(includeArchived === undefined ? {} : { includeArchived }),
    ...(characterId === undefined ? {} : { characterId }),
    ...(needle === "" ? {} : { search: needle }),
    ...(beforeRecencyAt === undefined ? {} : { beforeRecencyAt }),
  };
}

function createCountChats(ctx: ReadContext): ChatService["countChats"] {
  return async (params) => await countMemberChats(ctx, params.principal.userId, chatCountFilter(params));
}

/** Page the canonical membership scope, retaining truthful census and compound recency cursor. */
function createListChats(ctx: ReadContext, deps: ReadDeps): ChatService["listChats"] {
  return async ({ principal, includeArchived, characterId, search, beforeRecencyAt, limit, cursor }: ListChatsParams): Promise<ChatListPageData> => {
    const filter = chatCountFilter({ principal, includeArchived, characterId, search, beforeRecencyAt });
    const pageSize = Math.min(Math.max(limit ?? CHAT_LIST_DEFAULT_LIMIT, 1), CHAT_LIST_MAX_LIMIT);
    const rows = await listMemberChats(ctx, principal.userId, {
      ...filter,
      limit: pageSize,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    const totalCount = await countMemberChats(ctx, principal.userId, filter);
    const viewerLastTurnAt = await loadViewerLastTurnAt(ctx, principal.userId, filter);
    const items = await buildSummaries(ctx, deps, rows, principal.userId);
    const last = rows.at(-1);
    // The cursor is the SORT key, never the row stamp: `recencyAt` is what `listMemberChats` ordered on.
    const nextCursor = rows.length === pageSize && last !== undefined ? { recencyAt: last.recencyAt, id: last.id } : null;
    return { items, nextCursor, totalCount, viewerLastTurnAt };
  };
}

/** `listForks` — the fork children of a chat the caller is also a member of (a fork grants no parent
 *  membership, and vice versa; gated per child independently). */
function createListForks(ctx: ReadContext, deps: ReadDeps): ChatService["listForks"] {
  return async ({ principal, chatId }: ListForksParams): Promise<ChatSummaryData[]> => {
    await requireParticipant(ctx, principal, chatId);
    const children = await loadForkChildren(ctx.db, chatId);
    const visible = new Set(
      await gateLineagePerAncestor(
        ctx,
        principal,
        children.map((c) => c.id),
      ),
    );
    return await buildSummaries(
      ctx,
      deps,
      children.filter((c) => visible.has(c.id)),
      principal.userId,
    );
  };
}

/** `getChatLineage` — the fork ancestry chain, oldest-root first, membership-gated per ancestor
 *  independently (a hidden/not-a-member ancestor is omitted — the chain may be sparse). */
function createGetChatLineage(ctx: ReadContext, deps: ReadDeps): ChatService["getChatLineage"] {
  return async ({ principal, chatId }: GetChatLineageParams): Promise<ChatLineageData> => {
    await requireParticipant(ctx, principal, chatId);
    const chain = await loadAncestorChain(ctx.db, chatId); // self → … → root
    const visible = new Set(
      await gateLineagePerAncestor(
        ctx,
        principal,
        chain.map((r) => r.id),
      ),
    );
    const summaries = await buildSummaries(
      ctx,
      deps,
      chain.filter((r) => visible.has(r.id)),
      principal.userId,
    );
    // `buildSummaries` preserves the self→root input order; the view is oldest-root first.
    return { chain: summaries.reverse() };
  };
}

/** `getChat` — one chat resolved (row + present roster + effective room behavior). NOT_FOUND when missing
 *  or the caller is not a participant (leak-free). */
function createGetChat(ctx: ReadContext, deps: ReadDeps): ChatService["getChat"] {
  return async ({ principal, chatId }: GetChatParams): Promise<ChatDetailData> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    const participants = await deps.loadParticipantViews(chatId);
    const anchorPersonaId = membership.chat.anchorPersonaId;
    const identities = await loadChatIdentityProducer(ctx.ownerReads, { participants, anchorPersonaId });
    return toChatDetail({
      chat: membership.chat,
      participants,
      identities,
      viewerUserId: principal.userId,
      viewerOwnedCharacterIds: await resolveViewerOwnedCharacterIds(ctx.getCard, participants, principal.userId),
      anchor: await ctx.resolveAnchor(participants, anchorPersonaId),
    });
  };
}

/** A member's reading of a room whose host is outside the consent set: the same code a refused send carries. */
const HOST_UNAVAILABLE: RoomSendAvailability = { available: false, cause: TURN_HOST_UNAVAILABLE_OP_CODE };

// SECURITY: why the host's key was revoked is the host's to read. A member reads every revocation as the one cause the
// composer renders as the host's line, so the wire never says whether the host revoked it or its endpoint went dark.
const MEMBER_REVOKED_KEY: RoomSendAvailability = { available: false, cause: REVOKED_KEY_CAUSES.auth_failed };

/** The honest-refusal pre-send gate: the deterministic serveability verdict for the room HOST's chat
 *  connection — the one every turn in this room runs on. Member-gated (any participant may read it — the composer
 *  disables SEND on it), so a stranger and an unknown room read the same NOT_FOUND before any host read. A hostless
 *  room is a leak-free NOT_FOUND, as its send is. A host outside the consent set reads `host_unavailable`, the
 *  reason a member's refused send names, and its connection is never resolved or probed. Fires no turn/API call. */
function createCheckSendAvailability(ctx: ReadContext, deps: ReadDeps): ChatService["checkSendAvailability"] {
  return async ({ principal, chatId, signal }: CheckSendAvailabilityParams): Promise<RoomSendAvailability> => {
    await requireParticipant(ctx, principal, chatId);
    const consent = await hostConsentOf(ctx, await loadParticipants(ctx.db, chatId));
    if (consent.kind === "hostless") {
      throw new ChatNotFoundError(chatId);
    }
    if (consent.kind === "withheld") {
      return HOST_UNAVAILABLE;
    }
    const verdict = await deps.checkSendAvailability({ funderUserId: consent.hostUserId, signal });
    if (verdict.available || principal.userId === consent.hostUserId) {
      return verdict;
    }
    return CRED_REVOKED_REASONS.some((reason) => REVOKED_KEY_CAUSES[reason] === verdict.cause) ? MEMBER_REVOKED_KEY : verdict;
  };
}

/** A room whose next turn cannot run carries nothing past its text: the composer offers no attachment a refused send
 *  would only lose. */
const NOTHING_ATTACHABLE: RoomInput = { attachable: [] };

/** The attachment types the room's next turn sends beside pictures and video, gated as {@link createCheckSendAvailability}
 *  is: a stranger and an unknown room read the same NOT_FOUND, a hostless room is NOT_FOUND, and a host outside the
 *  consent set or a connection that cannot serve reads none, its connection never resolved. Otherwise the host's chat
 *  connection is resolved as a turn resolves it, and the list is the route's that the next send goes out on. */
function createGetRoomInput(ctx: ReadContext, deps: ReadDeps): ChatService["getRoomInput"] {
  return async ({ principal, chatId, signal }: GetRoomInputParams): Promise<RoomInput> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    const consent = await hostConsentOf(ctx, await loadParticipants(ctx.db, chatId));
    if (consent.kind === "hostless") {
      throw new ChatNotFoundError(chatId);
    }
    if (consent.kind === "withheld" || !(await deps.checkSendAvailability({ funderUserId: consent.hostUserId, signal })).available) {
      return NOTHING_ATTACHABLE;
    }
    // The composer's next send goes out on the route its needs choose: the room preset's params and the tools the turn's
    // own gather offers, as the preview reads them.
    const inputs = await resolvePreviewInputs(ctx, deps, chatId, { anchorPersonaId: membership.chat.anchorPersonaId, signal });
    // The room assembled as the preview assembles it, for the names the send states: a slop list expands into bias only
    // beside them, and the bias can move the route.
    const { assembleContext, turnTools } = await buildPreviewContext(ctx, inputs, chatId, { deps, macros: null, signal });
    // The preset's sections placed after the history can end the send on an authored prefill, which asks a continued row.
    const render = previewRender(null);
    const assembled = ctx.assembly.buildPrompt(inputs.foreign.promptConfig, assembleContext, render);
    const { ask } = await nextTurnAsk(ctx, inputs, {
      assembleContext,
      tools: turnTools,
      inChatInjections: turnInChatInjections(assembleContext, assembled),
      render,
    });
    return { attachable: turnRouteOf(ask).attachable };
  };
}

/** The host-configured member-card level for a chat (D22): `chatMetadata.group.memberCardVisibility`, or the
 *  `DEFAULT_GROUP_CONFIG` floor (`sheet`) when the room carries no group blob. Read straight off the already-
 *  loaded membership row — no extra read. */
function configuredCardVisibility(chat: { readonly metadata: ChatMetadata }): MemberCardVisibility {
  return chat.metadata.group?.memberCardVisibility ?? DEFAULT_GROUP_CONFIG.memberCardVisibility;
}

/** Build the MINIMAL render context for the D22 card DISPLAY. The `AssembleCharacter` is built from the
 *  ALREADY-CLAMPED view, NEVER the full card — this is the clamp-bypass defense:
 *  `macroOptionsFor` binds this character's fields onto card-field MACROS (`{{charsysinfo}}` ← systemPrompt,
 *  `{{charposthistory}}` ← postHistoryInstructions, `{{description}}`/`{{personality}}`/`{{scenario}}`/
 *  `{{exampleMessages}}`), and those macros resolve UNCONDITIONALLY. If the render context carried the full
 *  card, a SURVIVING sheet-tier field like `description = "A rogue. {{charsysinfo}}"` would re-expand the exact
 *  systemPrompt bytes the clamp nulled — a below-`full` member reading a full-only field through a macro. By
 *  binding from the clamped view, every above-level field is already null here, so its macro renders EMPTY:
 *  the render context obeys the SAME level clamp as the fields, and no macro can re-introduce a clamped secret.
 *
 *  Bindings: `{{char}}` = the card name (the always-present floor); `{{user}}`/`{{persona}}` = the chat ANCHOR
 *  persona (the source the assemble binds for card-derived sections — `renderMemberField`/`char_description`
 *  use `ctx.pinnedPersona`). Deliberately NOT the full turn gather (`buildPreviewContext`): a card read renders
 *  card text against the anchor, it does not assemble a prompt, so it must not depend on a resolvable
 *  connection / memory recall / variable fold. `macroOptionsFor` reads only `character`/`pinnedPersona` and
 *  the viewer's clock off this — every other field is optional-safe. */
function cardRenderContext(
  clamped: MemberCardView,
  anchor: AssemblePersona | null,
  clock: { readonly timezone: IanaTimeZone; readonly nowMs: number },
): AssembleContext {
  const character: AssembleCharacter = {
    name: clamped.name,
    // A clamped-away field is null ⇒ its macro renders EMPTY (never the underlying secret). `description` is
    // `string` on AssembleCharacter, so a null (below `sheet`) collapses to "".
    description: clamped.description ?? "",
    personality: clamped.personality,
    scenario: clamped.scenario,
    exampleMessages: clamped.exampleMessages,
    // The FULL-only internals: null below `full` ⇒ `{{charsysinfo}}`/`{{charposthistory}}` render EMPTY.
    systemPrompt: clamped.systemPrompt,
    postHistoryInstructions: clamped.postHistoryInstructions,
    depthPrompt: null,
  };
  return {
    character,
    characters: [character],
    speaker: { kind: "single" },
    pinnedPersona: anchor,
    activePersona: anchor,
    // Required on the ctx type, but the macro option mapper never reads it (card fields render off
    // `character`/`pinnedPersona` only) — the system default satisfies the type without a preset read.
    promptConfig: DEFAULT_PROMPT_CONFIG,
    variableValues: {},
    // A card field's `{{time}}`/`{{date}}` reads the viewer's clock, as the turn that sends the card does.
    timezone: clock.timezone,
    nowMs: clock.nowMs,
  };
}

/** Render a surviving card field's display macros against the anchor context — `null` passes through
 *  unchanged (a clamped-away field), a non-null string resolves `{{char}}`/`{{user}}`/… so the wire never
 *  carries literal braces. This is a READ-ONLY DISPLAY, so macros RENDER (the owner's rule: raw only in
 *  type-as-you-type editors, and a member card is not an editor). */
function renderCardField(renderMacros: ChatAssemblyOps["renderMacros"], value: string | null, renderCtx: AssembleContext, random: () => number): string | null {
  return value === null ? value : renderMacros(value, renderCtx, renderCtx.pinnedPersona, { random });
}

/** `getMemberCard` — read ONE roster character's card, field-clamped to the room's `memberCardVisibility`
 *  (D22 — Part III §11). The gate is TWO belts:
 *   1. `requireParticipant` (matrix `member-card`) — a non-participant (or a stranger's chatId) collapses to a
 *      leak-free `ChatNotFoundError` BEFORE any card bytes are loaded (the cross-tenant sweep's PROBED verdict).
 *   2. the `characterId` MUST be a PRESENT character seat of THIS chat — a not-in-roster / foreign id is the
 *      SAME leak-free NOT_FOUND (you cannot read an arbitrary character's card through a chat you happen to be
 *      in). Checked against the roster's present character seats, never against the character table directly.
 *
 *  The card is the host's, so it serves only while the host consents ({@link hostConsentOf}): a disabled host's card
 *  is withheld with the same NOT_FOUND a hostless room answers, after both checks above.
 *
 *  The room host always resolves to `full` (`resolveCardVisibility`); every other present member sees the
 *  host-configured level. `clampMemberCard` NULLS every field above the effective level SERVER-SIDE (the
 *  prompt-steering internals — `systemPrompt`/`postHistoryInstructions` — and the character's rendered `lore`
 *  never cross the wire below `full`/`sheet+lore`). The surviving TEXT fields then render display macros
 *  against the ANCHOR persona (the same source the assemble resolves card fields against). CRITICALLY, the
 *  macro render context is built from the CLAMPED view (`cardRenderContext(clamped, …)`), NOT the full card:
 *  card-field macros (`{{charsysinfo}}`/`{{charposthistory}}`/`{{description}}`/…) resolve unconditionally, so
 *  a full-card render context would let a surviving sheet-tier field re-expand a nulled full-only field. Binding
 *  from the clamped view makes every above-level macro render EMPTY — the "never below `full`" promise is
 *  ENFORCED by the render seam, not merely asserted. `lore` (world-info contents) and `tags` are already stored
 *  resolved — no macro pass. */
function createGetMemberCard(ctx: ReadContext, deps: ReadDeps): ChatService["getMemberCard"] {
  return async ({ principal, chatId, characterId, timeZone }: GetMemberCardParams): Promise<MemberCardView> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    // Belt 2 + the host owner: resolve the room's present roster ONCE — the host (card owner for every load
    // below) and the present character seats (the roster-scope gate). A hostless room is unusable (leak-free).
    const participants = await loadParticipants(ctx.db, chatId);
    const seated = participants.some((r) => {
      const actor = classifyParticipant(r);
      return actor?.kind === "character" && actor.characterId === characterId;
    });
    const consent = await hostConsentOf(ctx, participants);
    if (consent.kind === "hostless" || !seated) {
      throw new ChatNotFoundError(chatId);
    }
    // A disabled host's card is withheld exactly as a departed host's is: the member gets the hostless answer. The
    // seat check above runs first, so a stranger and an unknown chat id learn nothing about the host's account.
    if (consent.kind === "withheld") {
      throw new ChatHostWithoutConsentError(chatId);
    }
    const { hostUserId, consentSet } = consent;
    // Load the card under the HOST's ownership (the seat's card belongs to the host, D18) — the caller-supplied
    // bits `clampMemberCard` needs. A gone/mid-delete card is a leak-free NOT_FOUND (nothing to project).
    const card = await ctx.getCard({ ownerId: hostUserId, characterId });
    if (card === null) {
      throw new ChatNotFoundError(chatId);
    }
    const visibility = resolveCardVisibility(membership.role, configuredCardVisibility(membership.chat));
    // The anchor persona resolves over the consent set the host check read, the set a live turn resolves personas for.
    const [tags, lore, avatarHash, anchorPersona] = await Promise.all([
      ctx.resolveCharacterTags({ ownerId: hostUserId, characterId }),
      ctx.assembly.loadCharacterCardLore(ctx.db, { characterId, ownerId: hostUserId }),
      ctx.resolveAssetHash(card.avatarAssetId),
      resolveAnchorPersona(deps, {
        chatId,
        hostUserId,
        anchorPersonaId: membership.chat.anchorPersonaId,
        presentHumanUserIds: consentSet,
        humanSeats: humanSeatPersonasOf(participants, consentSet),
      }),
    ]);
    // PURE projection — fields above the effective level become null HERE, server-side (never sent over the
    // wire). `clampMemberCard` fabricates nothing: it gates the caller-resolved `tags`/`lore`/`avatarHash`.
    const clamped = clampMemberCard({ characterId, card, tags: tags.map((tag) => tag.name), lore, avatarHash, visibility });
    // Render display macros on the SURVIVING text fields against the anchor persona (a null field was clamped
    // away and passes through). Greetings render per-entry. `lore`/`tags` are stored resolved (no macro pass).
    // The render context is built from the CLAMPED view, NOT the full card (the clamp-bypass defense):
    // an above-level card-field macro (`{{charsysinfo}}`/`{{charposthistory}}`/…) inside a surviving field can
    // ONLY resolve to the clamped (empty) value, so no macro can smuggle a nulled secret back onto the wire.
    const renderCtx = cardRenderContext(clamped, anchorPersona, { timezone: assemblyTimeZone(timeZone), nowMs: ctx.now() });
    // The hidden-span strip runs LAST, over the rendered bytes, so no macro expansion can reintroduce a span.
    return stripMemberCardForViewer(
      {
        ...clamped,
        editableTags: principal.userId === hostUserId && clamped.tags !== null ? tags : null,
        description: renderCardField(ctx.assembly.renderMacros, clamped.description, renderCtx, PREVIEW_RANDOM),
        personality: renderCardField(ctx.assembly.renderMacros, clamped.personality, renderCtx, PREVIEW_RANDOM),
        scenario: renderCardField(ctx.assembly.renderMacros, clamped.scenario, renderCtx, PREVIEW_RANDOM),
        greetings:
          clamped.greetings === null
            ? null
            : clamped.greetings.map((g) => ctx.assembly.renderMacros(g, renderCtx, renderCtx.pinnedPersona, { random: PREVIEW_RANDOM })),
        exampleMessages: renderCardField(ctx.assembly.renderMacros, clamped.exampleMessages, renderCtx, PREVIEW_RANDOM),
        creatorNotes: renderCardField(ctx.assembly.renderMacros, clamped.creatorNotes, renderCtx, PREVIEW_RANDOM),
        systemPrompt: renderCardField(ctx.assembly.renderMacros, clamped.systemPrompt, renderCtx, PREVIEW_RANDOM),
        postHistoryInstructions: renderCardField(ctx.assembly.renderMacros, clamped.postHistoryInstructions, renderCtx, PREVIEW_RANDOM),
      },
      membership,
    );
  };
}

/** Resolve the chat ANCHOR persona to its `{name, description}` the way the assemble does — through the FOREIGN
 *  persona read (`ResolveForeignInputsOp`, the ONE sanctioned persona-resolution path chat holds). The card
 *  needs the seated persona and requires no connection resolution.
 *  The roster is threaded in (not re-read) because the resolver's persona read is CONSENT-GATED on the room's
 *  present humans: without it a member-owned anchor would render as the kit floor on every card display. */
async function resolveAnchorPersona(
  deps: ReadDeps,
  args: {
    readonly chatId: ChatId;
    readonly hostUserId: UserId;
    readonly anchorPersonaId: PersonaId | null;
    readonly presentHumanUserIds: readonly UserId[];
    readonly humanSeats: readonly HumanSeatPersona[];
  },
): Promise<AssemblePersona | null> {
  const foreign = await deps.resolveForeignInputs({
    chatId: args.chatId,
    runAsUserId: args.hostUserId,
    anchorPersonaId: args.anchorPersonaId,
    presentHumanUserIds: args.presentHumanUserIds,
    humanSeats: args.humanSeats,
    // A card DISPLAY has no triggering human at all. Only `personas.anchor` is read here.
    trigger: { kind: "none" },
    voice: "anchor",
  });
  return foreign.personas.anchor;
}

// An unclamped `limit` is a DoS surface (an unbounded SQL `.limit()`), not an authz hole. The ceiling is the
// shared `CHAT_MESSAGE_LIST_MAX_LIMIT` (`@orb/contracts/chat`); the `Math.min` is the backstop for internal
// callers that bypass the transport `.max()` trust boundary.
const DEFAULT_LIMIT = 50;

/** `listMessages` — a paged canon read (each slot joined to its selected variant), chronological, + the
 *  page's identity producer (`MessagesPage.identities`, D137). The `excludedFromPrompt` flag rides each `MessageView`.
 *
 *  D16 join-history clamp: the window's floor is the CALLER's `historyFloorSeq` (stamped by the chokepoint) —
 *  a `from-join` member never receives a row below their own `joinSeq`. Pagination stays honest: a
 *  `beforeSeq` cursor at/below the floor simply matches nothing, so the caller gets an EMPTY page (the
 *  same terminal signal an exhausted backward walk gives), never a fabricated one. */
function createListMessages(ctx: ReadContext, deps: ReadDeps): ChatService["listMessages"] {
  return async ({ principal, chatId, beforeSeq, afterSeq, limit }: ListMessagesParams): Promise<HistoryPage> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    const pageSize = Math.min(limit ?? DEFAULT_LIMIT, CHAT_MESSAGE_LIST_MAX_LIMIT);
    const page = await loadMessagesPage(ctx.db, chatId, {
      beforeSeq,
      afterSeq,
      ascending: afterSeq !== undefined,
      limit: pageSize,
      floorSeq: membership.historyFloorSeq,
    });
    // Backward pages need reversal; the forward query already returns chronological rows.
    // The §3.6 MEMBER-STRIP trust boundary: hidden-class spans never reach a NON-HOST viewer's payload
    // (a client-only hide would leak the truth bytes in the wire). The host reads unstripped — the reveal
    // eye / standing-lie inventory are host-plane reads over the full body. P3: on a DECEPTION-active game the
    // member also loses the reasoning channel (resolved once per read via the injected rpg op — `false` for a
    // non-game / non-deception chat, so no regression). The host bit is the PROJECTION class's
    // `viewerReadsHidden` (D110 — the DATA-PROJECTION class): a byte-selection verdict is homed ONCE, so this
    // page's strip can never drift from the bus replay's or the turn return's.
    const chronological = afterSeq === undefined ? page.reverse() : page;
    const readsHidden = viewerReadsHidden(membership);
    const reasoningHostOnly = readsHidden ? false : await resolveReasoningHostOnly(ctx, chatId);
    const projected = readsHidden ? chronological : chronological.map((v) => projectViewForMember(v, reasoningHostOnly));
    const messages = await positionCanonPage(ctx.db, chatId, membership.historyFloorSeq, projected);
    const participants = await deps.loadParticipantViews(chatId);
    const identities = await loadChatIdentityProducer(ctx.ownerReads, { participants, messages, anchorPersonaId: membership.chat.anchorPersonaId });
    const firstSeq = messages[0]?.seq ?? (afterSeq === undefined ? beforeSeq : afterSeq + 1);
    const lastSeq = messages.at(-1)?.seq ?? (beforeSeq === undefined ? afterSeq : Math.max(0, beforeSeq - 1));
    const cursors = await loadPageCursors(ctx.db, chatId, { firstSeq, lastSeq, floorSeq: membership.historyFloorSeq });
    return { messages, identities, ...cursors };
  };
}

/** `listMessageVariants` — the full sibling-variant set for one slot, ordered by idx, no content. A
 *  foreign-chat/unknown `messageId` collapses to a leak-free NOT_FOUND.
 *
 *  D16: the set is FLOORED at the caller's own `historyFloorSeq`. No content crosses here, but the
 *  ids and the swipe COUNT are exactly the identifiers the floored `listMessages` withholds — an unfloored
 *  read let a `from-join` member name any pre-join slot and learn its shape. The floor rides the persistence
 *  WHERE (`loadMessageVariantSummaries`) rather than a check here, so a below-floor slot is byte-identical to
 *  an absent one on this path and the next caller of that query inherits the belt. */
function createListMessageVariants(ctx: ReadContext): ChatService["listMessageVariants"] {
  return async ({ principal, chatId, messageId }: ListMessageVariantsParams): Promise<MessageVariantSummary[]> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    const rows = await loadMessageVariantSummaries(ctx.db, chatId, messageId, membership.historyFloorSeq);
    if (rows.length === 0) {
      throw new ChatNotFoundError(chatId);
    }
    return rows;
  };
}

/** `resolveAuthorRenderPolicy` — the card frame's policy read: a present seat's own policy, else the room's narrator
 *  policy for an id this room's canon proves is a narrator author (`stampsNarratorRowOf` plus the synthetic flag), else nothing. A narrator row
 *  from before a host handoff carries the earlier host's group character, so it takes the present room's rule as the
 *  transcript row does. A group character never holds a seat (`seatableCharacterIds`), so the seat read cannot stand
 *  in for it. */
function createResolveAuthorRenderPolicy(ctx: ReadContext, deps: ReadDeps): ChatService["resolveAuthorRenderPolicy"] {
  return async ({ principal, chatId, characterId }: ResolveAuthorRenderPolicyParams): Promise<RenderPolicy | undefined> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    const participants = await deps.loadParticipantViews(chatId);
    const seat = participants.find((participant) => participant.characterId === characterId);
    if (seat !== undefined) {
      return seat.renderPolicy;
    }
    const narrator = resolveNarratorRenderPolicy(participants);
    if (
      narrator !== undefined &&
      (await stampsNarratorRowOf(ctx.db, chatId, characterId, membership.historyFloorSeq)) &&
      (await ctx.ownerReads.characters([characterId])).get(characterId)?.synthetic === true
    ) {
      return narrator.renderPolicy;
    }
    return undefined;
  };
}

/** SHAPE the NEXT turn's wire history off the current canon — the one preamble `previewAssembly`,
 *  `getShapeTrace` and `previewContextFit` share (no user input, no group nudge, primary speaker / merged):
 *  the same `toShapeCanon` → `shapeTurn` the pipeline runs, minus the per-speaker round machinery. Returns
 *  the loaded canon beside the shaped result (the fit's boundary resolution needs both). */
/** `listEffectiveRegex` — WHAT REGEX RUNS IN THIS ROOM, in run order, by tier.
 *  The room's Regex section is its only consumer.
 *
 *  HOST-ONLY under D19, and the gate is the shape of the answer, not a policy bolted onto it: the union
 *  resolves under the host's frozen `runAsUserId`, so three of its four tiers ARE the host's library
 *  (global / their preset / the seated cards they own). A member has no parameter on any of them and must
 *  not learn what the host owns — they read the room's own tier through `regex.listForChat` (member-gated,
 *  room-public) instead.
 *
 *  IT RESOLVES THROUGH `resolveRoomInputs` (the preview preamble minus the connection), deliberately: the
 *  section is an HONESTY INSTRUMENT in exactly the sense the previews are. The tier list must name the preset the TURN would assemble (including the rpg
 *  GM redirect) and the characters the TURN would seat, or a host bisecting a weird room would be switching
 *  levers on a set the next reply does not use. Sharing the preamble is what makes that structural. Listing
 *  scripts calls no model, so a room with no chat connection bound still answers.
 *
 *  The pure resolver answers both halves at once (`substrate/regex-tier::resolveRegexTiers`) — the same
 *  function the turn's union comes out of — so the section and the wire can never disagree about run order. */
function createListEffectiveRegex(ctx: ReadContext, deps: ReadDeps): ChatService["listEffectiveRegex"] {
  return async ({ principal, chatId }: ListEffectiveRegexParams): Promise<EffectiveRegexView> => {
    const { chat } = await requireHost(ctx, principal, chatId);
    const inputs = await resolveRoomInputs(ctx, deps, chatId, { anchorPersonaId: chat.anchorPersonaId });
    return resolveRegexTiers(
      {
        ...(await ctx.resolveRegexSources({
          ownerId: inputs.hostUserId,
          presetId: inputs.foreign.presetId ?? null,
          characterIds: inputs.characterIds,
          chatId,
        })),
        allow: regexAllowOf(inputs.metadata),
      },
      // THE PRESET TIER'S NAME comes off the SAME resolution the sources' `presetId` does, which is
      // the preview preamble's — the GM redirect included. Naming it here rather than client-side is the
      // whole point: the section's only other route to a preset name is the viewer's own active preset,
      // which on a game chat is not the preset this room assembles.
      { preset: inputs.foreign.presetName ?? null },
    );
  };
}

/** `listDisplayScripts` — the display-pass set one viewer's transcript renders through (D121-E as amended by
 *  the two-axis ruling).
 *
 *  A display script runs where it is attached, resolved exactly as the turn resolves its prompt-side union
 *  (`resolveHostTierRegexEntries`: global, preset, each seat, the room, under the host, with the room's levers
 *  and its master), then the viewer's own globals last, so a viewer can always counter-style what the room
 *  draws. SECURITY: the room's tiers are the host's library. A non-host member receives them while the room
 *  shares them, which is the default (owner ruling): `resolveHostDisplayScripts` reads an absent setting as
 *  shared and only the host's explicit off as withheld. Sharing hands a member the patterns and replacement text
 *  of the host's display scripts attached to this room's tiers, and nothing from a tier the room's levers turn
 *  off or from a script attached elsewhere. Off, a member receives none of them. Membership is read per call, so
 *  a departed member reads nothing. A host's own globals are already the room's global tier, so the viewer tier
 *  is not added again for the host: the room's levers govern them there. `chatId: null` (a surface outside any
 *  room) reads the viewer's globals. */
function createListDisplayScripts(ctx: ReadContext, deps: ReadDeps): ChatService["listDisplayScripts"] {
  return async ({ principal, chatId }: ListDisplayScriptsParams): Promise<RegexDisplayEntry[]> => {
    const viewer = principal.userId;
    let room: RegexDisplayEntry[] = [];
    let viewerIsHost = false;
    if (chatId !== null) {
      const membership = await requireParticipant(ctx, principal, chatId);
      viewerIsHost = hostUserIdOf([{ role: membership.role, userId: viewer }]) === viewer;
      if (viewerIsHost || resolveHostDisplayScripts(membership.chat.metadata.hostDisplayScripts)) {
        room = await roomDisplayEntries(ctx, deps, chatId, membership.chat.anchorPersonaId);
      }
    }
    const own = viewerIsHost ? [] : (await ctx.resolveRegexSources({ ownerId: viewer, presetId: null, characterIds: [], chatId: null })).hostGlobal;
    const seen = new Set(room.map((entry) => entry.script.id));
    const entries = [...room, ...own.filter((script) => !seen.has(script.id)).map((script): RegexDisplayEntry => ({ script, from: REGEX_VIEWER_SOURCE }))];
    return entries.filter(({ script }) => drawsOnDisplay(script));
  };
}

/** The room's resolved tiers in run order, through the preview preamble the room's Regex section reads, so the
 *  display set and the section name the same preset and seats. A hostless room has no tiers to draw. */
async function roomDisplayEntries(ctx: ReadContext, deps: ReadDeps, chatId: ChatId, anchorPersonaId: PersonaId | null): Promise<RegexDisplayEntry[]> {
  if (hostUserIdOf(await loadParticipants(ctx.db, chatId)) === null) {
    return [];
  }
  const inputs = await resolveRoomInputs(ctx, deps, chatId, { anchorPersonaId });
  const sources = await ctx.resolveRegexSources({
    ownerId: inputs.hostUserId,
    presetId: inputs.foreign.presetId ?? null,
    characterIds: inputs.characterIds,
    chatId,
  });
  return resolveHostTierRegexEntries({ ...sources, allow: regexAllowOf(inputs.metadata) });
}

/** The EPHEMERAL `PROMPT_HISTORY` leg's env for a PREVIEW build — the same seams a real turn supplies
 *  (`engine/pipeline::promptHistoryEnv`), so what the host reads in `previewAssembly`/`getShapeTrace`/
 *  `previewContextFit` is what the wire would carry. A preview that skipped the leg would show the host a
 *  history the model will never see, which is precisely the lie these reads exist to prevent. `null` when
 *  the host tier resolved no scripts (byte-identical, zero cost). */
function previewPromptHistoryEnv(
  ctx: ReadContext,
  assembleContext: AssembleContext,
  inputs: PreviewInputs,
  memo: PromptHistoryMemo | null,
): PromptHistoryRegexEnv | null {
  const scripts = assembleContext.hostTierRegexScripts ?? [];
  if (scripts.length === 0) {
    return null;
  }
  return {
    scripts,
    macroCtx: ctx.assembly.buildTurnMacroContext({ assembleCtx: assembleContext, model: inputs.model, chatId: inputs.chatId, random: PREVIEW_RANDOM }),
    openRegexPass: ctx.openRegexPass,
    onScriptFailure: (err, script) =>
      getLog(ctx.logger).warn(
        { err, pass: "prompt", findRegex: script.findRegex },
        "chat: prompt-history regex script failed in a preview build (D53 watchdog)",
      ),
    room: assembleContext.hostTierRegexRoom ?? NO_SEATS,
    // A preview shows the next fresh turn, never a continue.
    continuing: false,
    memo,
  };
}

/** Who speaks in a preview: the primary, as {@link buildPreviewContext} shaped the layout for it. */
function previewVoice(assembly: ChatAssemblyOps, layout: AssembleContext, output: PreviewInputs["group"]["output"]): AssembleContext {
  const primary = layout.speakerRefs?.[0];
  return primary === undefined ? layout : assembly.voiceContextForSpeaker(layout, { ref: primary, output, cardScope: "merged" });
}

async function shapeNextTurn(
  ctx: ReadContext,
  args: {
    readonly chatId: ChatId;
    readonly inputs: PreviewInputs;
    readonly assembleContext: Awaited<ReturnType<ChatContext["gatherAssembleContext"]>>;
    readonly assembled: AssembledPrompt;
    /** The room's memo of the prompt-history leg, for a read every member repeats; `null` runs the leg fresh. */
    readonly historyMemo: PromptHistoryMemo | null;
    /** The tools the next turn offers ({@link buildPreviewContext}). */
    readonly turnTools: PreviewTurnTools;
    /** The render env the preview's prompt rendered with, which renders the turn's breakers too. */
    readonly render: MacroRenderEnv;
  },
): Promise<{
  canon: readonly MessageView[];
  rows: ReturnType<ChatAssemblyOps["toShapeCanon"]>;
  shape: Parameters<typeof shapeConvertFit>[0]["shape"];
  route: PreviewRoute;
  /** The params the next turn runs under ({@link chatTurnAsk}). */
  params: UserIntent;
}> {
  const { chatId, inputs, assembleContext, assembled, historyMemo } = args;
  // The per-chat macro name producer over the full canon — resolves each history row's own macro stamps
  // (client-display parity), exactly as the engine builds it for a real turn.
  // the fit preview returns NUMBERS + one boundary id, never canon bytes: the canon is token-counted and discarded. The fit budget is deliberately room-wide (one shared window), and the boundary id is the ratified id plane.
  const canon = await loadCanonHistory(ctx.db, chatId);
  const historyMacroNames: HistoryMacroNames = buildIdentityNameContext(await loadChatIdentityProducer(ctx.ownerReads, { messages: canon }));
  const inChatInjections = turnInChatInjections(assembleContext, assembled);
  const { ask, intent: params } = await nextTurnAsk(ctx, inputs, { assembleContext, tools: args.turnTools, inChatInjections, render: args.render });
  const route = previewRouteOf(ctx, ask);
  // The SAME turns reads the turn makes (`engine/pipeline.ts`), off the route the turn is sent on: an estimated local
  // floor lets the preset's level through and an estimated prefill cell continues, so a raw-floor read here would show
  // folds the wire never has.
  const level = turnsLevelFor(route.capability, params.advanced?.roleHandling);
  // The turn's cue replay, resolved the way `fitShapedHistory` resolves the carry.
  const cueReplay = await cueReplayFor(route.systemRows, resolveCarryReasoning(params, route.capability.generation, []), () => loadCanonCues(ctx.db, chatId));
  const rows = assembled.sendHistory
    ? ctx.assembly.toShapeCanon(canon, assembleContext, historyMacroNames, previewPromptHistoryEnv(ctx, assembleContext, inputs, historyMemo))
    : [];
  const shape = (shapeRows: ReturnType<ChatAssemblyOps["toShapeCanon"]>): ReturnType<ChatAssemblyOps["shapeTurn"]> =>
    ctx.assembly.shapeTurn({
      canon: shapeRows,
      appendUserTurn: null,
      injections: inChatInjections,
      // The room's own output axis (see `buildPreviewContext`) — a narrator preview shapes its history as the
      // narrator turn will. `cardScope`/`scopedTargetId` stay pinned (merged / no fold): narrator is always merged,
      // and a shapeless peek makes no per-speaker scoped selection, so per-speaker rooms stay byte-identical.
      output: inputs.group.output,
      cardScope: "merged",
      scopedTargetId: null,
      namesBehavior: assembleContext.promptConfig.namesBehavior ?? DEFAULT_NAMES_BEHAVIOR,
      speakers: { user: assembleContext.activePersona?.name ?? DEFAULT_PERSONA_NAME, assistant: assembleContext.character.name },
      multiHuman: assembleContext.multiHuman === true,
      // The preview voices the primary's turn, with the cue a turn carries when its system block names no speaker.
      groupNudge: ctx.assembly.speakerCue(assembleContext, previewVoice(ctx.assembly, assembleContext, inputs.group.output)),
      cueReplay,
      assistantPrefill: route.assistantPrefill,
      convertsToEmptyWireRow,
      // The same two system-row facts the turn reads. The preview must show the SAME delivery the wire carries —
      // this read is what a host debugs the prompt with, so a divergence would make the trace lie about the role
      // sequence and the fold reasons.
      midConversationSystem: level.midConversationSystem,
      historySystemRows: level.historySystemRows,
      roleHandlingLevel: roleLevelFor(route.capability, params.advanced?.roleHandling),
      replayToolMessageIds: replayToolMessageIds(canon, route.toolsCarried),
      squashSystemMessages: params.advanced?.squashSystemMessages,
      prose: assembleContext.prose,
    });
  return { canon, rows, shape, route, params };
}

/** Run the SAME SHAPE → CONVERT → FIT sequence the engine's turn pipeline runs over the stored rows: the budget
 *  is the model window soft-capped by the preset's `maxContextTokens`, reserving the materialized output
 *  budget + the assembled system tokens. One home for the preview reads that need a boundary/ceiling.
 *
 *  CONVERT PRECEDES FIT HERE TOO (the read-side half of the turn's ordering). The fitter prices WIRE TEXT, and the
 *  conversion is lossy on purpose: a stored `:::card` body collapses to `[card: Title]`, a choices block
 *  drops entirely, a display-only image becomes a short marker. Pricing the RAW shaped rows — which is what
 *  this did — charged the preview for multi-KB bodies the provider never receives, so on a card-heavy or
 *  choices-heavy chat `previewContextFit` reported rows as out of context that the very next turn keeps, and
 *  the transcript divider drew its line in the wrong place. Both halves now come from the ONE
 *  `substrate/wire-history` module the pipeline calls, so the preview's fit input IS the turn's fit input.
 *
 *  ASYNC because the conversion resolves user-attachment media (`resolveImageUrl`) — the same per-row cost
 *  the turn pays, and zero I/O on a history with no attachment. */
async function fitShapedHistory(args: {
  readonly assembly: ChatAssemblyOps;
  readonly assembleContext: Awaited<ReturnType<ChatContext["gatherAssembleContext"]>>;
  readonly assembled: AssembledPrompt;
  /** The stored rows, the turn's SHAPE over them and the route it is sent on ({@link shapeNextTurn}). */
  readonly next: Pick<Awaited<ReturnType<typeof shapeNextTurn>>, "rows" | "shape" | "route" | "params">;
  /** The CONVERT env — the previews' twin of the turn's (`runTurnPipeline`), resolved under the HOST because
   *  every preview already is (`resolvePreviewInputs`: connection, preset, `{{user}}`). */
  readonly convert: {
    readonly quality: NonNullable<ForeignInputs["chatBehavior"]>["attachmentQuality"];
    readonly chatId: ChatId;
    /** The rpg gather's keep-last-X card window; `undefined` on a non-game chat ⇒ no window (ABSENT ≠ ZERO). */
    readonly cardKeepLastX: number | undefined;
    /** The loaded canon — read only for the assistant-authored set the attachment rule needs. */
    readonly canon: readonly MessageView[];
  };
  readonly ctx: ReadContext;
  readonly signal: AbortSignal;
}): Promise<{
  shaped: ReturnType<ChatAssemblyOps["shapeTurn"]>;
  fitted: ReturnType<ChatAssemblyOps["fitHistory"]>;
  budget: ReturnType<ChatAssemblyOps["buildHistoryBudget"]>;
  countMechanism: TokenCountMechanism;
}> {
  const { params } = args.next;
  const { capability, toolsCarried, attachmentVerdict, passageCounter } = args.next.route;
  const carriesConversation = resolveCarryReasoning(params, capability.generation, []) === "conversation";
  const systemTokens = estimateTokens([args.assembled.static, args.assembled.dynamic].join("\n\n"));
  const budget = args.assembly.buildHistoryBudget({
    windowTokens: capability.generation.context.window,
    maxInputTokens: maxInputTokensOf(capability.generation),
    maxContextTokens: params.maxContextTokens,
    maxOutputTokens: params.maxOutputTokens,
    systemTokens,
    outputCeiling: outputCeilingOf(capability),
  });
  const convertEnv: Parameters<typeof buildWireHistory>[0] = {
    fit: args.assembly,
    toolsOk: toolsCarried,
    carryToolReasoning: carriesConversation,
    reasoningReplay: reasoningReplayOf(capability.generation),
    attachmentVerdict,
    attachmentRoomTokens: args.assembly.historyRoomTokens(budget),
    resolveImageUrl: (ref) => args.ctx.resolveImageUrl({ chatId: args.convert.chatId, ref, quality: args.convert.quality, signal: args.signal }),
    cardKeepLastX: args.convert.cardKeepLastX,
    canon: args.convert.canon,
    // §8.8: the preview prices the SAME rows the next turn sends, so it resolves the carry rung the way
    // the turn will (`resolveCarryReasoning`, the one policy home) and reads the replay material only on
    // the `conversation` rung. Warnings are the TURN's to raise, so the sink is a throwaway here.
    reasoningByMessage: carriesConversation
      ? await loadCanonReasoningParts(args.ctx.db, args.convert.chatId)
      : new Map<MessageId, readonly ChatReasoningPart[]>(),
    // The preview prices what the turn sends; a route that takes no provider items has them stripped after this.
    providerItemsByMessage: await loadCanonProviderItems(args.ctx.db, args.convert.chatId),
    // §6.7: the SAME fence input the turn passes, from the SAME query — a preview that priced an
    // assistant-row picture differently from the turn would put the transcript divider in the wrong place
    // on exactly the chats this feature creates. LAZY: untouched on a history with no model-emitted image.
    loadInlineReplyAssetIds: () => loadInlineReplyAssetIds(args.ctx.db, args.convert.chatId),
  };
  const { shaped, fitted, fitBudget, countMechanism } = await shapeConvertFit({
    fit: args.assembly,
    passage: { counter: passageCounter, system: [args.assembled.static, args.assembled.dynamic], signal: args.signal },
    canon: args.next.rows,
    shape: args.next.shape,
    convert: (rows) => buildWireHistory(convertEnv, rows),
    budget,
  });
  return { shaped, fitted, budget: fitBudget, countMechanism };
}

/** Is the fit's ceiling a GUESS rather than the connected model's real window? True only when the window's winning
 *  attempt is a guess ({@link isWindowGuessed}: an OR catalog that couldn't be fetched, a BYO endpoint with no
 *  declared window) AND that guessed window is what actually BINDS: a preset
 *  `maxContextTokens` at or below it is the user's own declared cap, which is real truth and wins the `min()`,
 *  so the ceiling is honest even though the model's window isn't known. */
function ceilingIsEstimated(read: GenerationRead, maxContextTokens: number | undefined): boolean {
  if (!isWindowGuessed(read)) {
    return false;
  }
  return maxContextTokens === undefined || maxContextTokens > read.generation.context.window;
}

/** The `history` row of the budget breakdown, derived from the FIT result. Counts ONLY the id-bearing kept
 *  rows — the canon turns. The id-less rows in the fitted history are the spliced injections, which are each
 *  accounted under their OWN source (steering / world-info / game-state), so the six rows stay disjoint and
 *  `Σ tokens` never double-counts an injection. (A squash that merged an injection INTO an adjacent canon row
 *  leaves those bytes on both sides of that split — the local estimate is advisory, never billing truth.)
 *
 *  `rows` is the same set, one entry per kept turn — the history PIVOT's materialized rows in the preset
 *  editor's bound readout (D121-G). Labelled by the wire row's own SPEAKER NAME where it carries one (the
 *  `completion` names behavior stamps it), else its role: the row's identity is what ST's panel shows, and
 *  the role is the fact every wire carries. Content-free — cost only. */
function historyBudgetRow(fitted: ReturnType<ChatAssemblyOps["fitHistory"]>): HistoryBudgetInput {
  const canonRows = fitted.history.filter((row) => row.messageId !== undefined);
  return {
    usedTokens: canonRows.reduce((sum, row) => sum + estimateTokens(row.content), 0),
    keptCount: canonRows.length,
    droppedCount: fitted.droppedCount,
    rows: canonRows.map((row) => ({ label: row.name ?? row.role, tokens: estimateTokens(row.content) })),
  };
}

/** `previewAssembly` — the BUILD product + the debug trace + the per-source CONTEXT BUDGET for a hypothetical
 *  turn. HOST/ADMIN (`requireHost`, matrix `previewAssembly: "host"`): the assembled prompt merges every roster
 *  member's card at FULL fidelity — exposing it to a plain member would bypass the D22 `memberCardVisibility`
 *  clamp (a member reading another member's private card fields).
 *
 *  The BUDGET is the Preview tab's stacked bar (D-4): the BUILD walk's slices grouped by `AssemblySource`, plus
 *  the `history` row from the SAME shape→fit the next real turn runs — so the panel's numbers and the wire's
 *  numbers are the same numbers, which is the entire point of a host honesty instrument. It ALSO carries the
 *  same bytes partitioned by PROMPT SECTION (`budget.sections`, D121-G) — the preset editor's bound Prompt
 *  readout prices its rack rows off that projection while this tab reads `sources`: one read, two projections.
 *
 *  THE OVERRIDE (`presetOverride`): the preset editor inspects a preset the room has NOT adopted, so the read
 *  assembles this room as if that preset were active — the same `ResolveForeignInputsOp.presetOverride` seam
 *  `previewActionTemplates` rides, with the same safety (compose resolves it owned-or-system UNDER THE HOST and
 *  degrades to the host's own default on a stale/unowned id). Absent ⇒ byte-identical to every prior preview. */
function createPreviewAssembly(ctx: ReadContext, deps: ReadDeps): ChatService["previewAssembly"] {
  return async ({ principal, chatId, presetOverride, timeZone, signal }: PreviewAssemblyParams): Promise<AssemblyPreview> => {
    const membership = await requireHost(ctx, principal, chatId);
    const inputs = await resolvePreviewInputs(ctx, deps, chatId, {
      anchorPersonaId: membership.chat.anchorPersonaId,
      signal,
      ...(presetOverride === undefined ? {} : { presetOverride }),
    });
    const macros = buildPreviewMacros(ctx, inputs);
    const registry = macros?.registry ?? null;
    const { assembleContext, cardKeepLastX, turnTools } = await buildPreviewContext(ctx, inputs, chatId, { deps, macros, timeZone, signal });
    const { prompt, slices } = ctx.assembly.buildPromptWithSlices(inputs.foreign.promptConfig, assembleContext, previewRender(registry));
    const { canon, ...next } = await shapeNextTurn(ctx, {
      chatId,
      inputs,
      assembleContext,
      assembled: prompt,
      historyMemo: null,
      turnTools,
      render: previewRender(registry),
    });
    const {
      fitted,
      budget: fitBudget,
      countMechanism,
    } = await fitShapedHistory({
      assembly: ctx.assembly,
      assembleContext,
      assembled: prompt,
      next,
      convert: { chatId, cardKeepLastX, canon, quality: inputs.foreign.chatBehavior?.attachmentQuality },
      ctx,
      signal,
    });
    const budget = ctx.assembly.buildAssemblyBudget({
      slices,
      // The RACK the readout draws — the RESOLVED config (the override's, when one was passed), never the
      // caller's idea of it: the section ids the costs key on must be the ids this build actually walked.
      sections: inputs.foreign.promptConfig.sections,
      history: historyBudgetRow(fitted),
      // `null` ⇒ no trustworthy ceiling (no window + no soft cap) ⇒ `0`, the wire's "unbounded" (the bar then
      // renders proportions with no ratio) — never a fabricated number.
      ceilingTokens: fitted.ceilingTokens ?? 0,
      reserveOutputTokens: fitBudget.reserveOutputTokens,
      limit: ctx.assembly.contextLimitOf(fitBudget, windowSourceOf(next.route.capability)),
      ceilingEstimated: ceilingIsEstimated(next.route.capability, assembleContext.promptConfig.params.maxContextTokens),
      countMechanism,
    });
    // Route through the host-audience redaction seam (D59). The verdict is DERIVED
    // from the membership `requireHost` already loaded (no second read) — provably `true` today, but if this
    // gate is ever relaxed to `requireParticipant` the elision inherits automatically (the structural belt: a
    // host-ring `audience:"host"` injection can never leak through a snapshot-serving projection).
    return { prompt, trace: prompt.trace, budget };
  };
}

/** `getShapeTrace` — the content-free SHAPE trace for the next-turn shaping of the current canon.
 *  HOST/ADMIN (`requireHost`): the SHAPE-phase debug surface, gate-classified `host` in the auth matrix.
 *  Re-runs SHAPE on demand through the turn's own SHAPE → CONVERT → FIT ({@link fitShapedHistory}), so a chat whose
 *  squashed run overruns the window traces the survivors the turn shapes, then projects the stage snapshots + the
 *  resolved breakpoint offset onto the content-free `ShapeTrace` — no content bytes by construction, nothing persists (the `previewAssembly` dry-run frame). */
function createGetShapeTrace(ctx: ReadContext, deps: ReadDeps): ChatService["getShapeTrace"] {
  return async ({ principal, chatId, signal }: GetShapeTraceParams): Promise<ShapeTrace> => {
    const membership = await requireHost(ctx, principal, chatId);
    const inputs = await resolvePreviewInputs(ctx, deps, chatId, {
      anchorPersonaId: membership.chat.anchorPersonaId,
      signal,
    });
    const macros = buildPreviewMacros(ctx, inputs);
    const registry = macros?.registry ?? null;
    const { assembleContext, cardKeepLastX, turnTools } = await buildPreviewContext(ctx, inputs, chatId, { deps, macros, signal });
    const assembled = ctx.assembly.buildPrompt(inputs.foreign.promptConfig, assembleContext, previewRender(registry));
    // SHAPE the next-turn peek — the trace describes how the CURRENT canon shapes for the next turn.
    const { canon, ...next } = await shapeNextTurn(ctx, {
      chatId,
      inputs,
      assembleContext,
      assembled,
      historyMemo: null,
      turnTools,
      render: previewRender(registry),
    });
    const { shaped } = await fitShapedHistory({
      assembly: ctx.assembly,
      assembleContext,
      assembled,
      next,
      convert: { chatId, cardKeepLastX, canon, quality: inputs.foreign.chatBehavior?.attachmentQuality },
      ctx,
      signal,
    });
    return ctx.assembly.buildShapeTrace(shaped.stages, shaped.cacheBreakpointFromEnd, shaped.breakpointDecision);
  };
}

/**
 * `getVariantWire` — the per-variant WIRE RECORD: what ONE PAST generation actually sent, read straight off
 * `message_variants` (`promptSnapshot`/`params`/`macroDraws`). The RETROSPECTIVE member of the preview family:
 * `previewAssembly` renders the next turn, this replays a committed one. Nothing re-renders and nothing persists —
 * a pure read of bytes the engine already stamped, so the answer is byte-faithful to what the model saw
 * (a re-render against today's preset/roster would be a different prompt wearing a past turn's name).
 *
 * HOST/ADMIN (`requireHost`, matrix `getVariantWire: "host"`) — the SAME D22/§3.6/D16 rationale that gates
 * `previewAssembly`, applied to a STORED prompt: the snapshot carries the
 * roster's cards at FULL fidelity, the hidden-class spans the member strip removes (the wire projection rides
 * them verbatim), and the whole assembled history — including slots below a clamped member's D16 floor.
 * Reading a PAST prompt must not be the cheap way around the host-gated previews.
 *
 * TENANCY: `loadVariantWire` scopes the variant through its `messages.chatId` join, so a variant belonging to
 * ANOTHER chat is unreachable even for a caller who legitimately hosts the chatId they passed — it collapses
 * to the same leak-free {@link ChatNotFoundError} an unknown id gives (never "wrong chat", which would confirm
 * the variant exists). PROBED in the cross-tenant sweep.
 */
function createGetVariantWire(ctx: ReadContext): ChatService["getVariantWire"] {
  return async ({ principal, chatId, variantId }: GetVariantWireParams): Promise<VariantWireView> => {
    await requireHost(ctx, principal, chatId);
    const wire = await loadVariantWire(ctx.db, chatId, variantId);
    if (wire === undefined) {
      throw new ChatNotFoundError(chatId);
    }
    return wire;
  };
}

/** `previewContextFit` — the PRESENT-TENSE fit budget for the current canon against the host's effective
 *  preset + resolved capability. MEMBER-gated (`requireParticipant`): unlike `getShapeTrace` it
 *  returns no per-stage row counts (no merged-card leak) — only the boundary id + budget numbers the
 *  transcript divider renders. Reuses the SAME `resolvePreviewInputs` → `buildPrompt` → `toShapeCanon` →
 *  `shapeTurn` preamble the SHAPE trace uses, then runs the SAME `fitHistory` over the SAME budget
 *  (`buildHistoryBudget` off `promptConfig.params`, `systemTokens` = the same estimator sum the engine
 *  pipeline computes) — so `boundaryMessageId` equals the `contextBoundaryMessageId` the next real turn
 *  stamps on canon. Nothing persists. */
/** Resolve the `ContextFitPreview` — now UNIFORM across the API axis, because covered turns are EXCLUDED from the
 *  shaped history at the domain assembly seam (toShapeCanon), so the fit runs over the POST-MARKER window on every
 *  source. The divider's edge is TRUE to the wire on both paths:
 *   • a summary covers the span → the boundary is the earliest row still in the prompt above the coverage point:
 *     the deeper of (the first row past coveragePoint) and (the fit boundary, when a tiny window trims further).
 *     The marker stands in for everything at/below it, so the memory fact shows.
 *   • no summary → the plain fit boundary (byte-identical to the `contextBoundaryMessageId` the next turn stamps).
 *  The summary is member-safe (built from prompt-eligible rows only), so `requireParticipant` is the correct gate. */
function resolveContextFitPreview(
  contextLimitOf: ChatAssemblyOps["contextLimitOf"],
  env: {
    readonly fitted: ReturnType<ChatAssemblyOps["fitHistory"]>;
    readonly budget: ReturnType<ChatAssemblyOps["buildHistoryBudget"]>;
    readonly canon: readonly MessageView[];
    readonly compactSummary: string | null;
    readonly coveragePoint: number | null;
    /** The connected model's window was a guess, so the divider's "N of M used" must say so (same verdict the
     *  Preview tab's budget carries — one rule, both surfaces). */
    readonly ceilingEstimated: boolean;
    /** The source that won the window the fit ran against (`windowSourceOf`: after `windowForPreset`, a preset's Max
     *  context is the `preset-window` attempt). */
    readonly windowSource: FactSource | null;
    /** How the fit counted `usedTokens`, so the divider's figure never reads as measured when it is the estimate. */
    readonly countMechanism: TokenCountMechanism;
  },
): ContextFitPreview {
  const { fitted, canon, compactSummary, coveragePoint } = env;
  const hasSummary = compactSummary !== null && compactSummary.length > 0;
  const common = {
    // The system prompt plus the kept history: the same total the Preview bar draws against the same room.
    usedTokens: env.budget.systemTokens + fitted.usedTokens,
    ceilingTokens: fitted.ceilingTokens ?? 0,
    ceilingEstimated: env.ceilingEstimated,
    countMechanism: env.countMechanism,
    reserveOutputTokens: env.budget.reserveOutputTokens,
    limit: contextLimitOf(env.budget, env.windowSource),
  };
  if (!hasSummary) {
    return { ...common, boundaryMessageId: fitted.earliestKeptMessageId, compactSummary: null };
  }
  // A covering marker exists: the boundary is the earliest row STILL in the prompt above the coverage point.
  // The fit boundary (when a small window trimmed post-marker rows) is deeper and wins; otherwise the first row
  // just above the coverage point (the agent-sdk / full-window norm, where the fit dropped nothing).
  const firstAboveCoverage = canon.find((m) => !isCoveredByCompaction(m.seq, coveragePoint))?.id ?? null;
  const boundaryMessageId = fitted.earliestKeptMessageId ?? firstAboveCoverage;
  return { ...common, boundaryMessageId, compactSummary: boundaryMessageId !== null ? compactSummary : null };
}

const NO_CONNECTION = "no-connection" satisfies UnavailableCause;
const CONTEXT_FIT_UNBOUND: ContextFitUnbound = { unbound: true };

// The room-wide half of a fit: everything but the checkpoint clamp, which is the caller's own.
type RoomFit =
  | ContextFitUnbound
  | { readonly preview: Omit<Parameters<typeof resolveContextFitPreview>[1], "compactSummary" | "coveragePoint">; readonly chatRow: ChatRowView | undefined };

// THE FIT IS SHARED (one run per room). Every member's client asks for the fit after each turn, and each run
// passes the whole history through the host's prompt regex: concurrent reads of one room join one run, and a repeated
// read of an unchanged room reuses the room's last prompt-history output. Each caller still passes its own participant
// gate before it joins, and applies its own checkpoint clamp to the shared numbers.
function createPreviewContextFit(ctx: ReadContext, deps: ReadDeps): ChatService["previewContextFit"] {
  const flights = createSingleFlight<RoomFit>();
  const historyMemos = createPromptHistoryMemos();

  const fitRoom = async (chatId: ChatId, anchorPersonaId: PersonaId | null, signal: AbortSignal): Promise<RoomFit> => {
    // Consent first: a disabled host's connection is neither probed nor reflected back as "unbound".
    const hostUserId = await requireConsentingHost(ctx, chatId);
    // The same verdict the composer's send gate reads, so the fit and the send button agree on "unbound".
    const availability = await deps.checkSendAvailability({ funderUserId: hostUserId, signal });
    if (!availability.available && availability.cause === NO_CONNECTION) {
      return CONTEXT_FIT_UNBOUND;
    }
    const inputs = await resolvePreviewInputs(ctx, deps, chatId, { anchorPersonaId, signal });
    const macros = buildPreviewMacros(ctx, inputs);
    const registry = macros?.registry ?? null;
    const { assembleContext, cardKeepLastX, turnTools } = await buildPreviewContext(ctx, inputs, chatId, { deps, macros, signal });
    const assembled = ctx.assembly.buildPrompt(inputs.foreign.promptConfig, assembleContext, previewRender(registry));
    const { canon, ...next } = await shapeNextTurn(ctx, {
      chatId,
      inputs,
      assembleContext,
      assembled,
      historyMemo: historyMemos.forRoom(chatId),
      turnTools,
      render: previewRender(registry),
    });
    // SHAPE → CONVERT → FIT — the same sequence, in the same order, over the same rows the engine's turn pipeline
    // runs (one home: `fitShapedHistory` → `substrate/wire-history` shapeConvertFit).
    const { fitted, budget, countMechanism } = await fitShapedHistory({
      assembly: ctx.assembly,
      assembleContext,
      assembled,
      next,
      convert: { chatId, cardKeepLastX, canon, quality: inputs.foreign.chatBehavior?.attachmentQuality },
      ctx,
      signal,
    });
    return {
      preview: {
        fitted,
        budget,
        canon,
        ceilingEstimated: ceilingIsEstimated(next.route.capability, assembleContext.promptConfig.params.maxContextTokens),
        windowSource: windowSourceOf(next.route.capability),
        countMechanism,
      },
      chatRow: await loadChatRow(ctx.db, chatId),
    };
  };

  return async ({ principal, chatId, signal }: PreviewContextFitParams): Promise<ContextFitAnswer> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    const room = await flights.run(chatId, signal, (shared) => fitRoom(chatId, membership.chat.anchorPersonaId, shared));
    if ("unbound" in room) {
      return room;
    }
    // D16: the checkpoint summary distills canon from seq 1, so a clamped caller never receives it — the
    // same verdict `toChatDetail` applies to the `ChatDetailData` copy of these two fields. The fit NUMBERS stay
    // room-wide (they describe the next turn's budget, which is the host's prompt, not transcript content).
    const checkpointVisible = membership.historyFloorSeq <= NO_HISTORY_FLOOR;
    return resolveContextFitPreview(ctx.assembly.contextLimitOf, {
      ...room.preview,
      compactSummary: checkpointVisible ? (room.chatRow?.compactSummary ?? null) : null,
      coveragePoint: checkpointVisible ? (room.chatRow?.compactedAtSeq ?? null) : null,
    });
  };
}

/** WHICH stored field a `TEMPLATE_DEFS` row edits, resolved to its EFFECTIVE bytes. The registry's id is
 *  `GuidedActionKind | FormatStringKey | ProseSlotId` and nothing else disambiguates them, so the split
 *  rides `GUIDED_ACTION_KINDS` + `isPresetProseSlotId` — the same derivations the client's row model uses,
 *  never a second list of names. Blank/absent falls back to the shipped default on every arm, which is the
 *  storage semantic everywhere in this schema ("empty means the default rides"). */
function isGuidedActionKind(id: TemplateDefId): id is GuidedActionKind {
  return (GUIDED_ACTION_KINDS as readonly string[]).includes(id);
}

function actionTemplateText(config: PromptConfig, id: TemplateDefId): string {
  if (isGuidedActionKind(id)) {
    return (config.guidedActions?.[id] ?? DEFAULT_GUIDED_ACTIONS[id]).prompt;
  }
  // The framing rows: stored in `promptConfig.prose`, resolved through the ONE PROSE-1 resolver
  // so the readout can never disagree with what `assembly` actually ships.
  if (isPresetProseSlotId(id)) {
    return resolveProseText(id, config.prose);
  }
  const stored = config.formatStrings?.[id] ?? "";
  return stored.trim() === "" ? DEFAULT_FORMAT_STRINGS[id] : stored;
}

/** `previewActionTemplates` — every ACTION template of ONE preset,
 *  resolved against THIS chat, for the preset editor's BOUND readout.
 *
 *  HOST/ADMIN (`requireHost`, matrix `previewActionTemplates: "host"`): a rendered template resolves the
 *  roster's cards at FULL through its macros (`{{charsysinfo}}`/`{{description}}`/`{{persona}}`), the exact
 *  D22 bypass `previewAssembly` is gated for — the preview family is a host instrument.
 *
 *  THE OVERRIDE (`presetId`): the editor inspects a preset the chat has NOT adopted, so the read assembles
 *  this room as if that preset were active. It rides the landed `ResolveForeignInputsOp.presetOverride` seam
 *  rather than a new one, which also supplies the safety: compose resolves the id owned-or-system UNDER THE
 *  HOST and degrades to the host's own default on a stale/unowned id, so no override can read outside the
 *  host's library.
 *
 *  PLURAL BY DESIGN: the resolution is ~a dozen string renders over ONE already-built ctx, so answering for
 *  the whole registry makes the readout's row selection a pure client pick — one query per (chat, preset),
 *  one freshness row, no per-row round trip. Nothing persists (the `previewAssembly` dry-run frame). */
function createPreviewActionTemplates(ctx: ReadContext, deps: ReadDeps): ChatService["previewActionTemplates"] {
  return async ({ principal, chatId, presetId, timeZone, signal }: PreviewActionTemplatesParams): Promise<ActionTemplatesPreview> => {
    const membership = await requireHost(ctx, principal, chatId);
    const inputs = await resolvePreviewInputs(ctx, deps, chatId, {
      anchorPersonaId: membership.chat.anchorPersonaId,
      signal,
      presetOverride: presetId,
    });
    const macros = buildPreviewMacros(ctx, inputs);
    const registry = macros?.registry ?? null;
    const { assembleContext } = await buildPreviewContext(ctx, inputs, chatId, { deps, macros, timeZone, signal });
    const config = inputs.foreign.promptConfig;
    return {
      // The bindings this render actually USED — read off the same resolved ctx, so the readout's gloss can
      // NAME the resolution ("`{{user}}` → Alex") instead of claiming one happened.
      identity: { user: assembleContext.activePersona?.name ?? DEFAULT_PERSONA_NAME },
      templates: TEMPLATE_DEFS.map((def) => ({
        id: def.id,
        resolved: ctx.assembly.previewActionText(assembleContext, actionTemplateText(config, def.id), {
          model: inputs.model,
          chatId,
          random: PREVIEW_RANDOM,
          ...(registry !== null ? { registry } : {}),
        }),
      })),
    };
  };
}

/** `replayChatEvents` — resume the durable chat-bus log from a cursor (the log is append-only, so a
 *  resume is never truncated). Member-gated; the events are room-public by the bus payload allowlist.
 *
 *  D16 join-history clamp: "room-public" is scoped by the CALLER's floor, because the log carries canon
 *  CONTENT (`MessageView` payloads + raw `delta` text) — an unclamped resume from `lastEventId:"0"` replayed
 *  the whole pre-join transcript. The verdict is per-EVENT (`substrate/auth::isBelowHistoryFloor`), not a
 *  cursor clamp: `chat_events.seq` and `messages.seq` are different axes, and a POST-join edit of a PRE-join
 *  row rides a high event seq with a low view seq — a cursor floor alone would pass it straight through.
 *  A `delta` is decided the same per-row way (on the `slotSeq` its emit site stamped), NOT withheld wholesale:
 *  a replayed mid-turn token stream for a POST-join slot reaches a clamped member; one for a PRE-join slot (a
 *  host swiping an old row) does not. The LIVE half applies this identical verdict at the transport.
 *  Withheld rows leave a `seq` gap, which is correct: the cursor stays the durable `seq` the caller last saw,
 *  so a resume never re-offers a withheld row and never stalls. */
function createReplayChatEvents(ctx: ReadContext): ChatService["replayChatEvents"] {
  return async ({ principal, chatId, afterSeq }: ReplayChatEventsParams) => {
    const membership = await requireParticipant(ctx, principal, chatId);
    return await projectChatEventReplay(ctx, chatId, membership, await readEventPages(ctx.db, chatId, afterSeq ?? 0));
  };
}

/** How many log rows one read takes before the loop gets a turn. */
const EVENT_REPLAY_PAGE_ROWS = 1000;

/** Every log row after `afterSeq`, oldest-first. The driver reads synchronously and a turn's log runs to tens of
 *  thousands of rows, so one statement over all of them would hold every other request for its whole length. */
async function readEventPages(db: Db, chatId: ChatId, afterSeq: number, only?: Parameters<typeof loadChatEventPage>[2]["only"]): Promise<ChatEventLogRow[]> {
  const rows: ChatEventLogRow[] = [];
  for (let cursor = afterSeq; ; ) {
    const page = await loadChatEventPage(db, chatId, { afterSeq: cursor, limit: EVENT_REPLAY_PAGE_ROWS, ...(only === undefined ? {} : { only }) });
    rows.push(...page);
    const last = page.at(-1);
    if (last === undefined || page.length < EVENT_REPLAY_PAGE_ROWS) {
      return rows;
    }
    cursor = last.seq;
    await yieldToLoop();
  }
}

/** The one per-viewer verdict over durable log rows, shared by both replays so neither can answer differently. */
async function projectChatEventReplay(
  ctx: ReadContext,
  chatId: ChatId,
  membership: Awaited<ReturnType<typeof requireParticipant>>,
  rows: readonly ChatEventLogRow[],
): Promise<ChatBusReplayEvent[]> {
  // The host verdict here SELECTS BYTES (verbatim replay vs the §3.6 member projection) — the DATA-PROJECTION
  // class, homed ONCE at `member-visibility::viewerReadsHidden` (D110 — chosen over the enforcement arm
  // precisely because a lens that may later diverge from operation
  // authority — a co-GM who commands the room but must not read deception truth — needs its own home).
  // Deliberately NOT `auth::permitsHost`: that is the ENFORCEMENT arm (it gates whether an operation may
  // proceed, e.g. the fork gate), and routing a byte-selection through it would thread a Principal + `can()`
  // into a pure projection for zero behavior change.
  const readsHidden = viewerReadsHidden(membership);
  // The D16 join-history floor drops pre-join rows FIRST (per-EVENT, on the payload's own anchor), for host
  // and member alike (a promoted host is floored at 0). The §3.6 member projection then runs STATEFULLY over
  // the survivors: `scrubChatEventReplayForMember` removes hidden-class `<lie>` spans from every replayed
  // `view` payload AND — the durable twin of the live transport's `resolveLiveYield` — scrubs raw `delta`
  // rows per-slot (a resume from `lastEventId:"0"` re-drains the mid-turn token stream, so an unscrubbed
  // durable replay would leak the model's hidden TEXT bytes the live path scrubs). On a deception game the
  // member also loses the whole reasoning channel: reasoning deltas + `reasoningStreamDone` dropped,
  // `view.reasoning` nulled. Host reads verbatim (identity).
  const floored = rows.filter(({ payload }) => !isBelowHistoryFloor(payload, membership.historyFloorSeq)).map(({ seq, payload }) => ({ seq, event: payload }));
  const reasoningHostOnly = readsHidden ? false : await resolveReasoningHostOnly(ctx, chatId);
  const delivered = readsHidden ? floored : scrubChatEventReplayForMember(floored, membership, reasoningHostOnly);
  const named = new Set(delivered.flatMap(({ event }) => eventViewMessageId(event) ?? []));
  const positions = await loadMessagePositions(ctx.db, chatId, membership.historyFloorSeq, [...named]);
  return delivered.map(({ seq, event }) => {
    const id = eventViewMessageId(event);
    return { seq, event: withViewPosition(event, id === undefined ? undefined : positions.get(id)) };
  });
}

/** What a device needs to stand a live turn's ghost up. Anything else in a turn's log is a once-only signal that
 *  belongs to whoever was there. Every commit stays: the assistant row is the ghost's handover signal, and a user
 *  row is the prompt, which a remount's cached list can predate. */
const LIVE_TURN_EVENT_TYPES = ["turnAccepted", "turnStarted", "delta", "messageCommitted"] as const satisfies readonly DurableChatBusEvent["type"][];

/** `replayLiveTurn` — what a device attaching with no cursor is missing of the turns in flight, each from where it
 *  entered the log through `throughSeq` (the attach's own bounds read, so the rows above it are the live tail's).
 *  The log alone cannot say which turns those are: a refused send's terminal lands inside a running turn, and a
 *  crash leaves a turn open with no terminal. The bus's open set can, and it is empty after a restart. */
function createReplayLiveTurn(ctx: ReadContext, deps: ReadDeps): ChatService["replayLiveTurn"] {
  return async ({ principal, chatId, throughSeq }: ReplayLiveTurnParams): Promise<ChatBusReplayEvent[]> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    const open = deps.openTurns(chatId);
    if (open.size === 0) {
      return [];
    }
    // One row below the head: a send commits its user row just before it accepts.
    const rows = await readEventPages(ctx.db, chatId, Math.min(...open.values()) - 2, { throughSeq, types: LIVE_TURN_EVENT_TYPES });
    const ofOpenTurns = rows.filter(({ seq, payload }) => {
      if (!("turnId" in payload)) {
        return true;
      }
      const entered = open.get(payload.turnId);
      return entered !== undefined && seq >= entered;
    });
    return await projectChatEventReplay(ctx, chatId, membership, ofOpenTurns);
  };
}

/** `chatEventBounds` — the durable bus-log cursor bounds + the caller's own D16 read floor. Also the SSE
 *  attach / per-yield membership gate: the chat room's pump calls this before each live yield so a
 *  kicked member's stream stops within the kick tx.
 *
 *  D16: it hands back `historyFloorSeq` because the LIVE fan-out needs the same floor the durable replay
 *  applies — the transport tails an in-process bus keyed by chatId ONLY, so without it a post-join emit
 *  carrying a PRE-join `MessageView` (the host editing/re-voicing an old row) reached a clamped member live
 *  even though the identical durable row was withheld on resume. Piggybacking the floor on the probe the
 *  generator already runs keeps that ONE member-gated read per yield (no extra I/O) and keeps the policy
 *  per-CALLER — the floor is resolved from the SUBSCRIBER's own participant row at the chokepoint, never
 *  from anything the client sends. */
function createChatEventBounds(ctx: ReadContext, deps: ReadDeps): ChatService["chatEventBounds"] {
  return async ({ principal, chatId, positionOf }: ChatEventBoundsParams): Promise<ChatEventAttach> => {
    const membership = await requireParticipant(ctx, principal, chatId);
    // `viewerIsHost` piggybacks on the same member-gated probe as the D16 floor (one read per yield): the
    // LIVE fan-out applies the §3.6 member-strip off it, exactly as the durable replay does per caller. P3:
    // `reasoningHostOnly` (the deception-active verdict) rides the same probe so the live fan-out withholds
    // the reasoning channel for a member of a deception game — resolved server-side, never client-supplied. A
    // host never has reasoning stripped, so the resolve is skipped on the host path (one fewer read per yield).
    // ONE bit, two consumers, one home: `viewerIsHost` is a PAYLOAD FIELD the transport threads as DATA (its
    // only consumer is the live fan-out's §3.6 strip — `ChatEventAttach.viewerIsHost`), and the local
    // `reasoningHostOnly` gate is the same byte-selection verdict. Both are the DATA-PROJECTION class, so both
    // read `member-visibility::viewerReadsHidden` — the identical lens `chat-detail.ts` composes for the
    // `ChatDetailData.viewerIsHost` field and the durable replay applies to the rows (D110; the F1 ruling).
    const readsHidden = viewerReadsHidden(membership);
    const reasoningHostOnly = readsHidden ? false : await resolveReasoningHostOnly(ctx, chatId);
    const messagePosition =
      positionOf === undefined ? undefined : (await loadMessagePositions(ctx.db, chatId, membership.historyFloorSeq, [positionOf])).get(positionOf);
    return {
      ...(await loadChatEventBounds(ctx.db, chatId)),
      historyFloorSeq: membership.historyFloorSeq,
      viewerIsHost: readsHidden,
      reasoningHostOnly,
      openTurnIds: [...deps.openTurns(chatId).keys()],
      ...(messagePosition === undefined ? {} : { messagePosition }),
    };
  };
}

// The names the room's next turn states, for a read that mints that turn's params before the turn assembles them (the
// rpg delivery verdict). One rule with the turn's own (`speakerNamesBeforeAssembly`): the room's character seats by
// their cards, under the host as a turn reads them, and the turn's voice persona, or the persona the room's preview
// assembles. A hostless room has no turn and states the persona alone.
// The names the room's next turn states, by the rule the turn applies, before the turn assembles.
function createNextTurnSpeakerNames(ctx: ReadContext, deps: ReadDeps): (chatId: ChatId, voice: NextTurnVoice) => Promise<readonly string[]> {
  return async (chatId, voice) => {
    const participants = await loadParticipants(ctx.db, chatId);
    const hostUserId = hostUserIdOf(participants);
    const cards =
      hostUserId === null
        ? []
        : await Promise.all(
            participants.flatMap((row) => {
              const actor = classifyParticipant(row);
              return actor?.kind === "character" ? [ctx.getCard({ ownerId: hostUserId, characterId: actor.characterId })] : [];
            }),
          );
    const characterNames = cards.flatMap((card) => (card === null ? [] : [card.name]));
    if (voice.kind === "turn" || hostUserId === null) {
      return ctx.assembly.speakerNamesBeforeAssembly(characterNames, voice.kind === "turn" ? voice.personaName : undefined);
    }
    const anchorPersonaId = (await loadChatRow(ctx.db, chatId))?.anchorPersonaId ?? null;
    const room = await resolveRoomInputs(ctx, deps, chatId, { anchorPersonaId });
    return ctx.assembly.speakerNamesBeforeAssembly(characterNames, room.foreign.personas.active?.name);
  };
}

/** The read-surface verb bundle. Pure reads (membership-gated; no mutation, no bus emit). `deps` carries
 *  the roster resolver + the connection/assemble resolvers the dry-run previews need. */

/** The room's next turn's question to its route door, minted before the turn assembles ({@link chatTurnAsk}): the room
 *  preset under the GM redirect, the host's stops and the names the turn states, asked as a plain reply. No macro
 *  context exists yet, so its breakers ride as written ({@link BREAKERS_AS_WRITTEN}). */
function createNextTurnAsk(ctx: ReadContext, deps: ReadDeps): ResolveNextTurnAskOp<Resolved<"chat">, ChatSendAsk> {
  const namesOf = createNextTurnSpeakerNames(ctx, deps);
  return async (chatId, voice, connection) => {
    const anchorPersonaId = (await loadChatRow(ctx.db, chatId))?.anchorPersonaId ?? null;
    const { foreign } = await resolveRoomInputs(ctx, deps, chatId, { anchorPersonaId });
    const { ask } = await chatTurnAsk(ctx.wordedIntent, connection, {
      preset: foreign.promptConfig.params,
      stops: hostStopSequences(foreign.chatBehavior),
      breakers: BREAKERS_AS_WRITTEN,
      names: await namesOf(chatId, voice),
      tools: NO_TOOLS,
      terminal: NO_TOOLS,
      continues: false,
      structured: null,
    });
    return ask;
  };
}

export function createRead(
  chat: ChatContext,
  deps: ReadDeps,
): ReadVerbs & { readonly resolveNextTurnAsk: ResolveNextTurnAskOp<Resolved<"chat">, ChatSendAsk> } {
  // The previews run assembly, which the composition root hands in beside the chat context.
  const ctx: ReadContext = { ...chat, assembly: deps.assembly };
  return {
    // Not a verb: the principal-free door rpg's pre-turn reads ask the next turn's route through.
    resolveNextTurnAsk: createNextTurnAsk(ctx, deps),
    listChats: createListChats(ctx, deps),
    countChats: createCountChats(ctx),
    listForks: createListForks(ctx, deps),
    getChatLineage: createGetChatLineage(ctx, deps),
    getChat: createGetChat(ctx, deps),
    checkSendAvailability: createCheckSendAvailability(ctx, deps),
    getRoomInput: createGetRoomInput(ctx, deps),
    getMemberCard: createGetMemberCard(ctx, deps),
    previewAssembly: createPreviewAssembly(ctx, deps),
    previewActionTemplates: createPreviewActionTemplates(ctx, deps),
    getShapeTrace: createGetShapeTrace(ctx, deps),
    getVariantWire: createGetVariantWire(ctx),
    previewContextFit: createPreviewContextFit(ctx, deps),
    listEffectiveRegex: createListEffectiveRegex(ctx, deps),
    listDisplayScripts: createListDisplayScripts(ctx, deps),
    listMessages: createListMessages(ctx, deps),
    listMessageVariants: createListMessageVariants(ctx),
    resolveAuthorRenderPolicy: createResolveAuthorRenderPolicy(ctx, deps),

    replayLiveTurn: createReplayLiveTurn(ctx, deps),
    replayChatEvents: createReplayChatEvents(ctx),
    chatEventBounds: createChatEventBounds(ctx, deps),
  };
}
