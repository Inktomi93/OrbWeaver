// The SDK SessionStore (canon-derived resume cache) + the per-chat SessionCache. Backend-internal only —
// the domain turn is stateless-first and never sees a session id. Keyed by sessionId, not projectKey: this
// backend seeds frames before any spawn, so replicating the SDK's cwd-derived projectKey would couple us to a wrapper internal.

import type { SessionKey, SessionStore, SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import type { ChatId, UserConnectionId } from "@orb/kit/ids";
import type { AgentSdkSessionId, AgentSdkSessionTotals, AgentSeedTurn, SessionEntryWriter } from "#contract";
import type { ReplaceableSessionStore } from "#src/contract/agent-sdk-native.ts";
import type { InferenceLog } from "#src/contract/runtime.ts";
import type { AnthropicCacheDirective } from "#src/contract/wire.ts";
import type { SeededSessionDecision } from "../contract.ts";
import type { RuntimeContextEntry, RuntimeContextKind } from "./frames.ts";
import {
  buildSeedFrames,
  isBranchDivergence,
  pinnedRunOf,
  runtimeContextOf,
  savedSessionTotals,
  seedSessionId,
  sessionContainsSeedPrefix,
  sessionMatchesSeed,
  toSeedTurns,
  withCachePin,
} from "./frames.ts";

/** Whose runtime context a seed may carry: one connection, which one owner holds, on one model. */
export interface ContextScope {
  readonly connectionId: UserConnectionId;
  readonly model: string;
}

// "" is internal-only for the main transcript's subpath — never handed back to the SDK, where "" is invalid.
const MAIN_TRANSCRIPT_SUBPATH = "";
// NUL separator: can't appear in a sessionId/subpath, so composite keys never collide.
const KEY_SEP = "\0";
// LRU cap on retained session lineages. Eviction is safe by construction: a cold entry re-derives its
// deterministic session id from canon and rebuilds byte-identical frames on the next turn — never a lost conversation.
const MAX_SESSION_LINEAGES = 256;
// Salt ceiling for ensureSeededSession's diverged-id walk; past this the turn runs fresh rather than looping.
export const MAX_SEED_SALT = 4;

function chatConnectionKey(chatId: ChatId, connectionId: UserConnectionId): string {
  return `${chatId}${KEY_SEP}${connectionId}`;
}

// sessionId + subpath — projectKey is deliberately ignored (see file header).
function composite(key: SessionKey): string {
  return `${key.sessionId}${KEY_SEP}${key.subpath ?? MAIN_TRANSCRIPT_SUBPATH}`;
}

/** The warn line a refused `session_entries` write leaves: the in-memory store answers the turn, so the row is best-effort. */
export const SESSION_PERSIST_FAILED_MESSAGE = "agent-sdk: session_entries persist failed (best-effort, cache unaffected)";

// Best-effort INSERT: a `session_entries` write failure never takes down a chat turn (the in-memory
// cache is the correctness path; the row is an observability/reap-substrate optimization). Resolves to the
// lineages the writer reaped, none on a failure.
async function persistInsert(
  writer: SessionEntryWriter | undefined,
  log: InferenceLog,
  entry: Parameters<SessionEntryWriter["insert"]>[0],
): Promise<readonly string[]> {
  if (writer === undefined) {
    return [];
  }
  try {
    return await writer.insert(entry);
  } catch (err) {
    log.warn({ err, op: "insert", sdkSessionId: entry.sdkSessionId }, SESSION_PERSIST_FAILED_MESSAGE);
    return [];
  }
}

// Best-effort UPDATE counterpart of `persistInsert` (`reseeded`/`rewound`/`readopted` — same
// `sdkSessionId`).
async function persistUpdate(writer: SessionEntryWriter | undefined, log: InferenceLog, entry: Parameters<SessionEntryWriter["update"]>[0]): Promise<void> {
  if (writer === undefined) {
    return;
  }
  try {
    await writer.update(entry);
  } catch (err) {
    log.warn({ err, op: "update", sdkSessionId: entry.sdkSessionId }, SESSION_PERSIST_FAILED_MESSAGE);
  }
}

// Process-local in-memory `SessionStore`, keyed by (sessionId, subpath). uuid-bearing frames dedup
// (the SDK replays uuids on retry/resume-import); uuid-less frames always append. Bounded to
// `MAX_SESSION_LINEAGES` lineages, LRU by lineage (a lineage groups every composite key of one
// sessionId, so eviction drops a whole session atomically, never a partial transcript).
class InMemorySessionStore implements ReplaceableSessionStore {
  private readonly entries = new Map<string, SessionStoreEntry[]>();
  // LRU recency order over lineages: Map iteration is insertion-ordered, so the first key is least-recently-touched.
  private readonly lineages = new Map<string, Set<string>>();

  private touch(key: SessionKey): void {
    const { sessionId } = key;
    const members = this.lineages.get(sessionId);
    if (members !== undefined) {
      this.lineages.delete(sessionId);
      members.add(composite(key));
      this.lineages.set(sessionId, members);
    } else {
      this.lineages.set(sessionId, new Set([composite(key)]));
    }
    while (this.lineages.size > MAX_SESSION_LINEAGES) {
      const oldest = this.lineages.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      for (const memberKey of this.lineages.get(oldest) ?? []) {
        this.entries.delete(memberKey);
      }
      this.lineages.delete(oldest);
    }
  }

  append(key: SessionKey, entries: SessionStoreEntry[]): Promise<void> {
    if (entries.length === 0) {
      return Promise.resolve();
    }
    const id = composite(key);
    const existing = this.entries.get(id) ?? [];
    const seen = new Set(existing.map((e) => e.uuid).filter((u): u is string => typeof u === "string"));
    for (const entry of entries) {
      if (typeof entry.uuid === "string") {
        if (seen.has(entry.uuid)) {
          continue;
        }
        seen.add(entry.uuid);
      }
      existing.push(entry);
    }
    this.entries.set(id, existing);
    this.touch(key);
    return Promise.resolve();
  }

  load(key: SessionKey): Promise<SessionStoreEntry[] | null> {
    const rows = this.entries.get(composite(key));
    if (rows === undefined) {
      return Promise.resolve(null);
    }
    this.touch(key);
    return Promise.resolve([...rows]);
  }

  // No uuid dedup: rebuilt frames share index-derived uuids with the rows being replaced; dedup would keep stale text.
  replace(key: SessionKey, entries: SessionStoreEntry[]): Promise<void> {
    this.entries.set(composite(key), [...entries]);
    this.touch(key);
    return Promise.resolve();
  }

  // The SDK contract: deleting the main key drops every subkey of the session.
  delete(key: SessionKey): Promise<void> {
    for (const memberKey of this.lineages.get(key.sessionId) ?? []) {
      this.entries.delete(memberKey);
    }
    this.lineages.delete(key.sessionId);
    return Promise.resolve();
  }
}

// The store ignores projectKey (see file header); the SDK's own calls arrive with its sanitized-cwd key and land on the same rows.
const INTERNAL_PROJECT_KEY = "orbweaver";

/**
 * Per-chat resume cache: the SDK {@link SessionStore} (replaceable) plus the `chatId → sessionId` map. `record`/
 * `resolveResumeId` are the runner's raw seam; `ensureSeededSession` resumes the recorded session when its
 * stored transcript still matches the freshly-rendered seed, else seeds a fresh deterministic session.
 */
export class SessionCache {
  readonly store: ReplaceableSessionStore;
  private readonly byChatConnection = new Map<string, AgentSdkSessionId>();
  private readonly writer: SessionEntryWriter | undefined;
  private readonly log: InferenceLog;

  constructor(log: InferenceLog, store: ReplaceableSessionStore = new InMemorySessionStore(), writer?: SessionEntryWriter) {
    this.log = log;
    this.store = store;
    this.writer = writer;
  }

  resolveResumeId(chatId: ChatId, connectionId: UserConnectionId): AgentSdkSessionId | undefined {
    return this.byChatConnection.get(chatConnectionKey(chatId, connectionId));
  }

  record(chatId: ChatId, connectionId: UserConnectionId, sessionId: AgentSdkSessionId): void {
    this.byChatConnection.set(chatConnectionKey(chatId, connectionId), sessionId);
  }

  /**
   * Resolve the session to resume given the model-visible transcript before this turn. Why not the SDK's
   * `forkSession`: it mints a random id, but swipe-back discovery is content-addressed (recomputes a
   * branch's id with `seedSessionId` from canon alone) — a random fork id would be unfindable on return.
   */
  async ensureSeededSession(chatId: ChatId, connectionId: UserConnectionId, seed: readonly AgentSeedTurn[], model: string): Promise<SeededSessionDecision> {
    const cacheKey = chatConnectionKey(chatId, connectionId);
    const turns = toSeedTurns(seed);
    const context = this.contextFor({ connectionId, model });
    if (turns.length === 0) {
      this.byChatConnection.delete(cacheKey);
      return { sessionId: null, disposition: "cleared" };
    }
    const recorded = this.byChatConnection.get(cacheKey);
    if (recorded !== undefined) {
      const rows = await this.loadSession(recorded);
      if (sessionMatchesSeed(rows, turns)) {
        return { sessionId: recorded, disposition: "resumed" };
      }
      // Diverged from the recorded lineage — probe the deterministic candidate for THIS seed first: a
      // regenerate re-derives the id of the lineage its previous attempt ran on, which the probe re-adopts
      // (exact) or rewinds to the seed (grown by the rejected turn).
      const readopted = await this.readoptDeterministicCandidate(chatId, connectionId, turns, context);
      if (readopted !== null) {
        return readopted;
      }
      // Branch divergence (shares a prefix): fork under a new deterministic lineage, leaving the recorded
      // one intact so a later swipe-back re-derives + re-adopts it as a plain resume.
      if (isBranchDivergence(rows, turns, seed[0]?.role === "assistant")) {
        return await this.seedFresh(chatId, connectionId, { turns, context }, "forked");
      }
      // Non-branch divergence (no shared prefix, e.g. window-slide): reseed in place — preserving the
      // lineage buys nothing here, so the cheapest rewrite (same id, changed suffix) wins.
      await this.store.replace({ projectKey: INTERNAL_PROJECT_KEY, sessionId: recorded }, buildSeedFrames(turns, recorded, context));
      await persistUpdate(this.writer, this.log, { connectionId, sdkSessionId: recorded });
      return { sessionId: recorded, disposition: "reseeded" };
    }
    return await this.seedFresh(chatId, connectionId, { turns, context });
  }

  /**
   * Probe deterministic candidate id(s) for this seed and re-adopt the stored lineage. An exact match
   * re-adopts as-is. A lineage that has GROWN past the seed was seeded from exactly this seed and has since
   * run a turn on it, so its tail is a turn this send replaces (a regenerate, a swipe, an edit-and-resend):
   * resuming it would show the model the rejected prompt and reply. It is rewound in place to the seed, which
   * rebuilds byte-identical seed frames under the same id and keeps its prompt-cache prefix.
   */
  private async readoptDeterministicCandidate(
    chatId: ChatId,
    connectionId: UserConnectionId,
    turns: readonly AgentSeedTurn[],
    context: readonly SessionStoreEntry[],
  ): Promise<SeededSessionDecision | null> {
    const cacheKey = chatConnectionKey(chatId, connectionId);
    for (let salt = 0; salt < MAX_SEED_SALT; salt++) {
      const sessionId = seedSessionId(chatId, connectionId, turns, salt);
      const rows = await this.loadSession(sessionId);
      if (rows.length === 0 || !sessionContainsSeedPrefix(rows, turns)) {
        continue;
      }
      if (sessionMatchesSeed(rows, turns)) {
        await persistUpdate(this.writer, this.log, { connectionId, sdkSessionId: sessionId });
        this.byChatConnection.set(cacheKey, sessionId);
        return { sessionId, disposition: "readopted" };
      }
      await this.store.replace({ projectKey: INTERNAL_PROJECT_KEY, sessionId }, buildSeedFrames(turns, sessionId, context));
      await persistUpdate(this.writer, this.log, { connectionId, sdkSessionId: sessionId });
      this.byChatConnection.set(cacheKey, sessionId);
      return { sessionId, disposition: "rewound" };
    }
    return null;
  }

  /** Seek (or seed) the deterministic lineage for this seed state; returns `fresh` past the salt ceiling. */
  private async seedFresh(
    chatId: ChatId,
    connectionId: UserConnectionId,
    seeding: { readonly turns: readonly AgentSeedTurn[]; readonly context: readonly SessionStoreEntry[] },
    seededAs: "seeded" | "forked" = "seeded",
  ): Promise<SeededSessionDecision> {
    const { turns, context } = seeding;
    const cacheKey = chatConnectionKey(chatId, connectionId);
    for (let salt = 0; salt < MAX_SEED_SALT; salt++) {
      const sessionId = seedSessionId(chatId, connectionId, turns, salt);
      const rows = await this.loadSession(sessionId);
      if (rows.length === 0) {
        await this.store.append({ projectKey: INTERNAL_PROJECT_KEY, sessionId }, buildSeedFrames(turns, sessionId, context));
        this.byChatConnection.set(cacheKey, sessionId);
        const reaped = await persistInsert(this.writer, this.log, {
          chatId,
          connectionId,
          sdkSessionId: sessionId,
        });
        // A reaped lineage loses its frames with its row: a swipe back to it seeds afresh instead of re-adopting a
        // lineage the writer no longer has a row to promote.
        for (const reapedId of reaped) {
          await this.store.delete?.({ projectKey: INTERNAL_PROJECT_KEY, sessionId: reapedId });
        }
        return { sessionId, disposition: seededAs };
      }
      if (sessionMatchesSeed(rows, turns)) {
        await persistUpdate(this.writer, this.log, { connectionId, sdkSessionId: sessionId });
        this.byChatConnection.set(cacheKey, sessionId);
        return { sessionId, disposition: "readopted" };
      }
    }
    this.byChatConnection.delete(cacheKey);
    return { sessionId: null, disposition: "fresh" };
  }

  /**
   * The store one turn's runtime reads. Writes reach the cache's own store; a load of `sessionId` comes back with
   * every breakpoint a prior turn's prompt left in the transcript removed and `directive` on the seed run `seed`
   * pins (`pinnedRunOf`), so the request carries this turn's markers alone. The stored rows never change. `marked`
   * says whether the pin landed.
   */
  turnStore(
    sessionId: AgentSdkSessionId,
    seed: readonly AgentSeedTurn[] | undefined,
    directive: AnthropicCacheDirective,
    scope: ContextScope,
  ): { readonly store: SessionStore; readonly marked: () => boolean } {
    const { store } = this;
    const run = seed === undefined ? null : pinnedRunOf(toSeedTurns(seed));
    let marked = false;
    const load = async (key: SessionKey): Promise<SessionStoreEntry[] | null> => {
      const rows = await store.load(key);
      if (rows === null || key.sessionId !== sessionId || (key.subpath ?? MAIN_TRANSCRIPT_SUBPATH) !== MAIN_TRANSCRIPT_SUBPATH) {
        return rows;
      }
      const view = withCachePin(rows, run === null ? null : { run, directive });
      marked = view.marked;
      return view.entries;
    };
    const append = (key: SessionKey, entries: SessionStoreEntry[]): Promise<void> => {
      this.learnContext(scope, runtimeContextOf(entries));
      return store.append(key, entries);
    };
    const remove = store.delete?.bind(store);
    return { store: { append, load, ...(remove === undefined ? {} : { delete: remove }) }, marked: (): boolean => marked };
  }

  // The runtime's latest whole context attachment of each kind, per connection and model. The connection belongs to one
  // owner, so nothing one owner's runtime wrote reaches another owner's seed; the model reminder names the model, so two
  // models never share one. A newer entry of a kind replaces the older in place, which keeps the seed's order.
  private readonly context = new Map<UserConnectionId, Map<string, Map<RuntimeContextKind, SessionStoreEntry>>>();

  private learnContext(scope: ContextScope, entries: readonly RuntimeContextEntry[]): void {
    if (entries.length === 0) {
      return;
    }
    const models = this.context.get(scope.connectionId) ?? new Map<string, Map<RuntimeContextKind, SessionStoreEntry>>();
    const known = models.get(scope.model) ?? new Map<RuntimeContextKind, SessionStoreEntry>();
    for (const { kind, entry } of entries) {
      known.set(kind, entry);
    }
    models.set(scope.model, known);
    this.context.set(scope.connectionId, models);
  }

  private contextFor(scope: ContextScope): readonly SessionStoreEntry[] {
    return [...(this.context.get(scope.connectionId)?.get(scope.model)?.values() ?? [])];
  }

  /** The spend totals the session's transcript saved, which the runtime carries into its next result. */
  async savedTotals(sessionId: AgentSdkSessionId): Promise<AgentSdkSessionTotals | null> {
    return savedSessionTotals(await this.loadSession(sessionId), sessionId);
  }

  private async loadSession(sessionId: AgentSdkSessionId): Promise<SessionStoreEntry[]> {
    return (await this.store.load({ projectKey: INTERNAL_PROJECT_KEY, sessionId })) ?? [];
  }
}
