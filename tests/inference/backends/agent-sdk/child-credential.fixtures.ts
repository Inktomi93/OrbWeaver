// The agent-sdk child's credential per row `auth` (D372), read where the physical spawn receives it: a saved key, a real
// catalog read, sign-in check or chat turn through the native Query, and the env the scripted executable was handed.
// Each suite passes its own root builder.
import { join } from "node:path";
import type { AgentSdkAuth, ProviderAuth, ProviderDef } from "@orb/contracts/inference";
import { declaredCapabilitySchema, isAgentSdkAuth, PROVIDER_AUTHS, providerIdSchema, WIRE } from "@orb/contracts/inference";
import type { CLAUDE_RUNTIME_ENV_KNOBS } from "@orb/contracts/preset";
import {
  ANTHROPIC_API_KEY_ENV,
  ANTHROPIC_AUTH_TOKEN_ENV,
  CLAUDE_CHILD_PINNED_ENV_KEYS,
  CLAUDE_CONFIG_DIR_ENV,
  CLAUDE_OAUTH_TOKEN_ENV,
} from "@orb/contracts/preset";
import type { toChatRequest } from "@orb/inference";
import type { UserConnectionId, UserCredentialId } from "@orb/kit/ids";
import { builtinAgentSdkRow, makeProviderRowInput, nonEmpty } from "@orb/testkit/iso";
import { expect } from "@orb/testkit/node";
import type { ServerHarnessOptions, ServerTestHarness } from "@orb/testkit/node/composed";
import { physicalSdkScenario } from "@orb/testkit/node/composed";
import { resolvedFor, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { vi } from "vitest";

/** A suite's own root builder: the shipped runtime's or the rebuilt one's. */
export type RootFor = (options: ServerHarnessOptions) => Promise<ServerTestHarness>;

// Synthetic secrets of no real shape: the scripted executable must see and the scrub must hide exactly these values.
const SUBSCRIPTION_SECRET = "child-credential-subscription-token-0123456789";
const API_KEY_SECRET = "child-credential-api-key-0123456789abcdef";
const SECOND_API_KEY_SECRET = "child-credential-second-api-key-0123456789";
const HOST_SECRET = "child-credential-host-secret-0123456789";
// The control that the planted host env reached the builder at all: an allowlisted variable passes through.
const HOST_HOME = "/child-credential-host-home";
const HOST_ENV: Readonly<Record<string, string>> = {
  [ANTHROPIC_API_KEY_ENV]: HOST_SECRET,
  [CLAUDE_OAUTH_TOKEN_ENV]: HOST_SECRET,
  [ANTHROPIC_AUTH_TOKEN_ENV]: HOST_SECRET,
  ["HOME"]: HOST_HOME,
};
const MODEL = "sonnet";
const SESSION_ID = "0b1a6f0e-6b0a-4c55-9d27-3c1f2b8e4a10";
// One finished agent-sdk turn: the child starts, answers and closes, and the env its spawn received is what a case reads.
const FINISHED_TURN_FRAMES = [
  { type: "system", subtype: "init", ["session_id"]: SESSION_ID, apiKeySource: ANTHROPIC_API_KEY_ENV, model: MODEL },
  { type: "assistant", ["session_id"]: SESSION_ID, message: { content: [{ type: "text", text: "hi" }], ["stop_reason"]: "end_turn" } },
  {
    type: "result",
    subtype: "success",
    ["session_id"]: SESSION_ID,
    ["is_error"]: false,
    ["num_turns"]: 1,
    ["duration_api_ms"]: 5,
    ["terminal_reason"]: "completed",
    errors: [],
    ["permission_denials"]: [],
    ["total_cost_usd"]: 0,
    usage: { ["input_tokens"]: 1, ["output_tokens"]: 1 },
    modelUsage: {},
  },
];
const MODELS = [{ value: MODEL, resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet", description: "the default", supportsEffort: false }];
// The runtime's per-owner directories under `USER_RUNTIME_DIR`, spelled as the outcome: the subscription keeps one, and
// every API key keeps its own under the second.
const SUBSCRIPTION_DIR = "claude";
const API_KEY_DIR = "claude-api";

interface CredentialCase {
  readonly secret: string;
  /** The one variable the child reads this auth's secret from. */
  readonly carries: string;
  /** The other auth's variable, which must stay unset even when the host sets it. */
  readonly unset: string;
  readonly runtimeDir: (root: ServerTestHarness, credentialId: UserCredentialId) => string;
}

const CREDENTIAL_CASES: Readonly<Record<AgentSdkAuth, CredentialCase>> = {
  oauthToken: {
    secret: SUBSCRIPTION_SECRET,
    carries: CLAUDE_OAUTH_TOKEN_ENV,
    unset: ANTHROPIC_API_KEY_ENV,
    runtimeDir: (root) => join(root.env.USER_RUNTIME_DIR, root.ownerId, SUBSCRIPTION_DIR),
  },
  apiKey: {
    secret: API_KEY_SECRET,
    carries: ANTHROPIC_API_KEY_ENV,
    unset: CLAUDE_OAUTH_TOKEN_ENV,
    runtimeDir: (root, credentialId) => join(root.env.USER_RUNTIME_DIR, root.ownerId, API_KEY_DIR, credentialId),
  },
};

async function savedConnection(
  root: ServerTestHarness,
  providerId: ProviderDef["id"],
  credentialId: UserCredentialId | null,
  baseUrl: string | null = null,
): Promise<UserConnectionId> {
  const principal = await root.principalFor(root.ownerId);
  const connection = await root.services.connection.create({
    principal,
    providerId,
    credentialId,
    baseUrl,
    model: MODEL,
    allowBackground: true,
    declared: declaredCapabilitySchema.parse({ kind: "generation", generation: { input: ["text"] } }),
  });
  return connection.id;
}

/** A draft catalog read under one saved key, with the host env planted: the child gets its connection's credential and
 *  nothing the host carries. */
export async function childCarriesItsOwnCredential(rootFor: RootFor, auth: AgentSdkAuth): Promise<void> {
  const spec = CREDENTIAL_CASES[auth];
  await using edge = physicalSdkScenario({ models: MODELS });
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn: edge.spawn, startJobs: false, hostEnv: HOST_ENV });
  const principal = await root.principalFor(root.ownerId);
  const row = builtinAgentSdkRow(auth);
  const key = await root.services.credentials.add({ principal, provider: row.id, key: spec.secret });
  const listing = await root.services.connection.draftCatalogModels({
    signal: new AbortController().signal,
    principal,
    providerId: row.id,
    credentialId: key.id,
  });
  expect(listing).toMatchObject({ listed: true, models: [{ id: MODEL }] });
  const [env, ...others] = edge.environments;
  expect(others).toEqual([]);
  expect(env?.["HOME"]).toBe(HOST_HOME);
  expect(env?.[spec.carries]).toBe(spec.secret);
  expect(env?.[spec.unset]).toBeUndefined();
  expect(env?.[ANTHROPIC_AUTH_TOKEN_ENV]).toBeUndefined();
  expect(nonEmpty(Object.entries(env ?? {})).filter(([, value]) => value === HOST_SECRET)).toEqual([]);
  expect(env?.[CLAUDE_CONFIG_DIR_ENV]).toBe(spec.runtimeDir(root, key.id));
}

/** Two API-key connections on two keys: each sign-in check spawns in its own key's directory, never the subscription's. */
export async function apiKeyConnectionsKeepApartDirs(rootFor: RootFor): Promise<void> {
  await using edge = physicalSdkScenario({ models: MODELS, frames: FINISHED_TURN_FRAMES });
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn: edge.spawn, startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const row = builtinAgentSdkRow("apiKey");
  const dirOfKey = new Map<string, string>();
  for (const secret of [API_KEY_SECRET, SECOND_API_KEY_SECRET]) {
    const key = await root.services.credentials.add({ principal, provider: row.id, key: secret });
    dirOfKey.set(secret, CREDENTIAL_CASES.apiKey.runtimeDir(root, key.id));
    const connectionId = await savedConnection(root, row.id, key.id);
    await expect(root.services.connection.verifyAuth({ signal: new AbortController().signal, principal, connectionId })).resolves.toMatchObject({ ok: true });
  }
  // A resolve may warm the catalog under a key too, so every spawn is read: each one ran in the directory of the key it
  // carried, both keys spawned, and the two keys' directories are two.
  const spawned = edge.environments.map((env) => ({ key: env[ANTHROPIC_API_KEY_ENV], dir: env[CLAUDE_CONFIG_DIR_ENV] }));
  expect(new Set(spawned.map(({ key }) => key))).toEqual(new Set(dirOfKey.keys()));
  expect(nonEmpty(spawned).filter(({ key, dir }) => key === undefined || dirOfKey.get(key) !== dir)).toEqual([]);
  expect(new Set(dirOfKey.values()).size).toBe(dirOfKey.size);
}

/** A value as JSON, with every nested error's message, stack and cause spelled out. */
function serialized(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner instanceof Error ? { ...Object.fromEntries(Object.entries(inner)), message: inner.message, stack: inner.stack, cause: inner.cause } : inner,
  );
}

