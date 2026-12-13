// The CARD ARCHIVE — the Scene tab's "Cards" section: every immersive card in the
// visible transcript, newest first, as a title list that opens the full sandboxed card in a lightbox dialog.
// Apart from rpg-scene-tab.tsx. The transcript keeps the inline
// render; this is the "find that letter again" record surface. Absent entirely when the game's immersiveHtml
// option is off (applicability, not a disabled twin). Cross-domain read rides `trpc.chat.listMessages`
// DIRECTLY (lockdown §12 — the transcript surface shares this exact cache key, so this is a cache read).

import type { ChatId } from "@orb/kit/ids";
import { ImmersiveCard } from "@orb/ui/immersive-card";
import { Stack } from "@orb/ui/layout";
import { holdsExternalMedia, holdsScript, useSandboxTheme } from "@orb/ui/sandbox-frame";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useState } from "react";
import { CharacterTrustNotice, FormingChip, FrameFaultNotice, MutedLine, QueryBoundary, useFramedLinkConfirm, ViewerDialog } from "#components";
import { QueryErrorState, roomRosterOptions, roomTailOptions, SkeletonRows, useCardFrame, useRenderPolicyFloor, useSuspenseQueries, useTRPC } from "#data";
import type { ArchivedCard } from "../lib/archived-cards.ts";
import { cardLabel, collectArchivedCards } from "../lib/archived-cards.ts";
import { RPG_JOURNAL_SCOPE_LABELS, RPG_SCENE_CARDS_READ_LABEL, RPG_SCENE_NO_CARDS_LINE } from "../lib/rpg-names.ts";
import { RpgCardRow } from "./rpg-card-row.tsx";
import { Kicker } from "./rpg-kicker.tsx";

/** The archived-card LIGHTBOX — the one sandboxed-card dialog (this file is the gate-sanctioned Dialog
 *  home for the card-viewer species; Journal's day-group archive reuses it rather than minting a second
 *  raw-Dialog site). `openKey` addresses the card; `null` ⇒ closed. */
export function RpgCardLightbox({
  cards,
  openKey,
  onOpenChange,
  chatId,
}: {
  readonly cards: readonly ArchivedCard[];
  readonly openKey: string | null;
  readonly onOpenChange: (key: string | null) => void;
  /** The room the archive belongs to — the card-frame doorway selector. Absent (a story mount) ⇒ the
   *  srcdoc floor, which is the transcript's own fallback delivery and never a laxer one. */
  readonly chatId?: ChatId | undefined;
}): ReactElement {
  const openCard = cards.find((c) => c.key === openKey);
  return (
    <ViewerDialog
      title={cardLabel(openCard?.title ?? null)}
      open={openCard !== undefined}
      onOpenChange={(open: boolean): void => onOpenChange(open ? openKey : null)}
    >
      {openCard === undefined ? null : <ArchivedCardBody card={openCard} chatId={chatId} />}
    </ViewerDialog>
  );
}

/** The lightbox's card body. A COMPONENT because the routed card-frame handle is minted with a hook — and
 *  the card carries the ORIGIN ROW's render policy on BOTH axes: the archive is a second lens on the same
 *  authored content, so its sandbox CSP must be the transcript's, never a laxer default.
 *
 *  It frames as the transcript's card does: a lost handle mints once more and then draws the floor and its error state, a frame that falls
 *  to its floor gives the card up, a link opens only through the shared confirm, and a forming chip holds the body
 *  until the routed frame draws. */
