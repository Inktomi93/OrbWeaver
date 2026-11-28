// How a saved roster says when it was made and last saved: the one line the library row, the Home tile and the open roster share.
// A roster saved from a room is written once, so it says only when it was saved; one the host has since edited also says when it began.

import type { RosterPresetSummary } from "@orb/contracts/roster-preset";
import type { StampClock } from "#lib";
import { createdStamp, savedStamp, wasEditedAfterCreate } from "#lib";

export function rosterStampLine(roster: Pick<RosterPresetSummary, "createdAt" | "updatedAt">, time: StampClock): string {
  const saved = savedStamp(time, roster.updatedAt);
  return wasEditedAfterCreate(roster.createdAt, roster.updatedAt) ? `${createdStamp(time, roster.createdAt)} · ${saved}` : saved;
}
