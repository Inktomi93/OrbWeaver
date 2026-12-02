// The Den's LIST selection: which subject the Den's content shows, one of the familiar's sessions, the chat with it,
// or the hatch, and which view of a session it is on: its console, or its Changes, where the approval lives. Central so a
// buddy notification row and the Settings proposals list can deep-link into a session without importing the buddy
// feature (D364). Not persisted: a reload lands on the newest session's console, and on a phone on the Den's list.

import type { BuddyBranchId } from "@orb/kit/ids";
import { createDrillSelectionStore } from "./create-drill-selection-store.ts";
import { setActiveSection, setOpenOverlayPanel, setPanelMode } from "./shell-store.ts";

/** What the Den's content shows: a session, the chat with the familiar (no session), or the hatch. */
type DenSubject = { readonly kind: "session"; readonly sessionId: BuddyBranchId } | { readonly kind: "chat" } | { readonly kind: "hatch" };

/** A session's two views: its terminal, and its Changes (files, spend, the build's end and the approval). */
const DEN_SESSION_VIEWS = ["console", "changes"] as const;
export type DenSessionView = (typeof DEN_SESSION_VIEWS)[number];

export function isDenSessionView(value: unknown): value is DenSessionView {
  return DEN_SESSION_VIEWS.some((view) => view === value);
}

// The secondary is the Changes view; `review` is Changes with its approval still to bring into view and focus, once.
const store = createDrillSelectionStore<DenSubject, "changes" | "review">("buddy-session-selection");

/** Reactive: the Den's subject (`null` = none picked, so the content shows the newest session). */
export const useDenSubject = store.usePrimaryId;
/** The section-registry seam: on a phone the Den's list is the screen until a subject is picked. */
export const denSectionSelection = store.selection;
/** Show a subject picked from the Den's list, on its console. */
export const selectDenSubjectFromList = store.selectFromList;

/** Reactive: the view of the session on show. */
export function useDenSessionView(): DenSessionView {
  return store.useSecondaryId() === null ? "console" : "changes";
}

/** Reactive: a Review asked the Changes view to bring its approval into view and focus it. */
export function useDenReviewPending(): boolean {
  return store.useSecondaryId() === "review";
}

/** Switch the session on show between its console and its Changes. */
export function showDenSessionView(view: DenSessionView): void {
  if (view === "console") {
    store.clearSecondary();
  } else {
    store.selectSecondary("changes");
  }
}

/** The Changes view has brought the approval into view and focused it. */
export function consumeDenReview(): void {
  store.selectSecondary("changes");
}

function landOn(sessionId: BuddyBranchId, view: DenSessionView): void {
  if (view === "changes") {
    store.selectWithSecondary({ kind: "session", sessionId }, "review");
  } else {
    store.select({ kind: "session", sessionId });
  }
}

/** Show a session's console in place: a new or forked session the Den opens the moment it exists. */
export function selectBuddySession(sessionId: BuddyBranchId): void {
  landOn(sessionId, "console");
}

/** Review a session's waiting change: its Changes open with the approval in view and focused. */
export function reviewBuddySession(sessionId: BuddyBranchId): void {
  landOn(sessionId, "changes");
}

/** Open the Den on a session and a view: a buddy notification's deep link, and the Settings proposals pointer. */
export function openBuddySession(sessionId: BuddyBranchId, view: DenSessionView): void {
  setActiveSection("den");
  landOn(sessionId, view);
}

/** Open the Den on its hatch: the hatch prompt's answer, which on a phone skips the list for the hatch form. */
export function openDenHatch(): void {
  setActiveSection("den");
  store.select({ kind: "hatch" });
}

/** Show the chat with the familiar: its console's /talk. */
export function openDenChat(): void {
  store.select({ kind: "chat" });
}

/** Open the Den on its list, where what waits for the user sits on top: the command palette's "Open inbox" row.
 *  The section first (it clears the overlay request), then both regime channels: the request opens the list where
 *  a dock cannot resolve, and the mode override docks it where one can. */
export function openDenInbox(): void {
  setActiveSection("den");
  setOpenOverlayPanel("list");
  setPanelMode("list", "docked");
}
