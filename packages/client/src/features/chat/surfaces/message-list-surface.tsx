// The message-list surface: composes canon (`MessagesPage`) + roster (`chat.getChat`) via a plural
// `useSuspenseQueries` (parallel, avoids a request waterfall). Merges canon + the streaming ghost into one
// id-keyed list and subscribes only to lifecycle (`useTurnPhase`) — token text stays inside the one ghost
// row, so a delta never re-renders the list.
//
// ONE THREAD (D166). There used to be a second one:
// `DraftGreetingThread` fabricated a `MessageView` per founding character (`synthGreetingRow`) because a
// pre-send room had no canon to read, and it carried its own macro producers — including a CLIENT MIRROR of
// the server's four-rung anchor-persona chain, fed by three extra queries, kept in lockstep by comment only.
// A chat row exists from the creation click, so the greeting rows are REAL canon from frame one and they
// render through the ONE committed thread over the ONE roster plane. The censused group-tint divergence (a
// draft row had no `participants` plane, so its per-speaker tints differed from the committed room's) is not
// fixed here — it is UNREACHABLE, which is the better outcome.

import type { ChatIdentity } from "@orb/contracts/chat";
import { buildIdentityNameContext } from "@orb/contracts/chat";
import { isRpgEngaged } from "@orb/contracts/rpg";
import type { ChatId } from "@orb/kit/ids";
import type { MessageKind } from "@orb/kit/message-author";
import { roomStandingOf } from "@orb/kit/message-author";
import { CurrentStack } from "@orb/ui/current";
import { EmptyState } from "@orb/ui/empty-state";
import { Stack } from "@orb/ui/layout";
import type { MessageListHandle } from "@orb/ui/message-list";
import { MESSAGE_LIST_LEADING_SLOT, MessageList } from "@orb/ui/message-list";
import { Text } from "@orb/ui/text";
import { useQuery } from "@tanstack/react-query";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement, ReactNode } from "react";
import { useEffect, useRef } from "react";
import { QueryBoundary } from "#components";
import type { ChatBusDeps, Trpc } from "#data";
import {
  roomRosterOptions,
  SkeletonRows,
  useChatBus,
  useDisplayScripts,
  useGatedQuery,
  usePrefetchDisplayScripts,
  useRenderPolicyFloor,
  useSuspenseQuery,
  useTRPC,
} from "#data";
import type { ChatSurfaceContribution, ContributorRegistry, ToolRenderer } from "#lib";
import { buildParticipantsById, displayHoldsStreamedMarkup, RenderProfiler, resolveRowRenderPolicy, trpcErrorCode, useFocusOnMount } from "#lib";
import { isLiveTurnPhase, useGhostSpeakerCharacterId, useTurnPhase } from "#state";
import { ArtViewerProvider } from "../components/art-viewer-provider.tsx";
import { GhostMessageRow } from "../components/ghost-message-row.tsx";
import { JumpToLatestPill } from "../components/jump-to-latest-pill.tsx";
import { MessageRow } from "../components/message-row.tsx";
import { resolveGenerationCredit } from "../components/message-row-parts.tsx";
import { RoomReadFailure } from "../components/room-read-failure.tsx";
import { RowHandover } from "../components/row-handover.tsx";
import { TranscriptWindow } from "../components/transcript-window.tsx";
import { useChatBehaviorPrefs } from "../hooks/use-chat-behavior-prefs.ts";
import { useChatStyle } from "../hooks/use-chat-style.ts";
import { useCorpusAnchor } from "../hooks/use-corpus-anchor.ts";
import { useGreetingAlternates } from "../hooks/use-greeting-alternates.ts";
import { useJumpToLatest } from "../hooks/use-jump-to-latest.ts";
import { useMessageAppearance } from "../hooks/use-message-appearance.ts";
import type { ChatRowProjection } from "../hooks/use-message-items.ts";
import { lastUserRowIndex, messageItemKey, useMessageItems, useNewArrivalKeys } from "../hooks/use-message-items.ts";
import { useRoomSheetSources } from "../hooks/use-room-sheets.ts";
import { resolveRowAttribution } from "../lib/attribution.ts";
import { CHAT_EMPTY_THREAD_TITLE, CHAT_TRANSCRIPT_NAME } from "../lib/chat-surface-names.ts";
import { Track } from "../lib/chat-track.tsx";
import { resolveContextBoundaryMessageId } from "../lib/context-boundary.ts";
import { contextFitSegments } from "../lib/context-room.ts";
import { displayDepthsOf } from "../lib/display-row.ts";
import { isGreetingWindowOpen, resolveGreetingBinding } from "../lib/greeting-window.ts";
import { liveCardRowIds } from "../lib/live-card-rows.ts";
import { resolveMessageRenderContext } from "../lib/message-render-context.ts";
import type { MESSAGE_ROW_SKINS } from "../lib/message-row-variants.ts";
import type { TranscriptEdges } from "../lib/move-neighbours.ts";
import { moveNeighboursAt } from "../lib/move-neighbours.ts";
import { buildIdentityAvatarMaps, identityKey } from "../lib/producers.ts";
import { roomSheetsBefore } from "../lib/room-sheets.ts";
import { settledLastRowId } from "../lib/row-placement.ts";
import { CHAT_PRINT_COVERAGE } from "../lib/transcript-copy.ts";

