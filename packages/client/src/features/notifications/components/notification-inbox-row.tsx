// One inbox row: the delivery copy + its action cluster, apart from notification-bell.tsx.
// The row is a fully self-contained
// leaf — it owns its own per-item mutations (accept/decline/dismiss) and in-flight state — so the split
// costs the bell nothing beyond passing it the four callbacks it already owned. The bell still composes
// the list (`Stack`/`Separator`/`EmptyState`) around it; only the per-row rendering + writes live here.

import type { NotificationEvent } from "@orb/contracts/notifications";
import type { BuddyBranchId, ChatId, PluginId } from "@orb/kit/ids";
import { Button } from "@orb/ui/button";
import { IndicatorDot } from "@orb/ui/indicator-dot";
import { Row, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import { useQueryClient } from "@tanstack/react-query";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement, Ref } from "react";
import { useRef, useState } from "react";
import type { Trpc } from "#data";
import { notifyNewRoomPersona, useInvalidation, useTRPC } from "#data";
import { DIALOG_VERBS, rethrowUnlessTrpcFailure, stampWhen, timeLib } from "#lib";
import type { DenSessionView } from "#state";
import { useDismissNotification } from "../hooks/use-inbox.ts";
import { useAcceptInvite, useDeclineInvite } from "../hooks/use-invite-actions.ts";
import { useNamedPayload } from "../hooks/use-named-payload.ts";
import { noticeRoomOf } from "../lib/notice-room.ts";
import { rowCopy } from "../lib/notification-row-copy.ts";
import {
  ACCEPT_HANDOFF_NAME,
  ANSWER_BUDDY_QUESTION_LABEL,
  ANSWER_BUDDY_QUESTION_NAME,
  acceptInvitationName,
  declineInvitationName,
  dismissRowName,
  OPEN_BUDDY_BUILD_LABEL,
  OPEN_BUDDY_BUILD_NAME,
  openChatName,
  openPluginsName,
  REVIEW_BUDDY_PROPOSAL_NAME,
  REVIEW_PLUGIN_CONSENT_NAME,
} from "../lib/notifications-copy.ts";

type InboxItem = inferOutput<Trpc["notifications"]["list"]>["items"][number];

/** A dismissed row: what it said and when it arrived and left. Read-only, because a dismissal is set once and
 *  the decision it carried is settled. Focusable only by script, as the landing point of a page or reveal. */
export function DismissedInboxRow({ item, ref }: { readonly item: InboxItem; readonly ref?: Ref<HTMLDivElement> | undefined }): ReactElement {
  const copy = rowCopy(useNamedPayload(item.payload));
  return (
    <Stack aria-label={copy} gap="tight" data-slot="inbox-dismissed-row" ref={ref} role="group" tabIndex={-1}>
      <Text as="span" voice="gloss" prose={true} wrap="anywhere">
        {copy}
      </Text>
      <Text as="span" voice="gloss" ink="muted">
        {`${stampWhen(timeLib, item.createdAt)} · dismissed ${stampWhen(timeLib, item.dismissedAt ?? item.createdAt)}`}
      </Text>
    </Stack>
  );
}

/** The door to the room a notice is about; nothing when the notice has no room to open. */
function OpenChatButton({
  room,
  copy,
  disabled,
  onOpen,
}: {
  readonly room: ChatId | null;
  readonly copy: string;
  readonly disabled: boolean;
  readonly onOpen: (chatId: ChatId) => void;
}): ReactElement | null {
  if (room === null) {
    return null;
  }
  return (
    <Button aria-label={openChatName(copy)} type="button" disabled={disabled} variant="outline" size="sm" onClick={(): void => onOpen(room)}>
      Open chat
    </Button>
  );
}

/** The door to the Plugins pane for a plugin that was turned off; nothing on any other notice. */
function OpenPluginsButton({
  payload,
  disabled,
  onOpen,
}: {
  readonly payload: NotificationEvent;
  readonly disabled: boolean;
  readonly onOpen: (pluginId: PluginId) => void;
}): ReactElement | null {
  if (payload.type !== "plugin-disabled") {
    return null;
  }
  return (
    <Button
      aria-label={openPluginsName(payload.pluginName)}
      type="button"
      disabled={disabled}
      variant="outline"
      size="sm"
      onClick={(): void => onOpen(payload.pluginId)}
    >
      Open Plugins
    </Button>
  );
}

