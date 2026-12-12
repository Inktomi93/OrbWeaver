// The live agent-sdk model-catalog fetch (the daemon's `supportedModels()` control-channel call), under ONE
// user's connection (the daemon authenticates with that user's token). Opens a held-open streaming query
// through the firewall so the daemon initializes and answers without a billed turn, then interrupts it in
// `finally` under its OWN short deadline. Normalizes the SDK's `ModelInfo[]` into the SDK-free `AgentSdkModel[]`.
// Also the `verifyAuth` diagnostic — ONE trivial prompt through the SAME firewall a real turn uses.

import type { AccountInfo, ApiKeySource, ModelInfo, Query } from "@anthropic-ai/claude-agent-sdk";
import type { AgentSdkAuth, AgentSdkModel } from "@orb/contracts/inference";
import { agentSdkModelSchema } from "@orb/contracts/inference";
import type { VerifyAuthAccount, VerifyAuthResult } from "@orb/contracts/providers";
import { AGENT_SDK_KEY_SOURCES, FIRST_PARTY_API_PROVIDER, verifyAuthAccountSchema } from "@orb/contracts/providers";
import { NO_PROVIDER_SECRETS, quotedText, resolvedScrubSet, scrubbedText } from "#backends/http";
import { decodeRows, reportSkipped, SKIP_REASONS_SHOWN } from "#backends/wire";
import type { DiagnosticRequestCommon, ProviderScrubSet, Scrubbed, ScrubbedText, ScrubbedVerifyAuth } from "#contract";
import { ownText, ProviderError } from "#contract";
import type { SpawnIdentity } from "#src/contract/runtime.ts";
import { DISCOVERY_STEP, DISCOVERY_TIMEOUT_MS, INTERRUPT_TIMEOUT_MS, stepTimedOutMessage, TEARDOWN_INCOMPLETE_MESSAGE, TEARDOWN_STEP } from "./catalog-copy.ts";
import type { AgentSdkDeps, AgentSdkLog, AgentSdkQueryLease } from "./contract.ts";
import { claudeChildCredential } from "./env.ts";
import { disciplineOptions } from "./translate.ts";
import { assertSdkMessageRead, isQueryAbort } from "./wire-read.ts";

const VERIFY_PROMPT = "Reply with exactly the two characters: ok";
const ACCOUNT_INFO_PROBE_TIMEOUT_MS = 2000;
const VERIFY_CANCELLED = "agent-sdk verification was cancelled";
export const DAEMON_LIST_LABEL = "agent-sdk models";

// The client reads a sign-in as healthy by these contract values, over strings it cannot type against the SDK. Typing them
// here, where the SDK's unions are visible, makes an SDK rename fail the typecheck instead of marking every healthy sign-in
// as one through another credential.
const FIRST_PARTY: AccountInfo["apiProvider"] = FIRST_PARTY_API_PROVIDER;
const EXPECTED_KEY_SOURCES: Readonly<Record<AgentSdkAuth, readonly ApiKeySource[]>> = AGENT_SDK_KEY_SOURCES;

// An empty async generator IS the held-open no-turn prompt.
async function* heldOpenPrompt(): AsyncGenerator<never> {
  await Promise.resolve();
  yield* [];
}