/** Initial row-height model. A flat 96px guess made a 3k-character RPG turn look like a one-line bubble,
 *  so the bottom-anchored virtualizer mounted and parsed too many multi-KB rows before measurement caught up.
 *
 *  THE COEFFICIENT IS CALIBRATED, NOT CHOSEN. A row's settled height is genuinely UNKNOWABLE before
 *  layout — it depends on wrapping, markdown structure, code blocks and inline media, and measured across 16
 *  rows in 5 rooms this model over-estimates 6 of them and under-estimates 10. That residual error is
 *  irreducible and is NOT the defect. The defect was that the error had a SIGN: at 0.24px/char the model came
 *  in 16% low in aggregate (7077px predicted against 8216px measured), and in a BOTTOM-ANCHORED list a
 *  one-directional bias is exactly what turns unavoidable per-row error into one visible downward settle —
 *  `[cls] 0.1131 · [data-slot=message-list-row] moved 0px,112px · observed 0.1355 OVER BUDGET` on room entry.
 *  The same sample puts the real slope at 0.283px/char over prose rows. 0.28 takes the aggregate bias to
 *  roughly zero, which leaves the residual TWO-DIRECTIONAL so it cancels instead of accumulating.
 *  Over-estimating is also the safe side of this file's own original hazard: a taller guess mounts FEWER rows
 *  before measurement catches up, never more. Attributed against the two alternatives first and ruled out by
 *  measurement, not by argument: `document.fonts.status` was `loaded` and every in-row image `complete` at the
 *  moment of the settle, so neither font swap nor image decode moves these rows.
 *
 *  The number is a CALIBRATION against a corpus, so check it by re-deriving the bias rather
 *  than by asserting the literal. */
const ESTIMATED_ROW_BASE_PX = 96;
const ESTIMATED_ROW_PX_PER_CHARACTER = 0.28;
const ESTIMATED_ROW_MAX_PX = 1200;
const CHAT_TRANSCRIPT_PROFILER_ID = "chat:transcript";

function estimateMessageRow(item: ChatRowProjection<"content">): number {
  if (item.kind === "ghost") {
    return ESTIMATED_ROW_BASE_PX;
  }
  return Math.min(ESTIMATED_ROW_MAX_PX, ESTIMATED_ROW_BASE_PX + item.view.content.length * ESTIMATED_ROW_PX_PER_CHARACTER);
}

export interface MessageListSurfaceProps {
  readonly chatId: ChatId;
  readonly busDeps: ChatBusDeps;
  readonly surfaceContributors: ContributorRegistry<ChatSurfaceContribution>;
  readonly toolRenderers: ContributorRegistry<ToolRenderer>;
  /** Room chrome the transcript carries above its oldest row, ahead of its own history pager. */
  readonly leading?: ReactNode;
}