/** An API key the runtime reflects in its refusal reaches no listing reason, log line, check result or thrown error. */
export async function reflectedApiKeyIsScrubbed(rootFor: RootFor): Promise<void> {
  await using edge = physicalSdkScenario({ catalogError: `invalid x-api-key ${API_KEY_SECRET} for this organization` });
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn: edge.spawn, startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const row = builtinAgentSdkRow("apiKey");
  const key = await root.services.credentials.add({ principal, provider: row.id, key: API_KEY_SECRET });
  using warnings = vi.spyOn(root.logger, "warn");
  using errors = vi.spyOn(root.logger, "error");
  const listing = await root.services.connection.draftCatalogModels({
    signal: new AbortController().signal,
    principal,
    providerId: row.id,
    credentialId: key.id,
  });
  if (listing.listed) {
    throw new Error("the scripted refusal unexpectedly listed models");
  }
  expect(listing.reason).toContain("invalid x-api-key");
  expect(listing.reason).not.toContain(API_KEY_SECRET);
  // The sign-in check answers whatever the refused runtime left it, a result or an error; neither may carry the key.
  const connectionId = await savedConnection(root, row.id, key.id);
  const verified: unknown = await root.services.connection.verifyAuth({ signal: new AbortController().signal, principal, connectionId }).then(
    (result) => result,
    (error: unknown) => error,
  );
  expect(serialized(verified)).not.toContain(API_KEY_SECRET);
  const logs = serialized([...warnings.mock.calls, ...errors.mock.calls]);
  expect(logs).toContain("invalid x-api-key");
  expect(logs).not.toContain(API_KEY_SECRET);
  // Both reads reached the child under the key, so the scrub had the reflected value to hide.
  expect(edge.environments.map((env) => env[ANTHROPIC_API_KEY_ENV])).toEqual([API_KEY_SECRET, API_KEY_SECRET]);
}

