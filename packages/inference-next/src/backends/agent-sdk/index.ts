// The `agent-sdk` wire's sealed backend (§8.4): the bundled Claude runtime, per user, signed in with the
// connection's own subscription token or Anthropic API key (D372). Serves chat / summarize / structured + `verifyAuth`
// + the daemon catalog (`listModels`).
// The SDK is this backend's PRIVATE dep — it never leaks upward (D8). Registration of the wire is "the bundled
// `claude` executable resolves" (`deps.env.claudeExecutable`), decided by the registry, not here.

import type { SessionStore } from "@anthropic-ai/claude-agent-sdk";
import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";
import type { AgentSdkModel, ModelCatalogEntry, ModelListing } from "@orb/contracts/inference";
import { providerIdSchema } from "@orb/contracts/inference";
import type { SummarizeResult, VerifyAuthResult } from "@orb/contracts/providers";
import type {
  AgentToolServer,
  ChatRequest,
  ChatResult,
  DiagnosticRequestCommon,
  ListModelsRequest,
  ProviderBackend,
  Resolved,
  SpawnIdentity,
  StructuredRequest,
  SummarizeRequest,
} from "#contract";
import { ProviderError } from "#contract";
import type { AgentSdkBackend, AgentSdkBackendDeps, AgentSdkDeps, AgentToolSpec, ClaudeRuntimeOverrides } from "#src/contract/agent-sdk-backend.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { createImageNormalizer, passthroughImageNormalizer } from "../wire/image-normalize.ts";
import { bareCatalogEntry, failedListing, listingOf } from "../wire/model-listing.ts";
import { fetchAgentSdkModels, verifyAuth } from "./catalog.ts";
import { buildClaudeSdkEnv, claudeChildCredential } from "./env.ts";
import { createAgentSdkExecution } from "./execution.ts";
import { createAgentSdkLog } from "./log.ts";
import { runChatTurn } from "./runner.ts";
import { SessionCache } from "./session/index.ts";

const CLAUDE_SUB_PROVIDER_ID = providerIdSchema.parse("claude-sub");

function isSessionStore(value: unknown): value is SessionStore {
  return value !== null && typeof value === "object" && "append" in value && "load" in value;
}

/** A daemon catalog row as a catalog entry: the alias, its display name and the daemon's own description of it. Nothing
 *  else about the model is known here. */
export function agentSdkCatalogEntry(row: AgentSdkModel): ModelCatalogEntry {
  return bareCatalogEntry({ id: row.alias, name: row.displayName, ...(row.description.length === 0 ? {} : { description: row.description }) });
}

export function createAgentSdkBackend(deps: AgentSdkBackendDeps): AgentSdkBackend {
  const sessions = new SessionCache(deps.log, isSessionStore(deps.agentSdk.sessionStore) ? deps.agentSdk.sessionStore : undefined, deps.agentSdk.sessionWriter);
  const normalizeImageBytes: NormalizeImageBytes = deps.imageToPng !== undefined ? createImageNormalizer(deps.imageToPng) : passthroughImageNormalizer;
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
    log: deps.log,
    execution,
    normalizeImageBytes,
    scheduleTimeout: deps.scheduleTimeout,
    scheduleIdleTimeout: deps.scheduleIdleTimeout,
    ...(deps.captureWire !== undefined ? { captureWire: deps.captureWire } : {}),
    ...(deps.captureWireScope !== undefined ? { captureWireScope: deps.captureWireScope } : {}),
    childEnv,
  };
  const logFor = (connection: Pick<Resolved, "providerId">): ReturnType<typeof createAgentSdkLog> => createAgentSdkLog(deps.log, connection.providerId);
  const catalogLog = createAgentSdkLog(deps.log, CLAUDE_SUB_PROVIDER_ID);
  const chatTurn = (req: ChatRequest): Promise<ChatResult> => {
    if (req.api !== "agent-sdk") {
      return Promise.reject(
        new ProviderError({ kind: "invalid", retryable: false, message: `agent-sdk backend received a non-agent-sdk request (api="${req.api}")` }),
      );
    }
    return runChatTurn(req, resolved, sessions, logFor(req.connection));
  };
  const sideGen = (req: SummarizeRequest | StructuredRequest): Promise<SummarizeResult> => {
    const concurrency = req.connection.features.concurrency?.summarize ?? 1;
    return deps.runSideGen(req, { runChatTurn: chatTurn, concurrency, normalize: normalizeImageBytes, log: deps.log, now: deps.now });
  };
  const backend: ProviderBackend = {
    wire: "agent-sdk",
    runChatTurn: chatTurn,
    summarize: sideGen,
    structured: sideGen,
    verifyAuth: (req: DiagnosticRequestCommon): Promise<VerifyAuthResult> => verifyAuth(req, resolved),
    listModels: async (req: ListModelsRequest): Promise<ModelListing> => {
      try {
        const models = await fetchAgentSdkModels(req.connection, resolved, logFor(req.connection), req.signal);
        return listingOf(models.map(agentSdkCatalogEntry));
      } catch (err) {
        return failedListing(err, resolvedScrubSet({ credential: req.connection.credential, transport: null }));
      }
    },
  };
  return {
    backend,
    catalog: (identity, signal) => fetchAgentSdkModels(identity, resolved, catalogLog, signal),
    cancel: execution.cancel,
    settle: execution.settle,
  };
}

// ── The SDK-free tool-server seam (agent mode) ─────────────────────────────────────────────────────────

/** Build an opaque {@link AgentToolServer} from domain-supplied tool specs WITHOUT the domain importing the SDK. */
export function createAgentToolServer(opts: { readonly name: string; readonly version: string; readonly tools: readonly AgentToolSpec[] }): AgentToolServer {
  const sdkTools = opts.tools.map((spec) =>
    tool(spec.name, spec.description, spec.inputSchema, async (args: Record<string, unknown>) => {
      const result = await spec.handler(args);
      return {
        content: result.content.map((c) => ({ type: c.type, text: c.text })),
        ...(result.isError !== undefined ? { isError: result.isError } : {}),
      };
    }),
  );
  return createSdkMcpServer({ name: opts.name, version: opts.version, tools: sdkTools });
}

export type { AgentSdkBackend, AgentSdkBackendDeps, AgentToolSpec } from "#src/contract/agent-sdk-backend.ts";
