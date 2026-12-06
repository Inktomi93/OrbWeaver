// A harness whose native SDK stand-in answers from a scripted wire, with its saved connection.

import type { AgentSdkAuth } from "@orb/contracts/inference";
import { declaredCapabilitySchema } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { builtinAgentSdkRow } from "@orb/testkit/iso";
import { createServerHarness, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { createSdkProcessSpawner } from "@orb/testkit/node/helpers";
import type { SdkWireHold } from "./sdk-wire-hold.ts";
import { SDK_WIRE_HOLD_MARK } from "./sdk-wire-hold.ts";

export const MODEL = "sdk-wire-model";
export const SDK_TOKEN = "controlled-wire-oauth-token";

/** A root whose SDK child answers as `mode` says; `logLevel` widens what the root logs for a case that reads a warn line. */
export async function rootFor(mode: string, logLevel: "error" | "warn" = "error"): Promise<Awaited<ReturnType<typeof createServerHarness>>> {
  const execute = createSdkProcessSpawner(new URL("./sdk-wire-child.ts", import.meta.url), [mode, MODEL, SDK_TOKEN]);
  return await createServerHarness({ logLevel, secretBoxKey: SECRET_BOX_TEST_KEY, sdkSpawn: execute });
}

/** A root whose wire child answers in full until the case arms the hold; every spawn after `arm` holds one probe, and
 *  `holding` settles once a held child reports that it holds. Saving the connection spawns too, so it runs unarmed. */
export async function heldRootFor(mode: SdkWireHold): Promise<{
  readonly root: Awaited<ReturnType<typeof createServerHarness>>;
  readonly arm: () => void;
  readonly holding: Promise<void>;
}> {
  const answering = createSdkProcessSpawner(new URL("./sdk-wire-child.ts", import.meta.url), ["valid", MODEL, SDK_TOKEN]);
  const held = createSdkProcessSpawner(new URL("./sdk-wire-child.ts", import.meta.url), [mode, MODEL, SDK_TOKEN]);
  const { promise: holding, resolve } = Promise.withResolvers<void>();
  let armed = false;
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createServerHarness({
      logLevel: "error",
      secretBoxKey: SECRET_BOX_TEST_KEY,
      sdkSpawn: (options) => {
        if (!armed) {
          return answering(options);
        }
        const child = held(options);
        child.stderr.on("data", (chunk: Buffer) => {
          if (chunk.toString().includes(`${SDK_WIRE_HOLD_MARK}${mode}`)) {
            resolve();
          }
        });
        return child;
      },
    }),
  );
  construction.move();
  return {
    root,
    arm: (): void => {
      armed = true;
    },
    holding,
  };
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
    reach: "held",
  });
  await root.settleBackground();
  return { ...resolved, task: "chat" };
}