type RefusedAuth = Exclude<ProviderAuth, AgentSdkAuth>;

/** The connection URL each refused sign-in's row needs before it can be saved at all. */
const REFUSED_AUTH_URLS: Readonly<Record<RefusedAuth, string | null>> = {
  endpoint: "http://127.0.0.1:8703/v1",
  none: null,
};
export const REFUSED_AGENT_SDK_AUTHS: readonly RefusedAuth[] = PROVIDER_AUTHS.filter((auth): auth is RefusedAuth => !isAgentSdkAuth(auth));

/** A row on the agent-sdk wire whose sign-in is neither the token nor a key is refused before any child starts. */
export async function otherSignInIsRefused(rootFor: RootFor, auth: RefusedAuth): Promise<void> {
  await using edge = physicalSdkScenario({ models: MODELS });
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn: edge.spawn, startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const owner = await root.internalCallerFor(root.ownerId);
  const providerId = providerIdSchema.parse(`relay-${auth}`);
  await owner.connection.createAdminProvider({
    provider: makeProviderRowInput(providerId, { wire: WIRE.agentSdk, dialect: undefined, auth, apis: ["agent-sdk"] }),
  });
  const connectionId = await savedConnection(root, providerId, null, REFUSED_AUTH_URLS[auth]);
  await expect(root.services.connection.verifyAuth({ signal: new AbortController().signal, principal, connectionId })).rejects.toMatchObject({
    kind: "invalid",
    message: expect.stringContaining(`signing in with "${auth}"`),
  });
  expect(edge.children).toHaveLength(0);
}

