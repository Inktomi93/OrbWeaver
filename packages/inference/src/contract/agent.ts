// The agent-sdk session seam: the saved spend totals, the session-entry writer and the tool server the chat turn
// mounts.

import type { McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import type { ChatId, UserConnectionId } from "@orb/kit/ids";
import type { AgentSdkSessionId } from "./identity.ts";

/** The spend totals a resumed agent-sdk session's transcript saved, which the runtime carries into the next
 *  turn's result. Subtracting them leaves that turn's own spend. */
export interface AgentSdkSessionTotals {
  readonly costUsd: number;
  readonly webSearchRequests: number;
  /** Each model's saved counters, keyed as the result's `modelUsage` is: a model this turn billed is one whose
   *  counters grew past these. */
  readonly models: Readonly<Record<string, AgentSdkSavedModelUsage>>;
}

/** One model's counters as the transcript saved them. A token count the saved entry does not carry is `undefined`. */
interface AgentSdkSavedModelUsage {
  readonly costUsd: number;
  readonly inputTokens: number | undefined;
  readonly outputTokens: number | undefined;
}

/** The D8 write-path injection seam: `session_entries` persistence (`packages/db/src/schema/sdk-session.ts`)
 *  as two ops, kept SDK-free/db-free here (the sealed-executor invariant — infra never imports `@orb/db`
 *  directly; the compose root builds these over `db.insert`/`db.update` and injects them). `insert` covers a
 *  BRAND NEW sdk-session lineage entry (dispositions `seeded`/`forked` — a new `sdkSessionId` was minted);
 *  `update` covers a switch back onto an EXISTING entry (`reseeded`, `rewound`, `readopted` — the SAME
 *  `sdkSessionId`). Both name the lineage the connection now runs on, and the writer moves that
 *  `(chat, connection)`'s primary seat to it; `resumed` writes nothing because the seat is already there.
 *  Absent ⇒ no persistence (the in-memory cache alone still works — a durable row is an optimization per
 *  `Tier-3b-Providers.md` Esoteric §3, not a correctness need). */
export interface SessionEntryWriter {
  /** Resolves to the lineages the insert reaped: the `(chat, connection)`'s demoted rows past the kept bound, whose
   *  stored frames the caller drops so a lineage never outlives its row. */
  readonly insert: (entry: {
    readonly chatId: ChatId;
    readonly connectionId: UserConnectionId;
    readonly sdkSessionId: AgentSdkSessionId;
  }) => Promise<readonly string[]>;
  readonly update: (entry: { readonly connectionId: UserConnectionId; readonly sdkSessionId: AgentSdkSessionId }) => Promise<void>;
}

/** The in-process MCP server `createAgentToolServer` builds. A domain names this type and never imports the SDK. */
export type AgentToolServer = McpSdkServerConfigWithInstance;
