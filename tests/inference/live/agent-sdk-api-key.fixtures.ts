// The API-key agent-sdk row against the live service through the real bundled runtime (D372): the product's sign-in check
// and one chat turn on the runtime's cheapest Claude model. The shipped and the rebuilt package each run it under their own
// root and request builder. It skips naming the key it looked for when none is set, and skips as "key unusable" when the
// runtime rejects the key, so a dead key never reads as a product failure. It spends a fraction of a cent.
import { declaredCapabilitySchema } from "@orb/contracts/inference";
import { ANTHROPIC_API_KEY_ENV } from "@orb/contracts/preset";
import type { ChatHistoryMessage, ProviderErrorKind, toChatRequest } from "@orb/inference";
import { builtinAgentSdkRow } from "@orb/testkit/iso";
import { expect } from "@orb/testkit/node";
import type { ServerHarnessOptions, ServerTestHarness } from "@orb/testkit/node/composed";
import { ownedTempDir, resolvedFor, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { keyFromNames, keyNamesOf, noKeyReason } from "./live-key.fixtures.ts";

// The runtime's alias for its cheapest model.
const MODEL = "haiku";
const AUTH_FAILED: ProviderErrorKind = "auth_failed";

export const LIVE_AGENT_SDK_TIMEOUT_MS = 120_000;

type Skip = (note?: string) => never;

/** The model a live turn runs on and the history it answers. */
export interface LiveAsk {
  readonly model: string;
  readonly history: ChatHistoryMessage[];
  /** Sign in with the vendor-check key ahead of the product key, as cache:check's agent-sdk route does. */
  readonly probeKeyFirst?: boolean;
}

const SIGN_IN_ASK: LiveAsk = { model: MODEL, history: [{ role: "user", content: [{ type: "text", text: "Reply with the single word OK." }] }] };

/** One live sign-in check and one chat turn on an API-key agent-sdk connection, under `rootFor`'s runtime; returns the
 *  turn's reply. */
export async function liveApiKeyTurn(
  rootFor: (options: ServerHarnessOptions) => Promise<ServerTestHarness>,
  chatRequest: typeof toChatRequest,
  skip: Skip,
  ask: LiveAsk = SIGN_IN_ASK,
): Promise<string> {
  const keyNames = keyNamesOf("anthropic", ask.probeKeyFirst === true);
  const key = keyFromNames(keyNames);
  if (key === null) {
    return skip(noKeyReason("Anthropic", keyNames));
  }
  // The runtime needs a home; a fresh one keeps the operator's own Claude state out of the child.
  await using lifetime = new AsyncDisposableStack();
  const home = await ownedTempDir(lifetime, "orb-live-agent-sdk-home-");
  {
    // An empty native block runs the SDK's own query and spawn: the real bundled runtime, nothing scripted.
    await using root = await rootFor({ secretBoxKey: SECRET_BOX_TEST_KEY, sdkNative: {}, startJobs: false, hostEnv: { ["HOME"]: home } });
    const principal = await root.principalFor(root.ownerId);
    const row = builtinAgentSdkRow("apiKey");
    const credential = await root.services.credentials.add({ principal, provider: row.id, key });
    const connection = await root.services.connection.create({
      principal,
      providerId: row.id,
      credentialId: credential.id,
      baseUrl: null,
      model: ask.model,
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
      reach: "held",
    });
    const turn = await root.app.runtime.executor.runChatTurn(
      chatRequest({
        signal: new AbortController().signal,
        connection: resolvedFor(resolved, "chat"),
        params: {},
        systemPrompt: { static: "", dynamic: "" },
        history: ask.history,
      }),
    );
    expect(turn.reply.trim().length).toBeGreaterThan(0);
    expect(turn.usage.tokensOut).toBeGreaterThan(0);
    return turn.reply;
  }
}
