// The Den's session pointer: which of the buddy's sessions the Den and the Workshop show, and which of the two views is
// open. Central so a buddy notification row can deep-link into a session without importing the buddy feature (D364:
// the landed, failed and cap rows open the result where it shows up). Not persisted: a reload lands on the newest session.

import type { BuddyBranchId } from "@orb/kit/ids";
import { createDrillSelectionStore } from "./create-drill-selection-store.ts";
import { setActiveSection } from "./shell-store.ts";

/** The Den's views: the console and the build with its approval, over one session, the chat area, which belongs to no
 *  session, and the buddy's own settings. */
export const DEN_VIEWS = ["den", "workshop", "chat", "settings"] as const;
export type DenView = (typeof DEN_VIEWS)[number];

const buddySessionSelection = createDrillSelectionStore<BuddyBranchId, DenView>("buddy-session-selection");

/** Reactive: the session the Den shows (`null` = none picked yet, so the Den shows the newest). */
export const useBuddySessionId = buddySessionSelection.usePrimaryId;
/** Reactive: the open view (`null` = the Den's default, the console). */
export const useDenView = buddySessionSelection.useSecondaryId;

/** Show a session in place, keeping the Den on its current view. */
export function selectBuddySession(sessionId: BuddyBranchId, view: DenView): void {
  buddySessionSelection.select(sessionId, { swap: false });
  buddySessionSelection.selectSecondary(view);
}

/** Switch between the Den's views for the session on show. */
export const showDenView = buddySessionSelection.selectSecondary;

/** Open the Den on a session and a view: a buddy notification's deep link, and a command chip's jump. */
export function openBuddySession(sessionId: BuddyBranchId, view: DenView): void {
  selectBuddySession(sessionId, view);
  setActiveSection("den");
}