// The buddy notices that end in the Den rather than on the approval screen: each names the session it is about. A build
// opens the Workshop, where its log and result are; a question opens the console, where the user answers it.
function OpenBuddyBuildButton({
  payload,
  disabled,
  onOpen,
}: {
  readonly payload: InboxItem["payload"];
  readonly disabled: boolean;
  readonly onOpen: (sessionId: BuddyBranchId, landing: DenSessionView) => void;
}): ReactElement | null {
  switch (payload.type) {
    case "buddy-build-landed":
    case "buddy-build-failed":
    case "buddy-step-limit":
    case "buddy-cap-reached":
    case "buddy-model-unreachable":
    case "buddy-build-truncated":
      return (
        <Button aria-label={OPEN_BUDDY_BUILD_NAME} type="button" disabled={disabled} size="sm" onClick={(): void => onOpen(payload.sessionId, "changes")}>
          {OPEN_BUDDY_BUILD_LABEL}
        </Button>
      );
    case "buddy-needs-input":
      return (
        <Button aria-label={ANSWER_BUDDY_QUESTION_NAME} type="button" disabled={disabled} size="sm" onClick={(): void => onOpen(payload.sessionId, "console")}>
          {ANSWER_BUDDY_QUESTION_LABEL}
        </Button>
      );
    case "automation-notice":
    case "buddy-proposal-waiting":
    case "deferred-turn-dropped":
    case "handoff-accepted":
    case "handoff-nominated":
    case "invite":
    case "kicked":
    case "plugin-disabled":
    case "plugins-awaiting-consent":
      return null;
  }
}

export interface InboxRowProps {
  readonly item: InboxItem;
  /** Takes the landing focus when this row is the first of a newly loaded page. */
  readonly ref?: Ref<HTMLDivElement> | undefined;
  readonly onAccepted: (chatId: ChatId) => void;
  /** Open the DISCLOSURE confirm for this nomination (#1762) — the row no longer accepts anything itself. */
  readonly onRequestHandoff: (item: InboxItem) => void;
  /** This nomination has already been accepted through that confirm, so its Accept must not come back
   *  (#1501, held across the hoist: the row is re-rendered from a list the failed dismiss did not change). */
  readonly acceptedHandoff: boolean;
  readonly onOpenPlugins: () => void;
  readonly onOpenPlugin: (pluginId: PluginId) => void;
  /** Open the buddy's approval screen, where a waiting proposal is answered. */
  readonly onOpenBuddyProposals: () => void;
  /** Open the Den's Workshop on the session a finished, failed or capped build ran in. */
  readonly onOpenBuddyBuild: (sessionId: BuddyBranchId, landing: DenSessionView) => void;
}

/** One inbox row: the delivery copy + its actions (invite → Accept/Decline; handoff-nominated →
 *  Accept/Dismiss; the rest → Dismiss). The handoff's Accept OPENS the disclosure confirm rather than
 *  firing the verb — what a nomination copies into your library is the bell's one two-step decision. */
