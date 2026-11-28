// The composer keeps command menus and generation groups above Chat options, the draft and Send.
// When the utilities row is wider than its room it hands actions to the Message tools menu in a fixed order: Try another
// reply and Continue the reply, then Draft your line. Generate reply and the menu door stay in the row
// (`hooks/use-reply-row-overflow.ts`).
// The connection readout is the next-turn line under
// the composer card (`composer-next-turn-line.tsx`), not a slot here.
//
// DUAL-MODE: empty composer = the plain action; typed text = the guided action (the text IS the steer,
// fired through the existing `steerFor` → `guided` funnel). The typed-text-becomes-steer contract is taught
// by (1) the at-action hover cue and (2) the icons' CHARGE state (primary/ember when the composer has text).
//
// PER-ACTION CLEAR (the reroll ergonomic): Impersonate/Response/Continue CONSUME the steer (clear the
// composer; a failure restores it via the D57 onFireError path); Swipe KEEPS it (reroll again and again
// with the same guidance, never re-typed).
//
// SHOW-EVERYTHING ([[no-separate-reduced-modes]]): all four icons ALWAYS render — a phase-unavailable icon
// is aria-disabled (Base UI `focusableWhenDisabled` keeps it hoverable) with its reason in the tooltip, in
// the control's `aria-describedby` description, and — for the band-wide send refusal — as visible copy at a
// coarse pointer (#2443). A no-connection refusal is stated once, by the next-turn line (`refusalStatedBy`).
// Response is never disabled (it generates a reply against any tail), which is why it hosts
// empty-send-generate.
//
// EVERY ICON FIRES AGAINST A REAL ROOM (D166). Response used to
// carry a second label ("Generate opening") and a second fire path that CREATED the chat with
// `opening:"generate"`; impersonate carried a force-commit. The room exists from the creation click, so both
// are ordinary turns and the cluster takes a `chatId`, not a phase.
//
// ONE SPEAK-AS DOOR (#539, the #520/#532 duplicate-action-door class). `Their reply` used to host a FIFTH
// control — the standalone `SpeakAsSelect` dropdown — beside Response, ~150px apart, both offering
// "Auto + one item per character" and both firing `chat.generate` with a `speakerCharacterId`. They were not
// two features: the Response submenu is a strict SUPERSET (it carries the composer's typed steer as `guided`
// and the `afterAssistant` responseNudge), and the standalone one silently DISCARDED both — it was the
// LOSING arm of the 2026-07-25 parity audit's F5 fork ("speak-as consumes the draft as steer, OR the wand's
// Response grows a speaker submenu"), left standing after the submenu arm shipped. Retired here; the
// Response tooltip names the speaker choice in a multi-character room so the affordance stays legible.
//
// THE ONE CONDITIONAL CONTROL (IMP-2): while the impersonate STREAM fills the composer, its Stop belongs
// beside Draft your line inside `Your message` because both govern the same user-draft operation. The
// terminal turn Stop remains in `Send controls`: it aborts a chat TURN, which an impersonation is not.
// While drafting runs, every icon's reason names the stream instead of a phantom current reply.

