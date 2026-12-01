// verb: trace — one build's own record: its loop steps, the commands it ran in the workbench, and every refusal the
// host or the plugin guest made, joined with the provider request and reply each step's wire entry carries (4442/4443).
//
// SECURITY: OWNER-only, and the rings it reads are PROCESS-WIDE. A build's rows name the familiar's own actions, never a
// user's message text — but they name them for every owner on the box, and the wire arm carries a whole provider request
// body once `WIRE_CAPTURE` is on. The verdict is the debug surface's own (`isOwner` → the `owner` global action, D17),
// never a chat membership, and it is asked HERE as well as at the router: a caller that reaches the service directly
// must meet it too.
//
// The verb is NOT async: it reads in-memory rings and does no I/O, so it answers the read itself. A caller that wants a
// promise (the tRPC resolver) gets one from being async on its own side; a refusal thrown here reaches it as a rejection.

import type { BuddyTraceRead } from "@orb/contracts/buddy";
import { DomainForbiddenError } from "@orb/kit/errors";
import type { BuddyTraceParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";

export function createTraceVerb(ctx: BuddyContext): BuddyService["trace"] {
  return ({ principal, workloadId, limit }: BuddyTraceParams): BuddyTraceRead => {
    if (!ctx.allowsGlobal(principal, "owner")) {
      throw new DomainForbiddenError("requires owner privilege");
    }
    return ctx.readTrace({ workloadId, ...(limit === undefined ? {} : { limit }) });
  };
}
