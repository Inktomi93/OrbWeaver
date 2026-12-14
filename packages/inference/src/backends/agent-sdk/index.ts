// The `agent-sdk` wire's sealed backend: the bundled Claude runtime, per user, signed in with the
// connection's own subscription token or Anthropic API key (D372). Serves chat / summarize / structured + `verifyAuth`
// + the daemon catalog (`catalog`, which the runtime's shared catalog warm reads).
// The SDK is this backend's PRIVATE dep — it never leaks upward (D8). Registration of the wire is "the bundled
// `claude` executable resolves" (`deps.env.claudeExecutable`), decided by the registry, not here.

import { query } from "@anthropic-ai/claude-agent-sdk";
import type { AgentSdkModel, ModelCatalogEntry } from "@orb/contracts/inference";
import { agentSdkModelSchema, modelIdSchema, WIRE } from "@orb/contracts/inference";
import type { SummarizeResult } from "@orb/contracts/providers";
import { bareCatalogEntry, createWitnessLog, decodeRows, reportSkipped } from "#backends/wire";
import type { AgentSdkChatRequest, Backend, ChatResult, ListReportSink, Resolved, ScrubbedVerifyAuth, StructuredRequest, SummarizeRequest } from "#contract";
import type { SpawnIdentity } from "#src/contract/runtime.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import { imageNormalizerFor } from "#src/plan/media.ts";
import { fetchAgentSdkModels, verifyAuth } from "./catalog.ts";
import type { AgentSdkBackend, AgentSdkBackendDeps, AgentSdkDeps, ClaudeRuntimeOverrides } from "./contract.ts";
import { buildClaudeSdkEnv, claudeChildCredential } from "./env.ts";
import { createAgentSdkExecution } from "./execution.ts";
import { createAgentSdkLog } from "./log.ts";
import { runChatTurn } from "./runner.ts";
import { SessionCache } from "./session/index.ts";

// A daemon row the catalog can list: one whose alias names a model.
const listedAgentSdkModelSchema = agentSdkModelSchema.extend({ alias: modelIdSchema });

/** The daemon's catalog rows as catalog entries: each alias, its display name and the daemon's own description of it.
 *  Nothing else about a model is known here. A row whose alias names no model is skipped and reported on `door`. */
export function agentSdkCatalogEntries(rows: readonly AgentSdkModel[], door: ListReportSink & { readonly label: string }): ModelCatalogEntry[] {
  const { rows: listed, skipped } = decodeRows(rows, listedAgentSdkModelSchema);
  reportSkipped(door, door.label, rows.length, skipped);
  return listed.map((row) =>
    bareCatalogEntry({ id: row.alias, name: row.displayName, ...(row.description.length === 0 ? {} : { description: row.description }) }),
  );
}

export function createAgentSdkBackend(deps: AgentSdkBackendDeps): AgentSdkBackend {
  const sessions = new SessionCache(deps.log, deps.agentSdk.sessionStore, deps.agentSdk.sessionWriter);
  const normalizeImageBytes: NormalizeImageBytes = imageNormalizerFor(deps.imageToPng);
  const childEnv = (connection: SpawnIdentity, overrides?: ClaudeRuntimeOverrides): Record<string, string | undefined> => {
    const { credential, scope } = claudeChildCredential(connection);
    return buildClaudeSdkEnv({
      hostEnv: deps.env.hostEnvAllowlist(),
      credential,
      configDir: deps.userRuntimeDir(connection.ownerId, scope),
      ...(overrides !== undefined ? { overrides } : {}),
    });
  };
  const executeQuery = deps.agentSdk.query ?? query;
  const execution = createAgentSdkExecution({
    query: executeQuery,
    log: deps.log,
    ...(deps.agentSdk.spawnClaudeCodeProcess === undefined ? {} : { spawn: deps.agentSdk.spawnClaudeCodeProcess }),
    ...(deps.agentSdk.native === undefined ? {} : { native: deps.agentSdk.native }),
  });
  const resolved: AgentSdkDeps = {
    now: deps.now,
    ids: deps.ids,
    log: deps.log,
    execution,
    normalizeImageBytes,
    scheduleTimeout: deps.scheduleTimeout,
    scheduleIdleTimeout: deps.scheduleIdleTimeout,
    ...(deps.captureWire !== undefined ? { captureWire: deps.captureWire } : {}),
    ...(deps.captureWireScope !== undefined ? { captureWireScope: deps.captureWireScope } : {}),
    ...(deps.addSpanEvent !== undefined ? { addSpanEvent: deps.addSpanEvent } : {}),
    childEnv,
    spawnCwd: deps.agentSdkCwd,
    spawnPlugin: deps.agentSdkPlugin,
  };
  const logged = createWitnessLog();
  const logFor = (connection: Pick<Resolved, "providerId">): ReturnType<typeof createAgentSdkLog> => createAgentSdkLog(deps.log, connection.providerId);
  const chatTurn = (req: AgentSdkChatRequest): Promise<ChatResult> => runChatTurn(req, resolved, { sessions, logged }, logFor(req.connection));
  const sideGen = (req: SummarizeRequest<typeof WIRE.agentSdk> | StructuredRequest<typeof WIRE.agentSdk>): Promise<SummarizeResult> =>
    deps.runSideGen(req, { chatTurns: { [WIRE.agentSdk]: chatTurn }, normalize: normalizeImageBytes });
  const backend: Backend<typeof WIRE.agentSdk> = {
    runChatTurn: chatTurn,
    summarize: sideGen,
    structured: sideGen,
    verifyAuth: (req): Promise<ScrubbedVerifyAuth> => verifyAuth(req, resolved),
  };
  return {
    backend,
    catalog: (identity, signal) => fetchAgentSdkModels(identity, resolved, createAgentSdkLog(deps.log, identity.provider.id), signal),
    cancel: execution.cancel,
    settle: execution.settle,
  };
}

export type { AgentSdkBackend } from "./contract.ts";
export { claudeRuntimeScopeOf } from "./env.ts";

export { toAgentSdkChatRequest } from "./turn-input.ts";
