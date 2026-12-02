// verb: trace — one build's own record: its loop steps, the commands it ran in the workbench, and every refusal the
// host or the plugin guest made, joined with the provider request and reply each step's wire entry carries (4442/4443).
//
// verb: hatchTrace — the fires the caller's own hatches raised (4505). The hatch is the one automation a familiar's own
// action can cause, and this is its read: the hatch-written asset, the rule, and the terminal, for the hatch's owner.
//
// SECURITY (trace): OWNER-only, and the rings it reads are PROCESS-WIDE. A build's rows name the familiar's own actions,
// never a user's message text — but they name them for every owner on the box, and the wire arm carries a whole provider
// request body once `WIRE_CAPTURE` is on. The verdict is the debug surface's own (`isOwner` → the `owner` global action,
// D17), never a chat membership, and it is asked HERE as well as at the router: a caller that reaches the service directly
// must meet it too.
//
// SECURITY (hatchTrace): the ring is process-wide too, so the owner id the read filters on must be the CALLER's and never
// an argument. The hatch's own owner is the only one who learns which of their rules their hatch raised.
//
// Both verbs are NOT async: they read in-memory rings and do no I/O, so they answer the read themselves. A caller that
// wants a promise (the tRPC resolver) gets one from being async on its own side; a refusal thrown here reaches it as a
// rejection.

import type { BuddyHatchTraceRead, BuddyTraceRead } from "@orb/contracts/buddy";
import { DomainForbiddenError } from "@orb/kit/errors";
import type { BuddyHatchTraceParams, BuddyTraceParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";

export function createTraceVerb(ctx: BuddyContext): BuddyService["trace"] {
  return ({ principal, workloadId, limit }: BuddyTraceParams): BuddyTraceRead => {
    if (!ctx.allowsGlobal(principal, "owner")) {
      throw new DomainForbiddenError("requires owner privilege");
    }
    return ctx.readTrace({ workloadId, ...(limit === undefined ? {} : { limit }) });
  };
}

/** The caller's own hatch trace (4505). No role gate: the ring filter IS the gate — the read answers only records
 *  whose `ownerUserId` is the caller's, so one user's hatch never shows in another's. */
export function createHatchTraceVerb(ctx: BuddyContext): BuddyService["hatchTrace"] {
  return ({ principal, limit }: BuddyHatchTraceParams): BuddyHatchTraceRead =>
    ctx.readHatchTrace({ ownerUserId: principal.userId, ...(limit === undefined ? {} : { limit }) });
}
