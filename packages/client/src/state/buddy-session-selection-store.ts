// The Den's LIST selection: which subject the Den's content shows, one of the familiar's sessions, the chat with it,
// or the hatch, and the one landing a jump asks of the context panel. Central so a buddy notification row and the
// Settings proposals list can deep-link into a session without importing the buddy feature (D364). Not persisted: a
// reload lands on the newest session, and on a phone on the Den's list.

import type { BuddyBranchId } from "@orb/kit/ids";
import { createDrillSelectionStore } from "./create-drill-selection-store.ts";
import { revealContextPanel, setActiveSection, setOpenOverlayPanel, setPanelMode } from "./shell-store.ts";

/** What the Den's content shows: a session's console, the chat with the familiar (no session), or the hatch. */
export type DenSubject = { readonly kind: "session"; readonly sessionId: BuddyBranchId } | { readonly kind: "chat" } | { readonly kind: "hatch" };

/** Where a jump into a session lands: its console, or the Workshop with its approval in view and focused. */
const DEN_LANDINGS = ["console", "workshop"] as const;
export type DenLanding = (typeof DEN_LANDINGS)[number];

/** The Den's Workshop context tab, which a Review or a build notice opens. */
export const DEN_WORKSHOP_TAB_ID = "den.workshop";

// The secondary holds a Workshop landing that has not been shown yet: the Workshop consumes it once.
const store = createDrillSelectionStore<DenSubject, "workshop">("buddy-session-selection");

/** Reactive: the Den's subject (`null` = none picked, so the content shows the newest session). */
export const useDenSubject = store.usePrimaryId;
/** Reactive: a Workshop landing waiting to be shown. */
export const useDenWorkshopLanding = store.useSecondaryId;
/** The Workshop has brought its approval into view and focused it. */
export const consumeDenWorkshopLanding = store.clearSecondary;
/** The section-registry seam: on a phone the Den's list is the screen until a subject is picked. */
export const denSectionSelection = store.selection;

/** Show a subject picked from the Den's list. */
export const selectDenSubjectFromList = store.selectFromList;

function landOn(sessionId: BuddyBranchId, landing: DenLanding, fromList: boolean): void {
  const subject: DenSubject = { kind: "session", sessionId };
  if (fromList) {
    store.selectFromList(subject);
  } else {
    store.select(subject);
  }
  if (landing === "workshop") {
    store.selectSecondary("workshop");
    revealContextPanel(DEN_WORKSHOP_TAB_ID);
  }
}

/** Show a session in place: a new or forked session the Den opens the moment it exists. */
export function selectBuddySession(sessionId: BuddyBranchId): void {
  landOn(sessionId, "console", false);
}

/** Review a session's waiting change from the Den: its Workshop opens on the approval. */
export function reviewBuddySession(sessionId: BuddyBranchId): void {
  landOn(sessionId, "workshop", false);
}

/** Open the Den on a session and a landing: a buddy notification's deep link, and the Settings proposals pointer. */
export function openBuddySession(sessionId: BuddyBranchId, landing: DenLanding): void {
  setActiveSection("den");
  landOn(sessionId, landing, false);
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

/** Bring the Den's list into view, where what waits for the user sits on top: the console's /inbox. */
export function revealDenList(): void {
  setOpenOverlayPanel("list");
  setPanelMode("list", "docked");
}