function ArchivedCardBody({ card, chatId }: { readonly card: ArchivedCard; readonly chatId: ChatId | undefined }): ReactElement {
  const { themeTokens, cardStyleTokens: styleTokens, fontFamily } = useSandboxTheme();
  const frame = useCardFrame(
    chatId === undefined ? undefined : { chatId, characterId: card.characterId, html: card.html, css: undefined, themeTokens, styleTokens, fontFamily },
    "card",
  );
  const links = useFramedLinkConfirm();
  // The routed document's own grant; the srcdoc floor runs no script and loads external media only as the card allows.
  const granted = frame.mint.state === "routed" ? frame.mint.granted : { externalMedia: card.allowExternalMedia, interactive: false };
  const forming = frame.mint.state === "floor" || frame.mint.state === "faulted" ? undefined : <FormingChip title={cardLabel(card.title)} />;
  return (
    <>
      <ImmersiveCard
        html={card.html}
        {...(card.title === null ? {} : { title: card.title })}
        origin={card.origin}
        allowExternalMedia={card.allowExternalMedia}
        {...(frame.mint.state === "routed" ? { frameSrc: frame.mint.url } : {})}
        {...(forming === undefined ? {} : { pending: forming })}
        onLink={links.requestLink}
        onMissing={frame.onMissing}
        onFloor={frame.giveUp}
        {...(frame.mint.state === "faulted" ? { notice: <FrameFaultNotice kind="card" fault={frame.mint.fault} onRetry={frame.mint.retry} /> } : {})}
      />
      {links.confirm}
      {/* The transcript card's trust notice, from the same facts it reports (`card-block.tsx`). The archive draws only in a
          game whose cards are on, so the held-cards notice never applies here. */}
      {chatId === undefined ? null : (
        <CharacterTrustNotice
          frames={[
            {
              chatId,
              characterId: card.characterId,
              carriedFrom: [],
              granted,
              needsScripts: frame.mint.state === "routed" && holdsScript(card.html),
              needsMedia: holdsExternalMedia(card.html, undefined),
            },
          ]}
        />
      )}
    </>
  );
}

/** Placeholder rows while the transcript lands — a height, never a population claim. */
const ARCHIVE_PENDING_ROWS = 2;

export interface RpgSceneCardsProps {
  readonly chatId: ChatId;
  readonly enabled: boolean;
}

/** The card-archive section (parity-plus P4). Renders nothing when the game's immersiveHtml option is OFF
 *  (applicability, never a disabled twin); with cards ON but none written yet it renders the honest empty
 *  doorway — the section is silent-when-empty ONLY for a game that can't have cards at all (RV-2: an
 *  invisible section reads as an absent feature, and the Journal "Cards" scope already words this state). */
export function RpgSceneCards({ chatId, enabled }: RpgSceneCardsProps): ReactElement | null {
  if (!enabled) {
    return null;
  }
  // The kicker sits outside the boundary so the heading names the section in every arm, the error arm included;
  // that arm is the shared error state itself. RESERVED per chat: the resync doorway
  // below would otherwise jump when a later read lands, and the settled height is that chat's card count, so a
  // shared key would hand one room's box to another. `surface-box-store` never evicts, so each game chat this
  // device opens leaves one number behind; that is bounded by the rooms a person plays and costs bytes.
  return (
    <Stack gap="field" data-slot="rpg-card-archive">
      <Kicker>{RPG_JOURNAL_SCOPE_LABELS.cards}</Kicker>
      <QueryBoundary
        resetKeys={[chatId]}
        fallback={<SkeletonRows count={ARCHIVE_PENDING_ROWS} />}
        renderError={(_error, retry): ReactElement => <QueryErrorState label={RPG_SCENE_CARDS_READ_LABEL} onRetry={retry} />}
        reserveKey={`rpg.cardArchive.${chatId}`}
      >
        <ArchiveBody chatId={chatId} />
      </QueryBoundary>
    </Stack>
  );
}

function ArchiveBody({ chatId }: Pick<RpgSceneCardsProps, "chatId">): ReactElement {
  const trpc = useTRPC();
  const [{ data: messages }, { data: chat }] = useSuspenseQueries({
    queries: [roomTailOptions(trpc, { chatId }), roomRosterOptions(trpc, { chatId })],
  });
  const [openKey, setOpenKey] = useState<string | null>(null);
  const installForbidsExternalMedia = useRenderPolicyFloor().forbidExternalMedia;
  const cards = collectArchivedCards(messages.messages, {
    participants: chat.participants,
    narrator: chat.narratorRender,
    viewerUserId: chat.viewerUserId,
    installForbidsExternalMedia,
  }).toReversed();
  if (cards.length === 0) {
    return <MutedLine>{RPG_SCENE_NO_CARDS_LINE}</MutedLine>;
  }
  return (
    <Stack gap="field">
      <Text voice="gloss">{cards.length} total</Text>
      {cards.map((card) => (
        <RpgCardRow key={card.key} card={card} onOpen={setOpenKey} />
      ))}
      <RpgCardLightbox cards={cards} openKey={openKey} onOpenChange={setOpenKey} chatId={chatId} />
    </Stack>
  );
}