/** A subscription or key row whose connection saved no secret is refused as a failed sign-in before any child starts. */
export async function noSavedSecretIsRefused(rootFor: RootFor, auth: AgentSdkAuth): Promise<void> {
  await using edge = physicalSdkScenario({ models: MODELS });
  await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn: edge.spawn, startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const connectionId = await savedConnection(root, builtinAgentSdkRow(auth).id, null);
  await expect(root.services.connection.verifyAuth({ signal: new AbortController().signal, principal, connectionId })).rejects.toMatchObject({
    kind: "auth_failed",
    retryable: false,
  });
  expect(edge.children).toHaveLength(0);
}

// A value planted under every pinned name, in the host env and in a preset's hatch alike.
const PLANTED_PIN = "child-credential-planted-pin";
// The hatch's positive control: knobs the child must still receive beside the pins. A context cap is left out, because
// the builder refuses one beside auto-compaction off.
const PLANTED_KNOBS = { ["MAX_THINKING_TOKENS"]: "4096", ["CLAUDE_AUTOCOMPACT_PCT_OVERRIDE"]: "70" } as const satisfies Partial<
  Record<(typeof CLAUDE_RUNTIME_ENV_KNOBS)[number], string>
>;
const PLANTED_ENV: Readonly<Record<string, string>> = Object.fromEntries(CLAUDE_CHILD_PINNED_ENV_KEYS.map((key) => [key, PLANTED_PIN]));

type ChildEnv = Readonly<Record<string, string | undefined>>;

/** What a pinned name reads in an API-key turn's child: the connection's own key under its one variable, nothing else. */
export function pinnedNameExpectation(name: string): string | undefined {
  return name === ANTHROPIC_API_KEY_ENV ? API_KEY_SECRET : undefined;
}

/** The knobs and host variable the child must still receive beside the pins. */
export const HATCH_CONTROLS: Readonly<Record<string, string>> = { ...PLANTED_KNOBS, ["HOME"]: HOST_HOME };

/**
 * One API-key chat turn whose host env and preset hatch both carry every credential, routing and host-credential name
 * the runtime reads, with the env the SDK was handed. The turn goes straight to the executor, the door a stored preset's
 * params reach after the preset parse, so the env builder judges the hatch on its own. Memoized, so a suite reads one
 * spawn's env once per name.
 */
export function presetHatchChildEnv(rootFor: RootFor, chatRequest: typeof toChatRequest): () => Promise<ChildEnv> {
  let captured: Promise<ChildEnv> | undefined;
  const capture = async (): Promise<ChildEnv> => {
    await using edge = physicalSdkScenario({ models: MODELS, frames: FINISHED_TURN_FRAMES });
    await using root = await rootFor({
      secretBoxKey: SECRET_BOX_TEST_KEY,
      sdkSpawn: edge.spawn,
      startJobs: false,
      hostEnv: { ...PLANTED_ENV, ["HOME"]: HOST_HOME },
    });
    const principal = await root.principalFor(root.ownerId);
    const row = builtinAgentSdkRow("apiKey");
    const key = await root.services.credentials.add({ principal, provider: row.id, key: API_KEY_SECRET });
    const connectionId = await savedConnection(root, row.id, key.id);
    const signal = new AbortController().signal;
    const { resolved } = await root.app.runtime.resolve({ signal, principal, task: "chat", connectionId, reach: "held" });
    const turn = await root.app.runtime.executor.runChatTurn(
      chatRequest({
        signal,
        connection: resolvedFor(resolved, "chat"),
        params: { advanced: { claudeEnv: { ...PLANTED_ENV, ...PLANTED_KNOBS } } },
        systemPrompt: { static: "", dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: "hello" }] }],
      }),
    );
    expect(turn.reply).toBe("hi");
    // A resolve may warm the catalog first; the turn's spawn is the one that carries the hatch's knobs.
    const turnEnvs = edge.environments.filter((env) => env["MAX_THINKING_TOKENS"] === PLANTED_KNOBS["MAX_THINKING_TOKENS"]);
    expect(turnEnvs).toHaveLength(1);
    return turnEnvs[0] ?? {};
  };
  return () => {
    captured ??= capture();
    return captured;
  };
}