function withTimeout<T>(
  promise: Promise<T>,
  deps: AgentSdkDeps,
  ms: typeof DISCOVERY_TIMEOUT_MS | typeof INTERRUPT_TIMEOUT_MS,
  what: typeof DISCOVERY_STEP | typeof TEARDOWN_STEP,
): Promise<T> {
  let cancel: (() => void) | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    cancel = deps.scheduleTimeout(() => reject(new ProviderError({ kind: "server", retryable: true, message: ownText`${stepTimedOutMessage(what, ms)}` })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => cancel?.());
}

function normalize(info: ModelInfo): AgentSdkModel {
  return {
    alias: info.value,
    resolvedModel: info.resolvedModel ?? null,
    displayName: info.displayName,
    description: info.description,
    supportsEffort: info.supportsEffort ?? false,
    effortLevels: [...(info.supportedEffortLevels ?? [])],
    supportsAdaptiveThinking: info.supportsAdaptiveThinking ?? false,
  };
}

// The lease classifies and scrubs the failure: its projection holds this spawn's credential literals, and native exit
// text may carry a truncated one. Trusted provider classifications pass intact, and causes are reconstructed rather than
// retaining raw SDK objects.
function queryError(err: unknown, lease: AgentSdkQueryLease, operation: "model discovery" | "verification"): ProviderError {
  if (err instanceof ProviderError) {
    return err;
  }
  const safe = lease.safeErrorMessage(err);
  const failureClass = lease.failureClassOf(err);
  const message = failureClass.kind === "aborted" ? ownText`agent-sdk ${operation} was cancelled` : ownText`agent-sdk ${operation} failed: ${safe}`;
  return new ProviderError({ ...failureClass, message, cause: lease.safeCause(err) });
}

// The daemon's rows the catalog can read. The SDK's types describe what the daemon is meant to send, not what a given CLI
// version sends, so each row is read alone: a row it cannot read is named on the warn line and its neighbours list. A
// list with no readable row refuses whole, so nothing is held or stored for it.
function readableModels(normalized: readonly AgentSdkModel[], log: AgentSdkLog): AgentSdkModel[] {
  const { rows, skipped } = decodeRows(normalized, agentSdkModelSchema);
  if (rows.length === 0 && skipped.length > 0) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: scrubbedText(
        `agent-sdk model discovery: no model the runtime listed could be read — ${skipped.slice(0, SKIP_REASONS_SHOWN).join("; ")}`,
        NO_PROVIDER_SECRETS,
      ),
    });
  }
  reportSkipped({ warn: (message) => log.warn({}, message), secrets: NO_PROVIDER_SECRETS }, DAEMON_LIST_LABEL, normalized.length, skipped);
  return rows;
}

export async function fetchAgentSdkModels(connection: SpawnIdentity, deps: AgentSdkDeps, log: AgentSdkLog, signal: AbortSignal): Promise<AgentSdkModel[]> {
  await using lease = deps.execution.open(connection, { prompt: heldOpenPrompt(), options: disciplineOptions(deps.childEnv(connection), deps) }, signal);
  const stream = lease.query;
  try {
    const models = await withTimeout(stream.supportedModels(), deps, DISCOVERY_TIMEOUT_MS, DISCOVERY_STEP).catch(async (err: unknown) => {
      await lease[Symbol.asyncDispose]();
      throw queryError(err, lease, "model discovery");
    });
    return readableModels(models.map(normalize), log);
  } finally {
    // Billing cleanup for a turn that never started — best-effort AND BOUNDED; logged, never thrown.
    try {
      await withTimeout(stream.interrupt(), deps, INTERRUPT_TIMEOUT_MS, TEARDOWN_STEP);
    } catch (err) {
      log.warn({ err: lease.safeCause(err) }, TEARDOWN_INCOMPLETE_MESSAGE);
    }
  }
}

async function reduceVerifyStream(stream: Query): Promise<Pick<VerifyAuthResult, "apiKeySource" | "reply" | "ok" | "costUsd">> {
  let apiKeySource: string | undefined;
  let reply = "";
  let ok = false;
  let costUsd = 0;
  for await (const message of stream) {
    assertSdkMessageRead(message);
    if (message.type === "system" && message.subtype === "init") {
      apiKeySource = message.apiKeySource;
    } else if (message.type === "assistant") {
      for (const block of message.message.content) {
        if (block.type === "text") {
          reply += block.text;
        }
      }
    } else if (message.type === "result") {
      ok = !message.is_error;
      costUsd = message.total_cost_usd;
    }
  }
  return { apiKeySource, reply, ok, costUsd };
}

