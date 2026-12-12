// One canonical message row behind every chatStyle — looks up its skin from `MESSAGE_ROW_SKINS` and
// never branches on chatStyle itself. The streaming ghost is a separate component (ghost-message-row);
// this row is canon-only and holds no per-token subscription. Render trust (D294): `resolveRowRenderPolicy`
// trusts ONLY the viewer's own input or a character whose server-resolved step is at or above `trusted`
// (an inheriting character is, by default); the trusted policy still sanitizes, because model output
// stays untrusted (the indirect-prompt-injection boundary).

import type { MessageView, NarratorRenderPolicy, ParticipantView } from "@orb/contracts/chat";
import { isNarratorVoiced } from "@orb/contracts/chat";
import type { RegexScriptRow } from "@orb/contracts/regex";
import type { AppearanceSettings } from "@orb/contracts/settings";
import type { CharacterId, PersonaId, UserId } from "@orb/kit/ids";
import type { RowCharacterName, RowPersonaName } from "@orb/kit/macro";
import type { RoomStanding } from "@orb/kit/message-author";
import { Checkbox } from "@orb/ui/checkbox";
import { Row, Stack } from "@orb/ui/layout";
import { useHoverCapable } from "@orb/ui/lib";
import type { ReactElement } from "react";
import { Fragment, useEffect, useRef, useState } from "react";
import { useRenderPolicyFloor } from "#data";
import type { ChatSurfaceContribution, ContributorRegistry, ToolRenderer } from "#lib";
import { resolveRowRenderPolicy } from "#lib";
import { appearanceMessageRegistryEnabled, registerAppearanceMessageSnapshot } from "#src/lib/appearance-message-registry.ts";
import {
  toggleMessageSelected,
  useIsEditingMessage,
  useIsMessageSelected,
  useMessageEditReservedBlockSize,
  useMessageEditReservedInlineSize,
  useSelectionActive,
} from "#state";
import { useArtViewer } from "../hooks/art-viewer-context.tsx";
import { AttachmentUrlProvider } from "../hooks/attachment-url-provider.tsx";
import { useArtControl } from "../hooks/use-art-control.ts";
import { useEnterMotion } from "../hooks/use-enter-motion.ts";
import { resolveRowAttribution, speakerThemesByName } from "../lib/attribution.ts";
import { avatarTreatmentFor } from "../lib/avatar-treatment.ts";
import type { GreetingBinding } from "../lib/greeting-window.ts";
import { MESSAGE_SELECT_NAME, messageArticleName } from "../lib/message-action-names.ts";
import { actionsRevealFor } from "../lib/message-actions-reveal.ts";
import { resolveMessageRenderContext } from "../lib/message-render-context.ts";
import { MESSAGE_ROW_SKINS } from "../lib/message-row-variants.ts";
import type { MoveNeighbours } from "../lib/move-neighbours.ts";
import type { RoomSheet } from "../lib/room-sheets.ts";
import { gutterRailFor, headerShape, identitySlots, rowMirrored } from "../lib/row-placement.ts";
import { toolBoundaryDisplayMessage } from "../lib/tool-prose.ts";
import { MessageActionsRow } from "./message-actions-row.tsx";
import type { MessageMetadataVisibility } from "./message-metadata-row.tsx";
import { MessageMetadataRow } from "./message-metadata-row.tsx";
import { artViewFor, placePortraitNumber, renderRowAvatar } from "./message-row-avatar.tsx";
import { renderContextBoundaryDivider } from "./message-row-divider.tsx";
import { placeRowHeader, renderRowNameRow } from "./message-row-header.tsx";
import { MessageContentColumn, MessageRowBody, MessageRowRoot } from "./message-row-layout.tsx";
import {
  renderRowBubble,
  renderRowReasoning,
  renderRowSwipe,
  renderRowToolCalls,
  resolveColumnStyle,
  resolveGenerationCredit,
  resolveMessageFooter,
  resolveRowContent,
  rowTrains,
  themedColumnContent,
} from "./message-row-parts.tsx";

