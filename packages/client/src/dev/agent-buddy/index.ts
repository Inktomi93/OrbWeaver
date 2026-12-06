// Dev-only build-trace reader: one build's loop steps, the workbench commands it ran and every refusal it met, joined
// with the provider request and reply each step's wire entry carries — through the OWNER-only production `buddy.trace`
// read. Deliberately read-only. The build id is input from an agent, so it is PARSED at this boundary: a wrong-branded
// or malformed id refuses here with a sentence, instead of reaching the transport as a cast the types never checked.

import type { BuddyTraceRead } from "@orb/contracts/buddy";
import type { WorkloadId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { trpcErrorMessage } from "#lib";
import type { OrbBuddyTraceReader, OrbBuddyTraceResult } from "#src/lib/agent-bridge-handles.ts";

/** The one read this bridge consumes. Keeping the port narrow lets a focused test prove the bridge without
 *  fabricating the rest of AppRouter. */
export interface AgentBuddyClient {
  readonly buddy: {
    readonly trace: {
      readonly query: (params: { readonly workloadId: WorkloadId; readonly limit?: number }) => Promise<BuddyTraceRead>;
    };
  };
}

const buildIdSchema = typeIdSchema(ID_PREFIX.workload);

export function buildAgentBuddy(client: AgentBuddyClient): OrbBuddyTraceReader {
  return async (workloadId: unknown, limit?: number): Promise<OrbBuddyTraceResult> => {
    const parsed = buildIdSchema.safeParse(workloadId);
    if (!parsed.success) {
      const shown = typeof workloadId === "string" ? `"${workloadId}"` : `a ${typeof workloadId} value`;
      return { ok: false, reason: `${shown} is not a build id; pass the workload id the build's run row names` };
    }
    try {
      const trace = await client.buddy.trace.query({ workloadId: parsed.data, ...(limit === undefined ? {} : { limit }) });
      return { ok: true, trace };
    } catch (error) {
      // A non-owner session and an unknown build both refuse here. The server's sentence is written for a reader, so it
      // is the reason; the fallback only covers a transport failure that carried none.
      return { ok: false, reason: trpcErrorMessage(error) ?? "the build trace read failed with no sentence" };
    }
  };
}