// Best-effort account-identity probe against the LIVE query handle, bounded; only an abort rejects. The runtime's
// refusal can quote the credential, so the logged text is the lease's scrubbed projection.
async function probeAccountInfo(
  query: Query,
  deps: AgentSdkDeps,
  safeErrorMessage: AgentSdkQueryLease["safeErrorMessage"],
): Promise<VerifyAuthAccount | undefined> {
  let cancel: (() => void) | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    cancel = deps.scheduleTimeout(() => resolve(undefined), ACCOUNT_INFO_PROBE_TIMEOUT_MS);
  });
  let account: VerifyAuthAccount | undefined;
  try {
    const info = await Promise.race([query.accountInfo(), timeout]);
    account = info !== undefined ? verifyAuthAccountSchema.parse(info) : undefined;
  } catch (error) {
    // An abort is the query ending and propagates. Everything else stays contained by design: the SDK exports only its
    // abort class, and a failed control call rejects with a plain Error, so no class exists to narrow to. Account
    // identity is an optional verify diagnostic outside the auth verdict, so the failure is logged and reads as none.
    if (isQueryAbort(error)) {
      throw error;
    }
    deps.log.warn({ err: safeErrorMessage(error) }, "agent-sdk: the account-identity probe failed; verify reports no account");
  } finally {
    cancel?.();
  }
  return account;
}

/** The sign-in verify: `maxTurns: 1`, no resume, no tools (the firewall base). */
export async function verifyAuth(req: DiagnosticRequestCommon, deps: AgentSdkDeps): Promise<ScrubbedVerifyAuth> {
  const { connection } = req;
  const expectedSources = EXPECTED_KEY_SOURCES[claudeChildCredential(connection).credential.auth];
  await using lease = deps.execution.open(
    connection,
    {
      prompt: VERIFY_PROMPT,
      options: {
        ...disciplineOptions(deps.childEnv(connection), deps),
        model: connection.model,
        maxTurns: 1,
      },
    },
    req.signal,
  );
  const stream = lease.query;
  let result: Awaited<ReturnType<typeof reduceVerifyStream>>;
  try {
    result = await reduceVerifyStream(stream);
  } catch (error) {
    await lease[Symbol.asyncDispose]();
    throw queryError(error, lease, "verification");
  }
  // A stream the abort ended stops short of its result: that is a cancelled verify, never a failed sign-in.
  if (lease.signal.aborted) {
    throw new ProviderError({ kind: "aborted", retryable: false, message: ownText`${VERIFY_CANCELLED}` });
  }
  const { apiKeySource, reply, ok, costUsd } = result;
  let account: VerifyAuthAccount | undefined;
  try {
    account = await probeAccountInfo(stream, deps, lease.safeErrorMessage);
  } catch (error) {
    throw queryError(error, lease, "verification");
  }
  // The canary the client's verdict reads: a probe that reached another backend, or used a credential other than the one
  // its row's `auth` names, did not run on this connection's sign-in.
  const throughOwnCredential =
    apiKeySource !== undefined &&
    expectedSources.some((source) => source === apiKeySource) &&
    (account?.apiProvider === undefined || account.apiProvider === FIRST_PARTY);
  // What the runtime answered is shown as it came, scrubbed of the connection's key: the reply and the account it names.
  const secrets = resolvedScrubSet(connection);
  const shownSource = apiKeySource === undefined ? undefined : quotedText(apiKeySource, secrets);
  const shownAccount = account === undefined ? undefined : scrubbedAccount(account, secrets);
  if (!throughOwnCredential) {
    deps.log.warn(
      { apiKeySource: shownSource, apiProvider: shownAccount?.apiProvider },
      "agent-sdk: the verify turn did not run on the connection's own credential",
    );
  }
  return {
    ok,
    reply: quotedText(reply.trim(), secrets),
    costUsd,
    ...(shownSource !== undefined ? { apiKeySource: shownSource } : {}),
    ...(shownAccount !== undefined ? { account: shownAccount } : {}),
  };
}

function scrubbedAccount(account: VerifyAuthAccount, secrets: ProviderScrubSet): Scrubbed<VerifyAuthAccount> {
  const shown = (value: string | undefined): ScrubbedText | undefined => (value === undefined ? undefined : quotedText(value, secrets));
  const email = shown(account.email);
  const organization = shown(account.organization);
  const subscriptionType = shown(account.subscriptionType);
  const apiProvider = shown(account.apiProvider);
  return {
    ...(email === undefined ? {} : { email }),
    ...(organization === undefined ? {} : { organization }),
    ...(subscriptionType === undefined ? {} : { subscriptionType }),
    ...(apiProvider === undefined ? {} : { apiProvider }),
  };
}