export interface MessageRowProps {
  readonly message: MessageView;
  readonly chatStyle: keyof typeof MESSAGE_ROW_SKINS;
  readonly avatarSize?: AppearanceSettings["avatarSize"] | undefined;
  readonly avatarShape?: AppearanceSettings["avatarShape"] | undefined;
  readonly avatarAspect?: AppearanceSettings["avatarAspect"] | undefined;
  readonly avatarRing?: AppearanceSettings["avatarRing"] | undefined;
  /** Hides the avatar image only; the speaker name stays. */
  readonly showInChatAvatars?: boolean | undefined;
  /** True only for the tail assistant message (the swipe-eligible row). */
  readonly showSwipes?: boolean;
  /** The transcript's last row: a bare skin shows its actions and keeps its minimum size only here. */
  readonly lastRow?: boolean;
  /** Keep the identity header pinned within its own row while it crosses the transcript edge. */
  readonly stickyAttribution?: boolean | undefined;
  readonly participants?: ReadonlyMap<CharacterId, ParticipantView> | undefined;
  /** The room's narrator policy (`ChatDetail.narratorRender`), which a narrator row renders at. */
  readonly narratorRender?: NarratorRenderPolicy | undefined;
  /** The per-chat macro-name producer — one source for both the attribution badge and `{{char}}`/`{{user}}`. */
  readonly characterNamesById: ReadonlyMap<CharacterId, RowCharacterName>;
  readonly personaNamesById: ReadonlyMap<PersonaId, RowPersonaName>;
  readonly personaAvatarsById?: ReadonlyMap<PersonaId, string | null> | undefined;
  /** The assistant-row portrait floor — a character removed from the room keeps its historical avatar
   *  from this producer (its `ParticipantView` is gone; `participants` no longer carries the hash). */
  readonly characterAvatarsById?: ReadonlyMap<CharacterId, string | null> | undefined;
  readonly activePersonaId?: PersonaId | null | undefined;
  /** The chat's anchor persona id — the null-stamp `{{user}}`/`{{persona}}` macro fallback (distinct
   *  from `activePersonaId`, the badge fallback). */
  readonly anchorPersonaId?: PersonaId | null | undefined;
  /** The viewing principal's user id (render-trust "own input" comparand). Absent/null ⇒ everything
   *  stays untrusted (fail-closed). */
  readonly viewerUserId?: UserId | null | undefined;
  /** The chat-level §4.8 lenient naked-HTML card-wrap verdict (game chat + `features.immersiveHtml`) —
   *  resolved once by the surface, folded into this row's render policy. Absent ⇒ off. */
  readonly lenientHtmlCards?: boolean | undefined;
  /** The room is a game whose immersive HTML cards are off, folded into this row's render policy. Absent ⇒ not. */
  readonly gameCardsOff?: boolean | undefined;
  /** The room's sheets written before this row (`roomSheetsBefore`), resolved once by the surface. Absent ⇒ none. */
  readonly roomSheets?: readonly RoomSheet[] | undefined;
  /** Present ⇒ this row is a SEEDED GREETING still inside its malleability window: the swipe slot pages the
   *  card's alternates through `chat.setSeededGreeting` instead of the row's own generated variants
   *  (D166). Absent ⇒ the ordinary variant strip. */
  readonly greeting?: GreetingBinding | undefined;
  readonly autoFixMarkdown?: boolean | undefined;
  /** The transcript's display scripts, resolved once by the list surface (one read for every row). `undefined`
   *  while that read loads, which holds the settled row rather than drawing its raw text. */
  readonly displayScripts?: readonly RegexScriptRow[] | undefined;
  /** The room's present human seats (`roomStandingOf`), read by a display script scoped by its author's standing. */
  readonly roomStanding: RoomStanding;
  /** This row's display depth (`displayDepthsOf`): 0 is the newest, undefined for a row the count skips. */
  readonly displayDepth: number | undefined;
  /** The `appearance.colorQuotedSpeech` pref, folded into this row's render policy. Absent ⇒ ON. */
  readonly colorQuotedSpeech?: boolean | undefined;
  /** Phase 4b §B.5.5 — the reasoning-disclosure glyph pref, threaded to the SETTLED reasoning block exactly
   *  as the surface threads it to the live ghost row. */
  readonly showLLMReasoningIcon?: boolean | undefined;
  /** Undefined ⇒ every metadata chip hidden. */
  readonly metadataVisibility?: MessageMetadataVisibility | undefined;
  /** RAWVIEW/WIREBTN — the viewer holds the room HOST role (`ChatDetail.viewerIsHost`). Threaded to the
   *  ACTION cluster, whose kebab gates the host-only per-variant wire inspector on it (it used to reach the
   *  metadata row; that row is data-only now). Absent ⇒ not host (fail-closed). */
  readonly viewerIsHost?: boolean | undefined;
  readonly messageActions?: "expanded" | "hover" | undefined;
  /** What lies above and below this row — the host's Move up / Move down in the edit toolbar. */
  readonly neighbours?: MoveNeighbours | undefined;
  /** True for the one row that is the "last-in-context" boundary; renders a quiet divider above it. */
  readonly contextBoundary?: boolean;
  /** The present-tense fit budget segments shown on the boundary divider when the previewFit query has resolved;
   *  absent ⇒ the bare "In context from here" line. */
  readonly contextBoundarySegments?: readonly string[] | undefined;
  /** The LINEAR-tier compaction summary covering the span ABOVE the boundary (previewFit `compactSummary`),
   *  or null. Non-null ⇒ the divider reports older messages are compacted into a summary + offers a peek at
   *  this text; null ⇒ the plain cutoff line. */
  readonly contextBoundaryCompactSummary?: string | null | undefined;
  /** True only when this mount is a genuinely-new arrival, never "the row mounted" (a windowed row
   *  remounts on scrollback). Latched at mount by `useEnterMotion`. */
  readonly enterMotion?: boolean;
  /** The §6c/M8 message-footer seam; absent ⇒ no footer. */
  readonly surfaceContributors?: ContributorRegistry<ChatSurfaceContribution> | undefined;
  /** The §6c per-tool-name renderer registry; absent ⇒ every record renders through the generic
   *  `ToolCallBlock`. */
  readonly toolRenderers?: ContributorRegistry<ToolRenderer> | undefined;
}