function TranscriptLoading(): ReactElement {
  return (
    <Track of={Stack} track="chat" data-slot="transcript-loading" plate="loading">
      <SkeletonRows count={3} />
    </Track>
  );
}

/** The scrolling chat transcript for one chat. */
export function MessageListSurface({ chatId, busDeps, surfaceContributors, toolRenderers, leading }: MessageListSurfaceProps): ReactElement {
  const surfaceRef = useRef<HTMLDivElement>(null);
  useFocusOnMount(surfaceRef);

  useChatBus(chatId, busDeps);
  // OUTSIDE the boundary on purpose (#514): the display-tier regex reads are needed by the rows INSIDE it,
  // but feed nothing it waits for — so they leave now, with the canon + roster reads, instead of after them.
  // The read itself still happens where it belongs, in `ChatThread` (see `use-display-scripts.ts`'s header).
  usePrefetchDisplayScripts(chatId);
  const chatStyle = useChatStyle();

  return (
    <Stack ref={surfaceRef} tabIndex={-1} minHeight="shrinks" width="full" height="fill" focusTarget={true}>
      <QueryBoundary
        resetKeys={[chatId]}
        // THE LOADING STATE IS PART OF THE COLUMN, NOT A BARE FALLBACK (#468). It takes the transcript's
        // own TRACK (`Track`, the chat track — the room's one answer to "where is the middle", #213) so the three
        // placeholder rows stand exactly where the rows they stand in for will, and it takes the
        // wallpaper-gated reading plate so it is still an OBJECT over a room's art instead of three faint
        // bands on a photo. The timing was never the defect: #454's rAF sampler proves the skeleton paints
        // on the first room frame of a Resume; it was invisible, so Resume — the most-pressed action in the
        // app — read as an empty room for ~400ms. Both classes are inert on a plain background.
        fallback={<TranscriptLoading />}
        // THE ERROR STATE IS PART OF THE COLUMN TOO (#681) — the same argument as the fallback directly
        // above, for the state on the other side of the same read. It took the transcript's TRACK and a
        // surface of its own; over art it had neither, so the muted "Couldn't load…" line and its Retry
        // drew onto the wallpaper at 1.50:1 / 1.57:1. The backing is the OPAQUE `card` member rather than
        // the loading sibling's translucent plate because this state carries real MUTED-tone text and a
        // control, and `muted-foreground` is floored against `card` (the `error` plate states the ink
        // routing in full). Both classes are inert on a plain background.
        // The track is a box around the state, so the plate rides the component's own `plate`.
        // A not-found answer keeps the loading rows, never the plate: the room surface reads that answer as gone and leaves, and its
        // verdict can land a commit after this boundary catches, so a plate here would show for a room that is already leaving.
        renderError={(error, retry): ReactElement => (trpcErrorCode(error) === "NOT_FOUND" ? <TranscriptLoading /> : <RoomReadFailure onRetry={retry} />)}
      >
        {/* The parent content region owns the console warning; this nested profiler only attributes its cost. */}
        <RenderProfiler id={CHAT_TRANSCRIPT_PROFILER_ID} warn={false}>
          <TranscriptWindow
            chatId={chatId}
            render={(messagesPage, window, edges, history): ReactElement => (
              <ChatThread
                chatId={chatId}
                chatStyle={chatStyle}
                surfaceContributors={surfaceContributors}
                toolRenderers={toolRenderers}
                messagesPage={messagesPage}
                window={window}
                edges={edges}
                leading={leading}
                history={history}
              />
            )}
          />
        </RenderProfiler>
      </QueryBoundary>
    </Stack>
  );
}

interface ChatThreadProps {
  readonly chatId: ChatId;
  readonly chatStyle: keyof typeof MESSAGE_ROW_SKINS;
  readonly surfaceContributors: ContributorRegistry<ChatSurfaceContribution>;
  readonly toolRenderers: ContributorRegistry<ToolRenderer>;
}

