// A harness whose native SDK stand-in answers from a scripted wire, with its saved connection.

import type { AgentSdkAuth } from "@orb/contracts/inference";
import { declaredCapabilitySchema } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { builtinAgentSdkRow } from "@orb/testkit/iso";
import { createServerHarness, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { createSdkProcessSpawner } from "@orb/testkit/node/helpers";

export const MODEL = "sdk-wire-model";
export const SDK_TOKEN = "controlled-wire-oauth-token";

/** A root whose SDK child answers as `mode` says; `logLevel` widens what the root logs for a case that reads a warn line. */
export async function rootFor(mode: string, logLevel: "error" | "warn" = "error"): Promise<Awaited<ReturnType<typeof createServerHarness>>> {
  const execute = createSdkProcessSpawner(new URL("./sdk-wire-child.ts", import.meta.url), [mode, MODEL, SDK_TOKEN]);
  return await createServerHarness({ logLevel, secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn: execute });
}

export async function savedConnection(root: Awaited<ReturnType<typeof createServerHarness>>, auth: AgentSdkAuth = "oauthToken"): Promise<Resolved<"chat">> {
  const principal = await root.principalFor(root.ownerId);
  const providerId = builtinAgentSdkRow(auth).id;
  const credential = await root.services.credentials.add({ principal, provider: providerId, key: SDK_TOKEN });
  const connection = await root.services.connection.create({
    principal,
    providerId,
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    allowBackground: true,
    declared: declaredCapabilitySchema.parse({ kind: "generation", generation: { input: ["text", "image"] } }),
  });
  const { resolved } = await root.app.runtime.resolve({
    signal: new AbortController().signal,
    task: "chat",
    connectionId: connection.id,
    principal,
    cachedFacts: true,
  });
  await root.settleBackground();
  return { ...resolved, task: "chat" };
}