export function InboxRow({
  item,
  ref,
  onAccepted,
  onRequestHandoff,
  acceptedHandoff,
  onOpenPlugins,
  onOpenPlugin,
  onOpenBuddyProposals,
  onOpenBuddyBuild,
}: InboxRowProps): ReactElement {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const invalidation = useInvalidation();
  const dismiss = useDismissNotification({ trpc, invalidation });
  const accept = useAcceptInvite({ trpc, invalidation });
  const decline = useDeclineInvite({ trpc, invalidation });
  const actionOwned = useRef(false);
  // THE VERB LANDED — the invite/handoff is accepted or declined, whatever happened to the follow-up dismiss
  // (#1501). It exists because the two writes are NOT one transaction: a row whose accept succeeded and whose
  // dismiss failed must never offer Accept again (re-accepting an already-joined invite just fails), but it
  // must still offer the Dismiss that failed. So the affordances follow what has actually happened rather
  // than what the row was born as.
  const [acted, setActed] = useState(false);
  const isInvite = item.type === "invite";
  const isHandoff = item.type === "handoff-nominated";
  const isConsent = item.type === "plugins-awaiting-consent";
  const isProposal = item.type === "buddy-proposal-waiting";
  const named = useNamedPayload(item.payload);
  const isPending = accept.isPending || decline.isPending || dismiss.isPending;
  // The handoff's own in-flight copy moved to the confirm with the verb (#1762): the only write this row
  // still owns for a nomination is the dismiss.
  const pendingCopy = isInvite ? `Updating invitation from ${item.payload.invitedByHandle}…` : "Dismissing notification…";

  const ownAction = (work: () => Promise<void>): void => {
    if (actionOwned.current) {
      return;
    }
    actionOwned.current = true;
    // every `work` is an accept, decline or dismiss mutateAsync; useAcceptInvite and
    // useDeclineInvite (hooks/use-invite-actions.ts) and useDismissNotification (hooks/use-inbox.ts) each carry an errorToast.
    // Ends if one drops its errorToast or a new `work` caller lacks one.
    void work()
      .catch(rethrowUnlessTrpcFailure)
      .finally(() => {
        actionOwned.current = false;
      });
  };

  const acceptInvite = (): void => {
    const payload = item.payload;
    if (payload.type !== "invite") {
      return;
    }
    ownAction(async () => {
      const result = await accept.mutateAsync({ inviteId: payload.inviteId });
      // NAVIGATE ON THE JOIN, NOT ON THE CLEANUP (#1501). `onAccepted` sat AFTER the dismiss, so a failed
      // dismiss — swallowed by `ownAction`'s catch, which is correct: the dismiss carries its own errorToast —
      // stranded a reader who HAD joined the room in the inbox they opened, with an Accept button that could
      // only fail from then on.
      setActed(true);
      onAccepted(result.chat.id);
      notifyNewRoomPersona(queryClient, trpc, result.chat);
      await dismiss.mutateAsync({ notificationId: item.id });
    });
  };

  const declineInvite = (): void => {
    const payload = item.payload;
    if (payload.type !== "invite") {
      return;
    }
    ownAction(async () => {
      await decline.mutateAsync({ inviteId: payload.inviteId });
      setActed(true);
      await dismiss.mutateAsync({ notificationId: item.id });
    });
  };

  // THE PATH TO THE ANSWER, not a second copy of the ask (owner ruling on #924, defaults 1-2). The consent
  // surface is the EXISTING Plugins group, which already sorts rows needing attention to the top
  // (`plugins-installed-section.tsx`), so landing on the group IS landing on the pending rows — and the
  // group's own anchor ids stay in the plugin feature where they are minted (a client feature must not
  // import another feature's internals, `client-features-no-cross`), which is why this is the group-level
  // door rather than a second spelling of the Extensions pane's deep link.
  //
  // It deliberately does NOT dismiss the row: the ask stands until it is ANSWERED, and the producer
  // retracts it the moment the last plugin is settled (`domain/plugin/consent/consent-prompt.ts`). A
  // reader who wants it gone anyway has the Dismiss beside it — that is the "deny is recoverable" arm:
  // the plugins stay installed and ungranted, and this screen is still one click away.
  const reviewConsent = (): void => {
    onOpenPlugins();
  };

  const dismissRow = (): void => {
    ownAction(async () => {
      await dismiss.mutateAsync({ notificationId: item.id });
    });
  };
  return (
    // THE ROW IS A BLOCK, AND EVERY ROW IS THE SAME BLOCK (#1799 restyle): the statement on its own line,
    // the controls on their own line under it, ended flush right. Side-by-side was the previous shape and it
    // could not hold both — a decision row's sentence truncated to make room for two buttons, so the one row
    // that needed reading was the one that could not be read.
    //
    // `data-pending` IS THE MACHINE-READABLE HALF of the pending/informational distinction — an attribute,
    // not just paint, so a probe (and the CT) can tell the two apart without decoding pixels, and so the
    // fact travels wherever the row does. Present-with-empty-value, the house `data-*` idiom.
    // `gap="tight"` INSIDE against the list's `gap="block"` OUTSIDE, and the ratio is the whole point:
    // MEASURED on the CT-browser shot at the first attempt (`field` inside, `block` outside), a row's own
    // copy sat ~30px from its buttons while the NEXT row's copy sat ~35px from those same buttons — near
    // enough that the cluster read as belonging to whichever row you looked at first. 4px against 12px is
    // unambiguous without a rule between rows.
    <Stack
      aria-label={rowCopy(named)}
      gap="tight"
      data-slot="inbox-row"
      ref={ref}
      role="group"
      tabIndex={-1}
      {...(item.actionable ? { "data-pending": "" } : {})}
    >
      <Row gap="field" align="start">
        {/* THE SAME MARK THE BELL WEARS. A row that is still waiting on you gets the dot the trigger got
            (the `IndicatorDot`), so "there is a dot" means one thing in this feature rather than two —
            you open the bell because of a dot and find the dot that put it there. `aria-hidden`: the row's
            own actions are what say it is decidable; the mark is the sighted shorthand. */}
        {item.actionable ? (
          <Row paddingBlockStart="field">
            <IndicatorDot tone="primary" variant="solid" aria-hidden={true} />
          </Row>
        ) : null}
        <Stack gap="tight" minWidth="shrinks">
          <Text as="span" voice={item.readAt === null || item.actionable ? "label" : "gloss"} prose={true} wrap="anywhere">
            {rowCopy(named)}
          </Text>
          <Text as="span" voice="gloss" ink="muted">
            {stampWhen(timeLib, item.createdAt)}
          </Text>
        </Stack>
      </Row>
      <Row gap="field" align="center" wrap={true} justify="end">
        {isInvite && !acted ? (
          <>
            <Button aria-label={acceptInvitationName(item.payload.invitedByHandle)} type="button" disabled={isPending} size="sm" onClick={acceptInvite}>
              {DIALOG_VERBS.accept}
            </Button>
            <Button
              aria-label={declineInvitationName(item.payload.invitedByHandle)}
              type="button"
              disabled={isPending}
              variant="outline"
              size="sm"
              onClick={declineInvite}
            >
              Decline
            </Button>
          </>
        ) : null}
        {isHandoff && !acted && !acceptedHandoff ? (
          <Button aria-label={ACCEPT_HANDOFF_NAME} type="button" disabled={isPending} size="sm" onClick={(): void => onRequestHandoff(item)}>
            {DIALOG_VERBS.accept}
          </Button>
        ) : null}
        {isConsent ? (
          <Button aria-label={REVIEW_PLUGIN_CONSENT_NAME} type="button" disabled={isPending} size="sm" onClick={reviewConsent}>
            Review
          </Button>
        ) : null}
        {/* The proposal's door is the approval screen itself; the row is not dismissed, the approval answers it. */}
        {isProposal ? (
          <Button aria-label={REVIEW_BUDDY_PROPOSAL_NAME} type="button" disabled={isPending} size="sm" onClick={onOpenBuddyProposals}>
            Review
          </Button>
        ) : null}
        <OpenBuddyBuildButton disabled={isPending} onOpen={onOpenBuddyBuild} payload={item.payload} />
        <OpenChatButton copy={rowCopy(named)} disabled={isPending} onOpen={onAccepted} room={noticeRoomOf(item.payload)} />
        <OpenPluginsButton disabled={isPending} onOpen={onOpenPlugin} payload={named} />
        {/* DISMISS STAYS GHOST, and that is a deviation from the brief's "Decline/Dismiss = secondary" with
            a reason: Dismiss is on EVERY row, including the nine-strong run of notices and consent asks a
            fresh boot lands, and at `secondary` that run is a wall of bordered boxes with no focal point
            left for the one row that actually asks something. Decline DID move up — it is Accept's peer, a
            real second answer — but Dismiss is the escape hatch, never the row's point. */}
        {isInvite && !acted ? null : (
          <Button aria-label={dismissRowName(rowCopy(named))} type="button" disabled={isPending} variant="ghost" size="sm" onClick={dismissRow}>
            Dismiss
          </Button>
        )}
        {isPending ? (
          <Text role="status" voice="gloss">
            {pendingCopy}
          </Text>
        ) : null}
      </Row>
    </Stack>
  );
}