type CanonPage = Pick<inferOutput<Trpc["chat"]["listMessages"]>, "messages" | "identities">;
type AnchoredPage = inferOutput<Trpc["chat"]["getMessageWindow"]>;

// A game room's card wrap from its `immersiveHtml` read: on wraps naked HTML into cards, and a read that landed OFF lets
// each row say its card markup is not drawn as one. An unsettled read is neither.
function gameCardWrap(isGame: boolean, immersiveHtml: boolean | undefined): { readonly lenientHtmlCards: boolean; readonly gameCardsOff: boolean } {
  return { lenientHtmlCards: isGame && immersiveHtml === true, gameCardsOff: isGame && immersiveHtml === false };
}

/** The committed-chat transcript — suspends on the canon + roster reads, then merges the live ghost. */
function ChatThread({
  chatId,
  chatStyle,
  surfaceContributors,
  toolRenderers,
  messagesPage,
  window,
  edges,
  leading,
  history,
}: ChatThreadProps & {
  readonly messagesPage: CanonPage;
  readonly window: AnchoredPage | null;
  readonly edges: TranscriptEdges;
  readonly leading: ReactNode;
  readonly history: ReactNode;
}): ReactElement {
  const trpc = useTRPC();
  const { data: chatDetail } = useSuspenseQuery(roomRosterOptions(trpc, { chatId }));
  const messages = messagesPage.messages;
  const participants = buildParticipantsById(chatDetail.participants);
  // Merge the two CHAT IDENTITY wire halves (D137: the chat-level participant floor ∪ this page's own stamped
  // ids — the half that carries a REMOVED character's portrait / a since-switched persona), last-write-wins on
  // `identityKey` (the page's fresher entry wins). Both projections derive from the ONE merged identity set.
  const identityByKey = new Map<string, ChatIdentity>([...chatDetail.identities, ...messagesPage.identities].map((e) => [identityKey(e), e]));
  const identities = [...identityByKey.values()];
  const { characterNamesById, personaNamesById } = buildIdentityNameContext(identities);
  const { characterAvatarsById, personaAvatarsById } = buildIdentityAvatarMaps(identities);
  // Server-resolved from the principal (ChatDetail's own header: "so the client never has to
  // find-and-match its own userId in participants"). The roster-scan proxies these replaced returned the
  // FIRST PRESENT HUMAN — the host in any group room — so every viewer saw the host's identity as their
  // own, and a member's null-persona rows rendered under the HOST's name (live 2026-08-03).
  const activePersonaId = chatDetail.viewerActivePersonaId;
  const viewerUserId = chatDetail.viewerUserId;
  // The §4.8 lenient-wrap verdict (parity-plus P4): a GAME chat with `features.immersiveHtml` on wraps
  // naked/```html model HTML into implicit cards. Cross-domain read rides `trpc.rpg.getGame` DIRECTLY
  // (lockdown §12 — the rpg panel shares this exact cache key), non-suspending: until it settles the
  // wrap stays off (literal text, today's behavior — never a blocking read for a non-game render path).
  // #40 — a DISENGAGED game (pointer engaged:false) reads like a non-game chat (one predicate home).
  const isGame = isRpgEngaged(chatDetail.rpg ?? null);
  const gameQuery = useGatedQuery(isGame ? chatId : null, (id) => trpc.rpg.getGame.queryOptions({ chatId: id }));
  const { lenientHtmlCards, gameCardsOff } = gameCardWrap(isGame, gameQuery.data?.publicConfig.immersiveHtml);
  const installForbidsExternalMedia = useRenderPolicyFloor().forbidExternalMedia;
  const messageAppearance = useMessageAppearance();
  const displayScripts = useDisplayScripts(chatId);
  const roomStanding = roomStandingOf(chatDetail.participants);
  const behaviorPrefs = useChatBehaviorPrefs();
  const phase = useTurnPhase(chatId);
  // The live turn's voiced speaker, resolved through the SAME resolveRowAttribution the settled row
  // uses, so the ghost's immersive decoration matches what the canonical row will show once it settles.
  const ghostSpeakerCharacterId = useGhostSpeakerCharacterId(chatId);
  // THE ONE PLACE THE ROOM DIAL IS STILL THE HONEST SOURCE (D129): the GHOST is an in-flight turn with no
  // committed row, so there is no declared kind to read — the kind this round WILL be born with is exactly
  // what the dial says. Every settled row reads its own `message.kind` instead. The ghost must resolve
  // through the SAME narrator branch the settled row will, or the streaming row labels "Group" for the
  // length of the turn and then swaps to "Narrator" when it commits.
  const ghostKind: MessageKind = chatDetail.group.output === "narrator" ? "narrator" : "standard";
  const ghostAttribution = resolveRowAttribution({
    role: "assistant",
    characterId: ghostSpeakerCharacterId,
    personaId: null,
    participants,
    characterNamesById,
    characterAvatarsById,
    kind: ghostKind,
  });
  // The settled rows' display set rides the ghost too, so a reply streams as it will settle and its committed
  // row reads the ghost's last display-pass answer from the cache instead of blinking at commit.
  const ghostRenderContext = resolveMessageRenderContext({
    participants,
    characterNamesById,
    personaNamesById,
    anchorPersonaId: chatDetail.anchorPersonaId,
    displayScripts,
    room: roomStanding,
  });
  // The ghost's CARD TIER, resolved through the ONE trust authority with the SAME inputs `MessageRow` will
  // use once this turn settles — so a card that mounts mid-stream (at its fence CLOSE, §4.5) does not change
  // tier at commit. Of the trust axes only the tier crosses: the ghost pins its markdown trust, external-media verdict
  // and frame delivery at the stream floor (`ghost-message-row.tsx`'s header states why). The held-cards fact crosses
  // too; it is a notice, not a trust axis. `authorUserId: null` is the assistant arm — a generation is never the
  // viewer's own input.
  const ghostPolicy = resolveRowRenderPolicy({
    role: "assistant",
    authorUserId: null,
    characterId: ghostSpeakerCharacterId,
    viewerUserId,
    participants,
    kind: ghostKind,
    narrator: chatDetail.narratorRender,
    installForbidsExternalMedia,
    lenientHtmlCards,
    gameCardsOff,
    viewerIsHost: chatDetail.viewerIsHost,
  });
  // THE GREETING WINDOW (§4.8/F6, R3) — resolved HERE, once, from canon this surface already holds plus the
  // roster it already read: a room with no user row is still steppable, and the seated characters' cards say
  // what the alternates are. Per-row it is a map lookup (`resolveGreetingBinding`), so the N card reads are N
  // per ROOM, not per row — and they are gated to the window, so a settled chat makes none at all.
  const greetingWindowOpen = isGreetingWindowOpen(messages);
  const seatedCharacterIds = [...participants.keys()];
  // Stepping a greeting is a host verb, and a member cannot read the host's cards: only the host reads them.
  const greetingAlternates = useGreetingAlternates(seatedCharacterIds, greetingWindowOpen && chatDetail.viewerIsHost);
  const { items, ghostKey, rowDrawn } = useMessageItems(messages, chatId, !edges.later);
  const displayDepths = displayDepthsOf(items, edges);
  const liveCardRows = liveCardRowIds(items, (view) =>
    resolveRowRenderPolicy({
      role: view.role,
      authorUserId: view.authorUserId,
      characterId: view.characterId,
      viewerUserId,
      participants,
      kind: view.kind,
      narrator: chatDetail.narratorRender,
      installForbidsExternalMedia,
      lenientHtmlCards,
    }),
  );
  // The room's stylesheet cascade, each source at the tier its own row draws at.
  const roomSources = useRoomSheetSources(chatId, messages, (view) =>
    resolveRowRenderPolicy({
      role: view.role,
      authorUserId: view.authorUserId,
      characterId: view.characterId,
      viewerUserId,
      participants,
      kind: view.kind,
      narrator: chatDetail.narratorRender,
      installForbidsExternalMedia,
      lenientHtmlCards,
      gameCardsOff,
      viewerIsHost: chatDetail.viewerIsHost,
    }),
  );
  // Only rows that genuinely arrived this render get an enter transition — a windowed row remounts on
  // every scrollback, so "mounted" != "new".
  const newArrivalKeys = useNewArrivalKeys(items, chatId, ghostKey);

  const live = isLiveTurnPhase(phase);

  const listHandleRef = useRef<MessageListHandle>(null);
  const anchorAnnouncement = useCorpusAnchor({
    chatId,
    messages,
    anchorMessageId: window?.anchorMessageId ?? null,
    outcome: window?.outcome ?? null,
    listHandleRef,
  });

  // pin-prompt scroll mode: on each NEW user message (a send), pin it to the viewport top and
  // let the reply stream below. The primitive owns the pin/spacer; the surface only names which row is the
  // prompt. The seed guard means opening a chat lands at the tail (no pin) — only a fresh send fires it.
  const pinMode = behaviorPrefs.streamScrollMode === "pin-prompt";
  // A pin is armed only for the live turn it was placed in — feed that to the pill so its spacer void
  // doesn't read as "scrolled away" (the newest content is on-screen, pinned + streaming).
  const jump = useJumpToLatest({ messages, live, pinActive: pinMode && live, listHandleRef });
  const pinnedPromptIdRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!pinMode) {
      pinnedPromptIdRef.current = undefined;
      return;
    }
    const idx = lastUserRowIndex(items);
    const row = idx >= 0 ? items[idx] : undefined;
    const promptId = row !== undefined && row.kind === "message" ? row.view.id : null;
    if (pinnedPromptIdRef.current === undefined || promptId === null || promptId === pinnedPromptIdRef.current) {
      pinnedPromptIdRef.current = promptId; // seed on mount / no new prompt → never pins
      return;
    }
    pinnedPromptIdRef.current = promptId;
    listHandleRef.current?.pinToIndex(idx);
  }, [pinMode, items]);
  // Which row carries the swipe controls: the transcript's last row. A reply the user has already answered
  // shows its count at most.
  const lastRowId = settledLastRowId(messages, live);
  // The transcript divider's PRESENT-TENSE source: previewContextFit runs the same fit the next real
  // turn would, so the line tracks preset/settings knob changes live (it's invalidated on canon-terminal bus
  // events + settings/preset changes via the central seam). Non-suspense so it never blocks the transcript;
  // until it resolves (or if it errors) the canon-stamp resolver — the per-generation provenance — is the
  // fallback. Paused during a live turn (the canon isn't settled; the ghost row carries no boundary).
  const previewFit = useQuery({ ...trpc.chat.previewContextFit.queryOptions({ chatId }), enabled: !live });
  // A RESOLVED fit is authoritative — a `null` boundary means "everything fits" (suppress the divider), NOT "fall
  // back". An unresolved or errored read, or a room with no chat connection bound (no model, so no window), defers to
  // the canon-stamp resolver.
  const fit = previewFit.data === undefined || "unbound" in previewFit.data ? undefined : previewFit.data;
  const contextBoundaryMessageId = fit !== undefined ? fit.boundaryMessageId : resolveContextBoundaryMessageId(messages);
  // The budget line the boundary divider carries once the preview resolves: "N of M used · R reserved" — or,
  // when the connected model's window is a fallback GUESS (`ceilingEstimated`, e.g. an unreachable catalog),
  // the used total with the window named unknown. Never a ratio against a fabricated denominator (D41).
  const reportedFill = messages.findLast(({ role }) => role === "assistant")?.reportedContextFill ?? null;
  const contextBoundarySegments = fit !== undefined ? contextFitSegments(fit, reportedFill) : undefined;
  // The compaction fact: when a compactSummary covers the span above the boundary, the divider says the older
  // messages are compacted into a summary + offers a peek at that text. Null ⇒ nothing above is compacted.
  // (The noun is COMPACTION, not memory — this is `chats.compactSummary`, not the Memory plane.)
  const contextBoundaryCompactSummary = fit?.compactSummary ?? null;

  // The live turn's row: on its own item while it streams, then over its committed row's item until that row draws.
  const ghostRow = (enterMotion: boolean, displayDepth: number | undefined): ReactElement => (
    <GhostMessageRow
      chatId={chatId}
      chatStyle={chatStyle}
      streaming={phase === "streaming" || phase === "stopping"}
      attribution={ghostAttribution}
      speakerCharacterId={ghostSpeakerCharacterId}
      renderContext={ghostRenderContext}
      messageKind={ghostKind}
      displayDepth={displayDepth}
      avatarSize={messageAppearance.avatarSize}
      avatarShape={messageAppearance.avatarShape}
      avatarAspect={messageAppearance.avatarAspect}
      avatarRing={messageAppearance.avatarRing}
      showInChatAvatars={messageAppearance.showInChatAvatars}
      showLLMReasoningIcon={messageAppearance.showLLMReasoningIcon}
      colorQuotedSpeech={messageAppearance.colorQuotedSpeech}
      cardTier={ghostPolicy.cardTier}
      heldCards={ghostPolicy.heldCards}
      generationCredit={resolveGenerationCredit(messageAppearance.metadataVisibility)}
      holdsMarkup={displayHoldsStreamedMarkup(displayScripts)}
      roomSheets={roomSheetsBefore(roomSources, Number.POSITIVE_INFINITY)}
      smoothStreamCps={behaviorPrefs.smoothStreamCps}
      reasoningAutoCollapse={behaviorPrefs.reasoningAutoCollapse}
      enterMotion={enterMotion}
      stickyAttribution={true}
    />
  );
  // Identity stays with its row even when a short turn crosses the transcript edge. Every item renders through the one
  // hand-over shape, so the ghost and its committed row keep their elements when one takes the other's place.
  const renderItem = (item: (typeof items)[number]): ReactNode =>
    item.kind === "ghost" ? (
      <RowHandover ghost={ghostRow(newArrivalKeys.has(item.id), displayDepths.ghost)} row={null} onDrawn={undefined} />
    ) : (
      <RowHandover
        ghost={item.underGhost ? ghostRow(false, displayDepths.rows.get(item.view.id)) : null}
        onDrawn={(): void => {
          rowDrawn(item.view.id);
        }}
        row={
          <MessageRow
            message={item.view}
            neighbours={moveNeighboursAt(
              messages,
              messages.findIndex((message) => message.id === item.view.id),
              edges,
            )}
            chatStyle={chatStyle}
            stickyAttribution={true}
            {...((): { readonly greeting?: ReturnType<typeof resolveGreetingBinding> } => {
              // exactOptionalPropertyTypes: a non-greeting row must OMIT the prop, never pass explicit-undefined.
              const greeting = resolveGreetingBinding({ windowOpen: greetingWindowOpen, message: item.view, alternatesByCharacter: greetingAlternates });
              return greeting === undefined ? {} : { greeting };
            })()}
            avatarSize={messageAppearance.avatarSize}
            avatarShape={messageAppearance.avatarShape}
            avatarAspect={messageAppearance.avatarAspect}
            avatarRing={messageAppearance.avatarRing}
            showInChatAvatars={messageAppearance.showInChatAvatars}
            autoFixMarkdown={messageAppearance.autoFixMarkdown}
            displayScripts={displayScripts}
            roomStanding={roomStanding}
            displayDepth={displayDepths.rows.get(item.view.id)}
            colorQuotedSpeech={messageAppearance.colorQuotedSpeech}
            showLLMReasoningIcon={messageAppearance.showLLMReasoningIcon}
            metadataVisibility={messageAppearance.metadataVisibility}
            viewerIsHost={chatDetail.viewerIsHost}
            messageActions={messageAppearance.messageActions}
            showSwipes={item.view.id === lastRowId}
            lastRow={item.view.id === lastRowId}
            contextBoundary={item.view.id === contextBoundaryMessageId}
            contextBoundarySegments={contextBoundarySegments}
            contextBoundaryCompactSummary={contextBoundaryCompactSummary}
            participants={participants}
            narratorRender={chatDetail.narratorRender}
            characterNamesById={characterNamesById}
            personaNamesById={personaNamesById}
            personaAvatarsById={personaAvatarsById}
            characterAvatarsById={characterAvatarsById}
            activePersonaId={activePersonaId}
            anchorPersonaId={chatDetail.anchorPersonaId}
            viewerUserId={viewerUserId}
            lenientHtmlCards={lenientHtmlCards}
            gameCardsOff={gameCardsOff}
            roomSheets={roomSheetsBefore(roomSources, item.view.seq)}
            enterMotion={newArrivalKeys.has(item.key)}
            surfaceContributors={surfaceContributors}
            toolRenderers={toolRenderers}
          />
        }
      />
    );

  const sourceStatus =
    window === null ? null : (
      <Text className="sr-only" role="status">
        {anchorAnnouncement}
      </Text>
    );
  if (items.length === 0) {
    return (
      <Stack className="relative" minHeight="shrinks" height="fill">
        {sourceStatus}
        {/* The list's own leading slot, so the room's stylesheet shows this copy only where it shows the list's. */}
        <Stack data-slot={MESSAGE_LIST_LEADING_SLOT}>{leading}</Stack>
        <Track of={Stack} track="chat">
          {history}
        </Track>
        <EmptyThread />
      </Stack>
    );
  }
  return (
    <ArtViewerProvider>
      <Stack className="relative" minHeight="shrinks" height="fill">
        {sourceStatus}
        <PrintCoverage edges={edges} />
        <MessageList
          ref={listHandleRef}
          ariaLabel={CHAT_TRANSCRIPT_NAME}
          items={items}
          getItemKey={messageItemKey}
          estimateSize={(index): number => estimateMessageRow(items[index] ?? { kind: "ghost" })}
          keepMounted={(item): boolean => item.kind === "message" && liveCardRows.has(item.view.id)}
          renderItem={(item): ReactNode => {
            const highlighted =
              item.kind === "message" && window !== null && window.endSeq !== null && item.view.seq >= window.anchorSeq && item.view.seq <= window.endSeq;
            return (
              <CurrentStack aria-current={highlighted ? "true" : undefined} data-corpus-anchor={highlighted ? "" : undefined}>
                {renderItem(item)}
              </CurrentStack>
            );
          }}
          rowNavigation="roving"
          leading={leading}
          leadingAction={history}
          scrollContainerRef={jump.scrollContainerRef}
          followTail={window === null}
          scrollMode={behaviorPrefs.streamScrollMode}
          gapToken="block"
          // Block breathing rides the virtualizer's OWN padding (never CSS `py-*` on the scroll
          // container): sticky `top: 0` resolves against the scroller's content box, so container padding
          // pinned the sticky name band 12px below the visible top with a guillotined strip of prose
          // permanently above it (#204). The first/last rows still breathe off the topbar/composer edges.
          blockPaddingToken="block"
          // The rows sit the avatar reach in at a narrow width so a chip keeps its whole touch reach inside the
          // scroller's clip; the composer takes the same edge (`room-composer-anchor.tsx`).
          height="fill"
          paddingInlineNarrow="avatarReach"
        />
        <JumpToLatestPill count={jump.count} visible={jump.visible} onJump={jump.onJump} />
      </Stack>
    </ArtViewerProvider>
  );
}

/** Paper has no Earlier messages button, so a transcript that is only part of the room says so on the page. */
function PrintCoverage({ edges }: { readonly edges: TranscriptEdges }): ReactElement | null {
  return edges.earlier || edges.later ? (
    <Text hiddenAt="unlessPrint" voice="gloss">
      {CHAT_PRINT_COVERAGE}
    </Text>
  ) : null;
}

/** The empty-transcript state — a room whose opening policy seeded nothing, before its first turn. */
function EmptyThread(): ReactElement {
  // No action: the composer under the transcript is the next step.
  return <EmptyState action={null} push="blockCentre" title={CHAT_EMPTY_THREAD_TITLE} />;
}
