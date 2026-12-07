import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { Options, query, SessionKey, SessionStore, SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";

export type AgentSdkQuery = typeof query;
/** The supported raw execution hook returns a real child, never a Query or process facade. */
export type AgentSdkSpawn = (options: Parameters<NonNullable<Options["spawnClaudeCodeProcess"]>>[0]) => ChildProcessWithoutNullStreams;
/** Trusted physical selection retains the SDK's native transport and prepared environment. */
export type AgentSdkNativeOptions = Pick<
  Options,
  "executable" | "executableArgs" | "pathToClaudeCodeExecutable" | "cwd" | "debug" | "debugFile" | "onNativeProcessCreated"
>;

/**
 * Orb-internal store extension: atomically REPLACE a session's frames (the SDK {@link SessionStore} is
 * append-only). Replacing in place keeps the sessionId and its prompt-cache lineage — an in-place replace
 * re-bills only the changed suffix, where minting a new id re-writes the whole conversation's cache.
 */
export interface ReplaceableSessionStore extends SessionStore {
  readonly replace: (key: SessionKey, entries: SessionStoreEntry[]) => Promise<void>;
}