import type { GuidedImpersonatePerson } from "@orb/contracts/preset";
import { isRpgEngaged } from "@orb/contracts/rpg";
import type { CharacterId, ChatId } from "@orb/kit/ids";
import { FastForward, RotateCcw } from "@orb/ui/icons";
import { Row, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import { useQuery } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";
import { roomRosterOptions, useGatedQuery, useTRPC } from "#data";
import { IMPERSONATE_IN_FLIGHT, IMPERSONATE_WAIT_FOR_TURN, STEER_CUE_CONTINUE, STEER_CUE_SWIPE, SWIPE_NEEDS_REPLY } from "#lib";
import type { ComposerDraftWrite } from "#state";
import { useComposerFieldWrap } from "../hooks/use-composer-field-wrap.ts";
import { useComposerUtilities } from "../hooks/use-composer-utilities.ts";
import { useGuidedActions } from "../hooks/use-guided-actions.ts";
import type { ReplyRowOverflowLevel } from "../hooks/use-reply-row-overflow.ts";
import { useReplyRowOverflow } from "../hooks/use-reply-row-overflow.ts";
import type { SendRefusal } from "../hooks/use-send-availability.ts";
import { CHAT_CONTINUE_REPLY_NAME } from "../lib/chat-surface-names.ts";
import { COMPOSER_THEM_GROUP_NAME, COMPOSER_YOU_GROUP_NAME } from "../lib/composer-menu-names.ts";
import { filterCharacters } from "../lib/roster.ts";
import { GuidedIconButton, ImpersonateGuidedButton, ImpersonateStopButton, ResponseGuidedButton } from "./composer-guided-buttons.tsx";
import type { ComposerImageControls } from "./composer-media-group.tsx";
import type { ComposerDraftAction, ComposerMovedReplyActions } from "./composer-utility-menu.tsx";
import { ComposerGuidedUtilityMenu } from "./composer-utility-menu.tsx";
import { RewriteDialog } from "./rewrite-dialog.tsx";
import { useRewriteModal } from "./use-rewrite-modal.ts";

/** The actions the row has handed to the menu at `level`: nothing, the two secondary replies, or those and Draft your line. */
function movedReplyActions(
  level: ReplyRowOverflowLevel,
  actions: ComposerMovedReplyActions & { readonly draft: ComposerDraftAction },
): ComposerMovedReplyActions | undefined {
  if (level === 0) {
    return undefined;
  }
  return { swipe: actions.swipe, continuation: actions.continuation, draft: level === 2 ? actions.draft : undefined };
}

export interface ComposerGuidedClusterProps {
  readonly chatId: ChatId;
  readonly value: string;
  readonly onChange: ComposerDraftWrite;
  /** True while the composer's own Send is in flight — the whole cluster idles (one action at a time). */
  readonly busy?: boolean | undefined;
  /** The tail canon row's role is assistant — gates Swipe/Continue and drives the Response `afterAssistant`
   *  nudge flag. False on an empty chat / a user-tail chat. */
  readonly tailIsAssistant: boolean;
  /** The image controls, re-homed into the ✨ utility menu (owner). */
  readonly imageControls: ComposerImageControls;
  /** The honest-refusal pre-send gate (#54): the chat's resolved connection can't deterministically serve a
   *  turn, so EVERY fire action (impersonate/swipe/response/continue + the ✨-menu turn rows) disables with
   *  `sendUnavailableReason`. Engine-agnostic; the reason wins over a phase reason (both are persistent). */
  readonly sendAvailability: SendRefusal;
  /** The id of the element that already states the send refusal (the next-turn line). The band's refusal line
   *  then stands down and each control it idles is described by that element. */
  readonly refusalStatedBy: string | undefined;
  /** The room options door beside the draft. */
  readonly chatControl: ReactNode;
  readonly actionContributions: readonly ReactNode[];
  readonly roomContributions: readonly ReactNode[];
  readonly mediaContributions: readonly ReactNode[];
  /** The composer's Simple send: post the draft and its attachments with no reply. Absent when there is nothing to post. */
  readonly onSimpleSend: (() => void) | undefined;
  /** The composer-owned terminal send/stop control beside the draft. */
  readonly sendControl: ReactNode;
  readonly messageInput: ReactNode;
}

/** The paired menu doors, intact guided actions and terminal Send, with the refusal line below. */
export function ComposerGuidedCluster(props: ComposerGuidedClusterProps): ReactElement {
  const {
    chatId,
    value,
    onChange,
    busy = false,
    tailIsAssistant,
    imageControls,
    sendAvailability,
    refusalStatedBy,
    chatControl,
    actionContributions,
    roomContributions,
    mediaContributions,
    sendControl,
    messageInput,
    onSimpleSend,
  } = props;
  const guided = useGuidedActions({ chatId, onFireError: (firedText): void => onChange(firedText) });
  const utilities = useComposerUtilities(chatId);
  const trimmed = value.trim();
  const hasText = trimmed.length > 0;

  const rewrite = useRewriteModal(trimmed, guided.fireRewrite, onChange);
  const characters = useRoomCharacters(chatId);
  const game = useGameSteer(chatId);
  const viewerHosts = useViewerHostsRoom(chatId);

  const canTargetTail = guided.tailAssistantMessageId !== null;
  // The honest-refusal gate (#54) folds into `idle`: an unserveable connection idles EVERY fire action (they
  // all fire a doomed turn). `reasonFor` then lets the send cause WIN over the phase reason (both persistent):
  // a disabled icon on an off engine reads "Local engine is off…", not "needs a reply first".
  const anyBusy = guided.isPending || busy;
  const { unavailable: sendUnavailable, reason: sendUnavailableReason } = sendAvailability;
  const idle = !(anyBusy || sendUnavailable);
  // IMP-2 — a LIVE impersonate stream is the honest off-cause while it runs: it idles every icon, but nothing
  // is being generated into the transcript, so the generic "wait for the current reply to finish" pointed at a
  // turn the user could neither see nor stop. It wins over the send cause (it is the immediate one, and it
  // ends on its own or on the Stop rendered beside the icons); a phase reason loses to both.
  const impersonating = guided.stopImpersonation !== null;
  const streamOffReason = impersonating ? IMPERSONATE_IN_FLIGHT : undefined;
  const sendRefusal = sendUnavailable ? sendUnavailableReason : undefined;
  const persistentOffReason = streamOffReason ?? sendRefusal;
  // Only while the send refusal is the cause in force: a live draft stream wins, and its own reason is the detail.
  const offStatedBy = streamOffReason === undefined && sendUnavailable ? refusalStatedBy : undefined;
  const bandRefusal = refusalStatedBy === undefined ? sendRefusal : undefined;
  const reasonFor = (phaseReason: string): string => persistentOffReason ?? phaseReason;
  const swipeLabel = hasText ? "Try another reply with this direction" : "Try another reply";
  const continueLabel = hasText ? `${CHAT_CONTINUE_REPLY_NAME} with this direction` : CHAT_CONTINUE_REPLY_NAME;
  const replyEnabled = canTargetTail && idle;
  const {
    level,
    seats: [seatRow, seatTools, seatReplies, seatYou, seatSwipe, seatGenerate, seatContinuation],
  } = useReplyRowOverflow(guided.stopImpersonation !== null);
  const {
    wrapped: fieldWrapped,
    seats: [seatInput, seatDoor, seatField, seatSend],
  } = useComposerFieldWrap();

  // CONSUME actions clear the composer on fire; onFireError restores it on failure (D57).
  const fireAndClear = (run: (input: string) => void): void => {
    run(trimmed);
    onChange("");
  };
  // Impersonate is NON-PERSISTING (owner ruling): it DRAFTS the user's next line and FILLS the composer with
  // it for review (the ST flow) — the typed steer is consumed and REPLACED by the drafted line. Nothing is
  // committed; the user edits then sends normally. A failed draft restores the steer via onFireError (D57).
  const fireImpersonate = (person: GuidedImpersonatePerson): void => {
    guided.fireImpersonate(trimmed, person, (text) => onChange(text));
  };
  // Response: generate a reply (empty = plain and repeatable; text = guided). Passes `afterAssistant` so
  // the server appends the responseNudge on an assistant tail.
  const fireResponse = (speakerCharacterId: CharacterId | null): void => {
    guided.fireResponse(trimmed, { speakerCharacterId, afterAssistant: tailIsAssistant });
    onChange("");
  };

  const movedActions = movedReplyActions(level, {
    swipe: { label: swipeLabel, onAction: (): void => guided.fireSwipe(trimmed), enabled: replyEnabled, disabledReason: reasonFor(SWIPE_NEEDS_REPLY) },
    continuation: {
      label: continueLabel,
      onAction: (): void => fireAndClear(guided.fireContinue),
      enabled: replyEnabled,
      disabledReason: reasonFor(SWIPE_NEEDS_REPLY),
    },
    draft: { onPick: fireImpersonate, enabled: idle, disabledReason: reasonFor(IMPERSONATE_WAIT_FOR_TURN) },
  });

  return (
    <Stack minWidth="shrinks" minHeight="shrinks" width="full" grow="content" gap="glyph" data-slot="composer-guided-cluster">
      <Row align="center" justify="between" gap="glyph" className="shrink-0" minWidth="shrinks" data-slot="composer-utilities" ref={seatRow}>
        <Row aria-label="Composer tools" align="center" gap="glyph" className="shrink-0" role="group" ref={seatTools}>
          <ComposerGuidedUtilityMenu
            moved={movedActions}
            hasText={hasText}
            idle={idle}
            generationUnavailableReason={reasonFor("Wait for the current reply to finish")}
            canTargetTail={canTargetTail}
            guided={guided}
            utilities={utilities}
            onSimpleSend={onSimpleSend}
            onChange={onChange}
            onRewrite={rewrite.open}
            game={game}
            image={imageControls}
            roomContributions={roomContributions}
            mediaContributions={mediaContributions}
          />
          {actionContributions}
        </Row>
        <Row align="center" gap="glyph" className="shrink-0" ref={seatReplies}>
          <Row
            aria-label={COMPOSER_YOU_GROUP_NAME}
            className="shrink-0"
            data-slot="composer-you-actions"
            inert={level === 2}
            outOfFlow={level === 2}
            divider="end"
            gap="glyph"
            paddingInlineEnd="field"
            ref={seatYou}
            role="group"
          >
            <ImpersonateGuidedButton
              disabled={!idle}
              hasText={hasText}
              onPick={fireImpersonate}
              reason={reasonFor(IMPERSONATE_WAIT_FOR_TURN)}
              refusalStatedBy={offStatedBy}
            />
            {guided.stopImpersonation === null ? null : <ImpersonateStopButton onStop={guided.stopImpersonation} />}
          </Row>
          <Row aria-label={COMPOSER_THEM_GROUP_NAME} className="shrink-0" minWidth="shrinks" data-slot="composer-them-actions" gap="glyph" role="group">
            <Row className="shrink-0" inert={level > 0} outOfFlow={level > 0} ref={seatSwipe}>
              <GuidedIconButton
                icon={{ glyph: RotateCcw, fills: false }}
                label={swipeLabel}
                steerCue={STEER_CUE_SWIPE}
                hasText={hasText}
                disabled={!replyEnabled}
                reason={reasonFor(SWIPE_NEEDS_REPLY)}
                buttonTestId="composerGuidedSwipe"
                refusalStatedBy={offStatedBy}
                onFire={(): void => guided.fireSwipe(trimmed)}
              />
            </Row>
            <Row className="shrink-0" ref={seatGenerate}>
              <ResponseGuidedButton
                hasText={hasText}
                idle={idle}
                characters={characters}
                onFire={fireResponse}
                disabledReason={persistentOffReason}
                refusalStatedBy={offStatedBy}
              />
            </Row>
            <Row className="shrink-0" inert={level > 0} outOfFlow={level > 0} ref={seatContinuation}>
              <GuidedIconButton
                icon={{ glyph: FastForward, fills: true }}
                label={continueLabel}
                steerCue={STEER_CUE_CONTINUE}
                hasText={hasText}
                disabled={!replyEnabled}
                reason={reasonFor(SWIPE_NEEDS_REPLY)}
                buttonTestId="composerGuidedContinue"
                refusalStatedBy={offStatedBy}
                onFire={(): void => fireAndClear(guided.fireContinue)}
              />
            </Row>
          </Row>
        </Row>
      </Row>
      <Row
        align="center"
        gap="glyph"
        minWidth="shrinks"
        minHeight="controlMd"
        grow="content"
        data-field-wrapped={fieldWrapped ? "" : undefined}
        data-slot="composer-input"
        ref={seatInput}
      >
        <Row className="shrink-0" hiddenAt="empty" data-slot="composer-door" ref={seatDoor}>
          {chatControl}
        </Row>
        <Stack minHeight="shrinks" self="stretch" minWidth="composerField" grow={true} cap="fit" data-slot="composer-field" ref={seatField}>
          {messageInput}
        </Stack>
        <Row aria-label="Send controls" className="shrink-0" data-slot="composer-send" gap="field" ref={seatSend} role="group">
          {sendControl}
        </Row>
      </Row>
      <RewriteDialog
        chatId={chatId}
        canKeep={viewerHosts}
        open={rewrite.isOpen}
        onOpenChange={rewrite.setOpen}
        instruction={rewrite.instruction}
        onInstructionChange={rewrite.setInstruction}
        selected={rewrite.toggles}
        onToggle={rewrite.toggle}
        onApply={rewrite.apply}
      />
      {/* THE REFUSAL IS VISIBLE WHERE NO TOOLTIP CAN OPEN (#2443). When the cluster is off for a PERSISTENT
            cause, every icon here and the Send beside them carry the same one reason — and on a phone that
            reason had no carrier at all: Base UI's tooltip is `mouseOnly: true` with a `:focus-visible`-gated
            focus fallback, and an aria-disabled Base UI Button swallows its own click, so there is no press
            door to put it behind either. One line for the whole band, not one per control: the cause is the
            band's, the icons' own `aria-describedby` descriptions already name it per control for AT. Fine
            pointers keep the tooltip (`display:none` there, so the line is out of layout AND out of the a11y
            tree). A PHASE reason (no reply to target yet) is deliberately not shown here: it turns two of four
            icons off, names its own next step, and would otherwise stand under every empty chat on every
            phone. The IMPERSONATE-stream cause is not shown either: its string is a fragment written to follow
            "<Label> — " (`injection-copy.ts` guarantees full standalone sentences for the SEND causes only),
            and the Stop that ends it is already rendered beside the icons as visible chrome. A refusal another
            element already states (`refusalStatedBy`, the next-turn line) is not shown here either: one statement. */}
      {bandRefusal === undefined ? null : (
        <Text as="span" className="shrink-0" hiddenAt="fine" data-slot="composer-guided-refusal" voice="quiet">
          {bandRefusal}
        </Text>
      )}
    </Stack>
  );
}

/** The room's seated CHARACTERS for the Response speaker submenu (multi-character rooms). Empty/solo — the
 *  Response icon then fires Auto directly (no submenu). */
function useRoomCharacters(chatId: ChatId): ReturnType<typeof filterCharacters> {
  const trpc = useTRPC();
  const rosterQuery = useQuery(roomRosterOptions(trpc, { chatId }));
  return filterCharacters(rosterQuery.data?.participants ?? []);
}

/** The P5 game-steer state (D110-4): is this chat a LIVE game, and is plot-progression on? Reads off the
 *  same warm `getChat`/`getGame` caches the panel + old wand used (lockdown §12 direct cross-feature read). */
function useGameSteer(chatId: ChatId): { readonly isGame: boolean; readonly plotAvailable: boolean } {
  const trpc = useTRPC();
  const chatQuery = useQuery(roomRosterOptions(trpc, { chatId }));
  const isGame = isRpgEngaged(chatQuery.data?.rpg ?? null);
  const gameQuery = useGatedQuery(isGame ? chatId : null, (id) => trpc.rpg.getGame.queryOptions({ chatId: id }));
  return { isGame, plotAvailable: isGame && gameQuery.data?.publicConfig.plotProgression === true };
}

/** Whether the viewer hosts the room, off the same warm room read: the injections surface's host gate, which
 *  keeping a Rewrite correction follows. */
function useViewerHostsRoom(chatId: ChatId): boolean {
  const trpc = useTRPC();
  return useQuery(roomRosterOptions(trpc, { chatId })).data?.viewerIsHost === true;
}
