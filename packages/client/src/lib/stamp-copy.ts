// How a surface says when an entity was made, edited or computed: ONE time rule for every lead-word stamp and every labeled row.
// A leaf over `@orb/kit/time` only, so a spec's node side reads the leads without loading the component graph. The caller passes the
// display seam (`timeLib`), so the probe-mode freeze of `formatRelative` still applies.
// The rule: under a minute reads "just now" (the bare `now` the Intl form gives reads as broken English after a lead word); past
// that, `formatRelative`, which falls to an absolute date after its week horizon. One form per kind of time: a past instant of an
// entity (made, edited, saved, computed, seen, requested) is `stampWhen`; an instant a person plans around (a schedule's next and last
// run, a certificate's renewal, a limit's reset) keeps absolute `formatDateTime`; an entry row's mono meta column keeps
// `formatRelativeCompact` with no lead word.

import type { TimeLib } from "@orb/kit/time";
import { MS_PER_MINUTE } from "@orb/kit/time";

/** The lead of an edit stamp, over how long ago the entity was last edited. */
export const EDITED_STAMP_LEAD = "edited";

/** The lead of a creation stamp, over how long ago the entity was made. */
export const CREATED_STAMP_LEAD = "created";

/** The lead of a save stamp, over how long ago the entity was last saved. */
export const SAVED_STAMP_LEAD = "saved";

/** The leads of the admin and activity stamps: when an account row was last changed, an approval asked, a person was on, a session ended. */
export const UPDATED_STAMP_LEAD = "updated";
export const REQUESTED_STAMP_LEAD = "requested";
export const LAST_ACTIVE_STAMP_LEAD = "last active";
export const LAST_SEEN_STAMP_LEAD = "last seen";
export const REVOKED_STAMP_LEAD = "revoked";

/** Every lead a stamp opens with, all lower case: a stamp reads as a clause after its row's name or after a separator, so one
 *  case holds on every surface. */
export const STAMP_LEADS = [
  CREATED_STAMP_LEAD,
  EDITED_STAMP_LEAD,
  SAVED_STAMP_LEAD,
  UPDATED_STAMP_LEAD,
  REQUESTED_STAMP_LEAD,
  LAST_ACTIVE_STAMP_LEAD,
  LAST_SEEN_STAMP_LEAD,
  REVOKED_STAMP_LEAD,
] as const;
export type StampLead = (typeof STAMP_LEADS)[number];

/** What a stamp reads when its instant is under a minute old, or ahead of the clock. */
export const FRESH_STAMP_WORD = "just now";

/** What a stamp reads the time through: the display seam's clock and relative formatter. */
export type StampClock = Pick<TimeLib, "now" | "formatRelative">;

/** The one time form every stamp shares. */
export function stampWhen(time: StampClock, epochMs: number): string {
  return time.now() - epochMs < MS_PER_MINUTE ? FRESH_STAMP_WORD : time.formatRelative(epochMs);
}

/** A past instant of an entity, led by what happened at it. */
export function leadStamp(lead: StampLead, time: StampClock, epochMs: number): string {
  return `${lead} ${stampWhen(time, epochMs)}`;
}

export function editedStamp(time: StampClock, epochMs: number): string {
  return leadStamp(EDITED_STAMP_LEAD, time, epochMs);
}

export function savedStamp(time: StampClock, epochMs: number): string {
  return leadStamp(SAVED_STAMP_LEAD, time, epochMs);
}

/** How far past creation an `updatedAt` must be to count as an edit: an import or create writes its row in one batch, so its two stamps differ by less. */
const EDIT_AFTER_CREATE_MS = MS_PER_MINUTE;

/** Whether an entity was edited after it was made, so a surface shows "edited" only when it says something "created" does not. */
export function wasEditedAfterCreate(createdAt: number, updatedAt: number): boolean {
  return updatedAt - createdAt > EDIT_AFTER_CREATE_MS;
}

export function createdStamp(time: StampClock, epochMs: number): string {
  return leadStamp(CREATED_STAMP_LEAD, time, epochMs);
}

/** A saved entity's whole history in one line: when it was last saved, with when it began in front once it was edited since. */
export function savedLifeStamp(time: StampClock, createdAt: number, updatedAt: number): string {
  const saved = savedStamp(time, updatedAt);
  return wasEditedAfterCreate(createdAt, updatedAt) ? `${createdStamp(time, createdAt)} · ${saved}` : saved;
}
