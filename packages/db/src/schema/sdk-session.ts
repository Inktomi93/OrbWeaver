// SDK prompt-cache rows persist through connection; inference alone owns the resume cache lifecycle (D8/D25).
// The injected writer scopes each primary seat to (chat, connection); chat canon stores no backend session state.
// The satellite schema avoids the connection/chat FK cycle; BFF browser sessions remain separate identity data.

import type { ChatId, SessionEntryId, UserConnectionId } from "@orb/kit/ids";
import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, uniqueIndex } from "drizzle-orm/sqlite-core";
import { nulFreeText } from "../custom-types/index.ts";
import { chats } from "./chat.ts";
import { userConnections } from "./connection.ts";

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════
// session_entries — one persisted agent-sdk session in a chat's prompt-cache lineage (D8). Keyed by
// `chatId` (CASCADE — a deleted chat drops its whole SDK cache). A reseed appends a new entry (the
// deterministic-frame replay means a fresh seed is byte-identical); the lineage is ordered by `seq`, and
// exactly one entry per `(chat, connection)` is the live primary at a time. Staleness is DETECTED VS CANON,
// NOT A FLAG (D25) — the shipped gate is the inference session store's live-frame comparison
// (`sessionMatchesSeed`: the SDK's stored frames vs the re-derived seed, beside content-addressed lineage
// ids); the table stores no staleness column and no dirty flag.
// ═══════════════════════════════════════════════════════════════════════════════════════════════════════

export const sessionEntries = sqliteTable(
  "session_entries",
  {
    // TypeID PK (`session_entry_…`); brand is type-only, SQL is plain TEXT. App-minted; no DB default.
    id: nulFreeText("id").$type<SessionEntryId>().primaryKey(),
    // The chat this SDK session caches (D8/D25 — the lineage hangs off the chat, not a `chats.sessionId`
    // back-pointer). CASCADE: a deleted chat drops its session cache.
    chatId: nulFreeText("chat_id")
      .$type<ChatId>()
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    // The agent-sdk's OWN resume handle — the prompt-cache lineage id the SDK returns and we pass back to
    // resume the cached session next turn. The resume lookup key, so it is UNIQUE. This is NEVER the BFF
    // cookie token (that is `sessions.token_hash`, a different table) — only the SDK's session identifier.
    sdkSessionId: nulFreeText("sdk_session_id").notNull(),
    // Per-chat monotonic lineage ordinal — the ordering axis. A reseed APPENDS the next ordinal (a new
    // deterministic seed); the highest `seq` is the newest lineage, and `is_primary` marks the live one. UNIQUE per chat.
    seq: integer("seq").notNull(),
    // The lineage the connection runs on now: the writer moves this seat onto every row it inserts or
    // re-adopts. The other rows of that `(chat, connection)` are demoted lineages, and the insert reaps those past
    // its kept bound (`packages/server/src/domain/connection/persistence/session-entries.ts`). NOT a staleness flag.
    isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(false),
    // The CONNECTION the session was spawned under (inference program §5.3b): per-user runtime dirs mean a
    // session file is reachable only from the dir it was written in, so every row names its connection, a
    // funder change reseeds, and the primary is per `(chat, connection)`. CASCADE with the connection (its
    // runtime dir goes with the row). Historical rows that predated this identity were deleted by the
    // forward migration rather than assigned an owner the stored data could not prove.
    connectionId: nulFreeText("connection_id")
      .$type<UserConnectionId>()
      .notNull()
      .references(() => userConnections.id, { onDelete: "cascade" }),
  },
  (t) => [
    // The lineage order + the per-chat ordinal; `seq` is unique within a chat (the chat-cluster pattern).
    uniqueIndex("session_entries_chat_seq_unique").on(t.chatId, t.seq),
    // The reseed/resume lookup key — one entry per agent-sdk session handle.
    uniqueIndex("session_entries_sdk_session_unique").on(t.sdkSessionId),
    // ONE primary per (chat, connection) — the promotion is demote → promote in one batch (the
    // `chat.ts` host-handoff idiom), so the reseed-on-the-same-connection case never trips it.
    uniqueIndex("session_entries_primary_unique").on(t.chatId, t.connectionId).where(sql`${t.isPrimary} = 1`),
    // The CASCADE parent scan on a connection delete (FK-index test).
    index("session_entries_connection_idx").on(t.connectionId),
  ],
);