const NO_METADATA_VISIBLE: MessageMetadataVisibility = {
  showTimestamps: false,
  showMessageId: false,
  showModelIcon: false,
  showTokenCount: false,
  showGenerationTimer: false,
  showGenerationCost: false,
};

/** THE ROW HAS EXACTLY ONE AVATAR SLOT: the identity GUTTER, a SIBLING of the content column (§B.1). It sits
 *  leading, or trailing for a user row in a skin that mirrors it (`RowSkin.mirrorUser`: bubble, echo, tide).
 *
 *  THE CHIP KEEPS THE READER'S SIZE AT EVERY WIDTH (`avatarSize`, default `lg` 40px, as Moonlit Echoes'
 *  Glimmer preset); at a phone-width column only the gap tightens, from `row` 8px to `field` 6px.
 *
 *  THE SLOT'S ABSENT ARM COSTS NOTHING: `renderRowAvatar` returns null when `showInChatAvatars` is off or the
 *  row resolved no name, and a null child is no flex item, so `gap` leaves no phantom inset. */
export function MessageRow({
  message,
  chatStyle,
  avatarSize = "lg",
  avatarShape = "round",
  avatarAspect = "square",
  avatarRing = "none",
  showInChatAvatars = true,
  showSwipes = false,
  lastRow = false,
  stickyAttribution = false,
  participants,
  narratorRender,
  characterNamesById,
  personaNamesById,
  personaAvatarsById,
  characterAvatarsById,
  activePersonaId,
  anchorPersonaId,
  viewerUserId,
  lenientHtmlCards,
  gameCardsOff,
  roomSheets,
  greeting,
  autoFixMarkdown,
  displayScripts,
  roomStanding,
  displayDepth,
  colorQuotedSpeech,
  showLLMReasoningIcon = false,
  metadataVisibility = NO_METADATA_VISIBLE,
  viewerIsHost = false,
  messageActions,
  neighbours,
  contextBoundary = false,
  contextBoundarySegments,
  contextBoundaryCompactSummary,
  enterMotion = false,
  surfaceContributors,
  toolRenderers,
}: MessageRowProps): ReactElement {
  const columnRef = useRef<HTMLDivElement>(null);
  const arrival = useEnterMotion(enterMotion);
  const viewArt = useArtViewer();
  const artControl = useArtControl();
  useEffect(() => {
    if (!appearanceMessageRegistryEnabled()) {
      return;
    }
    return registerAppearanceMessageSnapshot(message.id, {
      avatarAspect,
      avatarRing,
      avatarShape,
      avatarSize,
      autoFixMarkdown: autoFixMarkdown ?? false,
      chatStyle,
      colorQuotedSpeech: colorQuotedSpeech ?? true,
      messageActions: messageActions ?? "hover",
      metadataVisibility,
      showInChatAvatars,
      showLLMReasoningIcon,
    });
  }, [
    avatarAspect,
    avatarRing,
    avatarShape,
    avatarSize,
    autoFixMarkdown,
    chatStyle,
    colorQuotedSpeech,
    message.id,
    messageActions,
    metadataVisibility,
    showInChatAvatars,
    showLLMReasoningIcon,
  ]);
  const skin = MESSAGE_ROW_SKINS[chatStyle];
  const role = message.role;
  // ONE binding for both the attribution ownership test and the render-policy own-input comparand.
  const viewer = viewerUserId ?? null;
  const attribution = resolveRowAttribution({
    role,
    characterId: message.characterId,
    personaId: message.personaId,
    participants,
    characterNamesById,
    personaNamesById,
    personaAvatarsById,
    characterAvatarsById,
    activePersonaId,
    // The pair that scopes the legacy activePersonaId fallback to the viewer's OWN row — without it a
    // member's null-persona message renders under the viewer's persona (live 2026-08-03).
    authorUserId: message.authorUserId,
    viewerUserId: viewer,
    // The row's DECLARED purpose (D129) — never the room's current output dial.
    kind: message.kind,
  });
  const installForbidsExternalMedia = useRenderPolicyFloor().forbidExternalMedia;
  const render = resolveRowRenderPolicy({
    role,
    authorUserId: message.authorUserId,
    characterId: message.characterId,
    viewerUserId: viewer,
    participants,
    kind: message.kind,
    narrator: narratorRender,
    installForbidsExternalMedia,
    lenientHtmlCards,
    gameCardsOff,
    colorQuotedSpeech,
    viewerIsHost,
  });
  // Edit mode lives in the external draft store, not local useState — a windowed row unmounts on
  // scroll and would silently drop mid-edit state.
  const editing = useIsEditingMessage(message.id);
  // #245 — the footprint the Edit action measured off the read-mode column. Read from the same external
  // store as the mode flag so windowing cannot discard either reservation.
  const reservedInlineSize = useMessageEditReservedInlineSize(message.id);
  const reservedBlockSize = useMessageEditReservedBlockSize(message.id);
  const selecting = useSelectionActive();
  const selected = useIsMessageSelected(message.id);
  const renderContext = resolveMessageRenderContext({
    participants,
    characterNamesById,
    personaNamesById,
    anchorPersonaId,
    autoFixMarkdown,
    displayScripts,
    room: roomStanding,
  });
  const displayedMessage = toolBoundaryDisplayMessage(message, editing);
  const speakerThemes = speakerThemesByName(participants);
  // The narrator row's outer name is UNCONDITIONAL, like every other row's. Suppressing it once the body
  // resolved speaker spans was considered and REVERSED (owner, 2026-08-03): the narrator narrates — the
  // unattributed prose between the character spans is its OWN voice, and the row label is that voice's
  // attribution, not a redundant repeat of the in-block labels. Do not re-propose it as an improvement.
  const content = resolveRowContent({
    editing,
    message: displayedMessage,
    trains: rowTrains(displayedMessage, editing, skin.bubbleLayout === "trains"),
    render,
    renderContext,
    speakerThemes,
    narratorVoiced: isNarratorVoiced(message.kind),
    roomSheets,
    displayDepth,
    viewerIsHost,
    neighbours,
  });

  const decoration =
    skin.bubbleDecoration?.({
      kind: attribution.kind,
      avatarHash: attribution.avatarHash,
      name: attribution.name,
      hueSeed: attribution.hueSeed,
      role,
      showInChatAvatars,
    }) ?? null;
  const [artFailed, setArtFailed] = useState(false);
  const avatarTreatment = avatarTreatmentFor(skin, attribution.kind, decoration, artFailed);
  // arm B: the two placement facts are single-homed beside the skin table that decides them.
  const gutterRail = gutterRailFor(skin, role);
  const mirrored = rowMirrored(skin, role);
  const chipInHeader = skin.chipPlacement === "header";
  const avatarNode = renderRowAvatar({
    attribution,
    avatarTreatment,
    showInChatAvatars,
    avatarSize,
    avatarShape,
    avatarAspect,
    avatarRing,
    alignToInsideHeader: skin.headerPlacement === "inside" && !chipInHeader,
    gutterRail,
    mirrored,
    viewArt,
    artControl,
  });
  const { welded: weldedAvatar, numberSeated } = placePortraitNumber({
    skin,
    portrait: avatarTreatment === "sticky-portrait" ? avatarNode : null,
    message,
    visibility: metadataVisibility,
  });
  const slots = identitySlots(skin, mirrored, weldedAvatar !== null, avatarNode);
  // §6c/M8 message-footer: absent for a pre-commit draft-greeting row (no `surfaceContributors` passed).
  const footerContributions = resolveMessageFooter(surfaceContributors, message);
  const generationCredit = resolveGenerationCredit(metadataVisibility);
  // The swipe foot is built once and placed by the skin: inside its container, or under a train.
  const swipeFoot = renderRowSwipe({ editing, showSwipes, role, greeting, message, foot: skin.swipeFoot });
  const swipeInside = skin.swipeFoot.placement === "inside" ? swipeFoot : null;
  const swipeBelow = skin.swipeFoot.placement === "below" ? swipeFoot : null;
  const canHover = useHoverCapable();
  const actionsReveal = actionsRevealFor(skin, lastRow, messageActions, canHover);
  const shape = headerShape(skin, lastRow, canHover);
  // #288 — THE HEADER IS BUILT ONCE AND PLACED ONCE. `inside` (seven of the eight skins) hands it to the
  // bubble, which renders it as the container's own header row; `outside` (tide, whose train of pills has
  // no single container to be inside) keeps the pre-#288 sibling above the box. Splitting the node from
  // its placement is what makes "one header" structural rather than a convention two branches must agree
  // on — see `HeaderPlacement` in message-row-variants.ts for the two-plate defect it closes.
  const header = placeRowHeader(
    renderRowNameRow({
      attribution,
      message,
      role,
      showTimestamp: metadataVisibility.showTimestamps,
      stickyAttribution,
      actionsReveal,
      edges: skin,
      mirrored,
      chip: slots.header,
      stackStamp: skin.phoneStamp === "stacked",
      rule: skin.headerRule,
      shape,
      // B7 — the picker's segment-target parse keys the SAME character-name set the span renderer uses
      // (`speakerThemesByName`'s keys); the actions row narrator-gates it against `message.kind` itself.
      actions:
        editing || selecting ? null : (
          <MessageActionsRow
            columnRef={columnRef}
            message={message}
            messageActions={actionsReveal}
            greetingBound={greeting !== undefined}
            viewerIsHost={viewerIsHost}
            characterSeats={[...(participants?.values() ?? [])]}
            generationCredit={generationCredit}
            characterNames={[...speakerThemes.keys()]}
            chip={skin.actionsRow.chip}
          />
        ),
    }),
    skin.headerPlacement,
  );

  return (
    // The boundary divider is a sibling before the article, never nested inside role="article".
    <AttachmentUrlProvider chatId={message.chatId} content={message.content}>
      {renderContextBoundaryDivider(contextBoundary, contextBoundarySegments, contextBoundaryCompactSummary)}
      <MessageRowRoot
        skin={skin}
        messageRole={role}
        hoverGroup={true}
        arrival={arrival}
        selecting={selecting}
        role="article"
        aria-label={messageArticleName(attribution.name, message.position)}
        data-message-id={message.id}
        data-slot="message-row"
        data-role={role}
        data-kind={attribution.kind}
      >
        {/* The checkbox's touch square lives inside its own layout box, so it cannot reach into the next row's avatar reach. */}
        {selecting ? (
          <Row align="center" touchFloor="block">
            <Checkbox aria-label={MESSAGE_SELECT_NAME} checked={selected} onCheckedChange={(): void => toggleMessageSelected(message.id)} />
          </Row>
        ) : null}
        {/* arm B — flex for `anchored`, a three-rail GRID for `gutterCentred`, whose rails centre the
            READING COLUMN on its own: with the chip inside the centred unit the prose measured 285px from a
            1280px row's left and 245px from its right, and snapped to 265/265 the moment avatars were
            toggled off — a 20px slide caused by an unrelated setting. Below `@4xl` the grid arm resolves to
            the same in-flow two-track gutter: arm B applies where a margin exists, and where the track IS
            the viewport it cannot, which is a fact of the ruling's input rather than a deviation from it.
            The avatar stays a SIBLING of the column in both arms — §B.1 intact, placement only. */}
        <MessageRowBody skin={skin} gutterChip={slots.leading !== null || slots.trailing !== null}>
          {slots.leading}
          {/* #245 — THE ROW HOLDS ITS OWN BOX OPEN WHILE IT IS EDITED. The column is content-sized (the
              row body shrink-wraps inside the track), and its max-content is usually the NAME ROW — whose
              action cluster is suppressed while editing, deliberately (the editor carries its own
              Save/Cancel). Measured on the shared-track stage: a two-word reply's column went 221px → 114px
              the instant the reader clicked Edit, and in `flat` it slid 42px sideways as well. The
              suppression is kept; what it vacates is reserved. `minInlineSize` (not a fixed size) so a
              longer draft can still grow the box out to the column's own cap. */}
          <MessageContentColumn ref={columnRef} skin={skin} mirrored={mirrored} style={resolveColumnStyle(reservedInlineSize, reservedBlockSize)}>
            {themedColumnContent(
              attribution.tokens,
              <>
                {header.above}
                {renderRowBubble({
                  role,
                  message: displayedMessage,
                  header: header.inside,
                  footer: swipeInside,
                  lastRow,
                  headerOverlaid: !shape.ownLine,
                  content,
                  reasoning: renderRowReasoning({ editing, message, renderContext, showLLMReasoningIcon, viewerIsHost, viewerUserId, displayDepth }),
                  trains: rowTrains(displayedMessage, editing, skin.bubbleLayout === "trains"),
                  skin,
                  decoration,
                  weldedAvatar,
                  mirrored,
                  render,
                  renderContext,
                  speakerThemes,
                  narratorVoiced: isNarratorVoiced(message.kind),
                  roomSheets,
                  displayDepth,
                  editing,
                  // The art pane lies over the editor at enlarged text; while editing it is plain paint, so the chip stays the one opener and the editor's controls take the press.
                  artView: editing ? null : artViewFor(viewArt, attribution, artControl),
                  onArtFailed: setArtFailed,
                })}
              </>,
            )}
            {renderRowToolCalls({ editing, message, renderers: toolRenderers, viewerIsHost, viewerUserId })}
            {/* #106 — the two chrome bands BELOW the bubble. Unlike the name row they are outside any
                bubble fill in EVERY mode, so their scrim is mode-independent (the skin's `chromeBacking`
                is not consulted here). Both self-gate on `data-has-bg-image`: no wallpaper, no chip. */}
            {editing ? null : <MessageMetadataRow message={message} numberSeated={numberSeated} viewerIsHost={viewerIsHost} visibility={metadataVisibility} />}
            {swipeBelow}
            {/* `empty:hidden` on the footer is LOAD-BEARING, caught on a live drive: a contribution can be
                REGISTERED and still render nothing (TurnToolCallsDisclosure returns null for a turn with no
                records), so `footerContributions.length > 0` does not mean anything paints. Before the
                scrim that left an invisible empty box; with it, every ordinary reply grew a full-width
                chrome bar under the bubble. No CT saw it — a rendered drive did. */}
            {footerContributions.length === 0 ? null : (
              <Stack gap="field" data-slot="message-footer" hiddenAt="empty" plate="chrome">
                {footerContributions.map((c) => (
                  <Fragment key={c.id}>{c.body({ message })}</Fragment>
                ))}
              </Stack>
            )}
          </MessageContentColumn>
          {slots.trailing}
        </MessageRowBody>
      </MessageRowRoot>
    </AttachmentUrlProvider>
  );
}
