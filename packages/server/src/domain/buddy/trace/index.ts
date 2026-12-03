// domain/buddy/trace — the build trace subsystem: the bounded ring an operator reads (its read and record half) and
// the one write that joins a rule fire back to the hatch that raised it. Two modules because the join queries the
// hatch tables while the ring holds only foundation rings; neither is a substrate (the ring is I/O) nor a query
// (the join decides what a fire means), so they share this named subsystem.

export { createRecordHatchFire } from "./hatch-fire.ts";
export { readBuddyTrace, readHatchTrace, recordBuddyTrace } from "./ring.ts";
