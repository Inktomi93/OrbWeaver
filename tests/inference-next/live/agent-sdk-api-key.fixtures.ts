// The API-key agent-sdk row against the live service through the real bundled runtime (D372): the product's sign-in check
// and one chat turn on the runtime's cheapest Claude model. The shipped and the rebuilt package each run it under their own
// root and request builder. It skips naming the key it looked for when none is set, and skips as "key unusable" when the
// runtime rejects the key, so a dead key never reads as a product failure. It spends a fraction of a cent.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { declaredCapabilitySchema } from "@orb/contracts/inference";
import { ANTHROPIC_API_KEY_ENV } from "@orb/contracts/preset";
import type { ProviderErrorKind, toChatRequest } from "@orb/inference-next";
import { builtinAgentSdkRow } from "@orb/testkit/iso";
import { expect } from "@orb/testkit/node";
import type { ServerHarnessOptions, ServerTestHarness } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { operatorKey, PROVIDER_KEY_NAMES_BY_PROVIDER, readMainEnv } from "@orb/tooling/floor/process/operator-keys";

// The operator's Anthropic key, read through the one reader that never prints a value.
const KEY_NAMES = PROVIDER_KEY_NAMES_BY_PROVIDER.anthropic;
const KEY = KEY_NAMES.map((name) => operatorKey(name, readMainEnv())).find((key) => key !== null) ?? null;
const NO_KEY_REASON = `no Anthropic key: ${KEY_NAMES.join(" and ")} are set in neither the environment nor the main checkout's env file`;
// The runtime's alias for its cheapest model.
const MODEL = "haiku";
const AUTH_FAILED: ProviderErrorKind = "auth_failed";

export const LIVE_AGENT_SDK_TIMEOUT_MS = 120_000;

type Skip = (note?: string) => never;

/** One live sign-in check and one chat turn on an API-key agent-sdk connection, under `rootFor`'s runtime. */
export async function liveApiKeyTurn(
  rootFor: (options: ServerHarnessOptions) => Promise<ServerTestHarness>,
  chatRequest: typeof toChatRequest,
  skip: Skip,
): Promise<void> {
  if (KEY === null) {
    return skip(NO_KEY_REASON);
  }
  // The runtime needs a home; a fresh one keeps the operator's own Claude state out of the child.
  const home = await mkdtemp(join(tmpdir(), "orb-live-agent-sdk-home-"));
  try {
    // An empty native block runs the SDK's own query and spawn: the real bundled runtime, nothing scripted.
    await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkNative: {}, startJobs: false, hostEnv: { ["HOME"]: home } });
    const principal = await root.principalFor(root.ownerId);
    const row = builtinAgentSdkRow("apiKey");
    const credential = await root.services.credentials.add({ principal, provider: row.id, key: KEY });
    const connection = await root.services.connection.create({
      principal,
      providerId: row.id,
      credentialId: credential.id,
      baseUrl: null,
      model: MODEL,
      allowBackground: true,
      declared: declaredCapabilitySchema.parse({ kind: "generation", generation: { input: ["text"] } }),
    });
    const verified = await root.services.connection
      .verifyAuth({ signal: new AbortController().signal, principal, connectionId: connection.id })
      .catch((error: unknown) => {
        // Each runtime throws its own package's error class, so the verdict is read by its kind.
        if (typeof error === "object" && error !== null && "kind" in error && error.kind === AUTH_FAILED) {
          return skip("Anthropic key unusable: the runtime rejected it");
        }
        throw error;
      });
    expect(verified).toMatchObject({ ok: true, apiKeySource: ANTHROPIC_API_KEY_ENV });
    expect(verified.costUsd).toBeGreaterThan(0);

    const { resolved } = await root.app.runtime.resolve({
      signal: new AbortController().signal,
      principal,
      task: "chat",
      connectionId: connection.id,
      cachedFacts: true,
    });
    const turn = await root.app.runtime.executor.runChatTurn(
      chatRequest({
        signal: new AbortController().signal,
        connection: { ...resolved, task: "chat" },
        params: {},
        systemPrompt: { static: "", dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: "Reply with the single word OK." }] }],
      }),
    );
    expect(turn.reply.trim().length).toBeGreaterThan(0);
    expect(turn.usage.tokensOut).toBeGreaterThan(0);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}
