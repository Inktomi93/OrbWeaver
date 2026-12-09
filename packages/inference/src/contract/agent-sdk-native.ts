import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { Options, query, SessionKey, SessionStore, SessionStoreEntry, TerminalReason } from "@anthropic-ai/claude-agent-sdk";
import { everyMember } from "@orb/kit/guards";

/** The member a value the bundled runtime reports and this release of the SDK does not name reads as. */
export const UNRECOGNIZED_SDK_VALUE = "unrecognized";

/** Every terminal reason the SDK names, and the one an unnamed reason reads as. */
export const AGENT_SDK_TERMINAL_REASONS = everyMember<TerminalReason | typeof UNRECOGNIZED_SDK_VALUE>()([
  "blocking_limit",
  "rapid_refill_breaker",
  "prompt_too_long",
  "image_error",
  "model_error",
  "api_error",
  "malformed_tool_use_exhausted",
  "aborted_streaming",
  "aborted_tools",
  "stop_hook_prevented",
  "hook_stopped",
  "tool_deferred",
  "max_turns",
  "background_requested",
  "completed",
  "budget_exhausted",
  "structured_output_retry_exhausted",
  "tool_deferred_unavailable",
  "turn_setup_failed",
  UNRECOGNIZED_SDK_VALUE,
]);
export type AgentSdkTerminalReason = (typeof AGENT_SDK_TERMINAL_REASONS)[number];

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
