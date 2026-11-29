// A request to open the notifications inbox from a control that cannot reach the bell: the topbar's overflow menu, once
// the row moved the bell out of reach, and a toast's action. The mounted bell listens and opens the same popover its
// button does.
//
// On a phone the inbox is the You sheet's inline block, and the sheet may be closed, so nothing is mounted to hear a
// request. `openInbox` opens the sheet and leaves a standing request that the block takes when it mounts; a block that is
// already mounted takes it from the channel at once.

import { createOpenRequestChannel } from "#lib";
import { mobileViewportNow, openModal } from "#state";

export const inboxRequests = createOpenRequestChannel();

const pendingReveal = { value: false };

/** Bring the inbox block into view and focus it, once per `openInbox`. The block is a named group, so a keyboard or
 *  screen-reader reader starts at the inbox rather than on `<body>`. */
export function revealPendingInbox(block: HTMLElement | null): void {
  if (block === null || !pendingReveal.value) {
    return;
  }
  pendingReveal.value = false;
  block.scrollIntoView({ block: "start" });
  block.focus({ preventScroll: true });
}

/** Bring the inbox to the reader: the bell's popover on a wide screen, the You sheet scrolled to its inbox on a phone. */
export function openInbox(): void {
  if (mobileViewportNow()) {
    pendingReveal.value = true;
    openModal("you");
  }
  inboxRequests.request();
}
