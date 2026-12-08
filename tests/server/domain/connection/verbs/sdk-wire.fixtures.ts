// A harness whose native SDK stand-in answers from a scripted wire, with its saved connection.

import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import type { Principal } from "@orb/contracts/identity";
import type { AgentSdkAuth } from "@orb/contracts/inference";
import { declaredCapabilitySchema } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { builtinAgentSdkRow } from "@orb/testkit/iso";
import { createServerHarness, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { createSdkProcessSpawner, resolvedFor } from "@orb/testkit/node/helpers";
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
 *  `holding` settles with the first held child once it reports that it holds. Saving the connection spawns too, so it
 *  runs unarmed. `spawned` counts every child the root started, held or answering. Disposing it disposes the root,
 *  then ends any held child the root left running, so no case leaks one. */
export async function heldRootFor(mode: SdkWireHold): Promise<
  AsyncDisposable & {
    readonly root: Awaited<ReturnType<typeof createServerHarness>>;
    readonly arm: () => void;
    readonly holding: Promise<ChildProcessWithoutNullStreams>;
    readonly spawned: () => number;
  }
> {
  const answering = createSdkProcessSpawner(new URL("./sdk-wire-child.ts", import.meta.url), ["valid", MODEL, SDK_TOKEN]);
  const held = createSdkProcessSpawner(new URL("./sdk-wire-child.ts", import.meta.url), [mode, MODEL, SDK_TOKEN]);
  const { promise: holding, resolve } = Promise.withResolvers<ChildProcessWithoutNullStreams>();
  const children = new Set<ChildProcessWithoutNullStreams>();
  let armed = false;
  let spawned = 0;
  await using construction = new AsyncDisposableStack();
  construction.defer(async () => {
    await Promise.all([...children].map(ended));
  });
  const root = construction.use(
    await createServerHarness({
      logLevel: "error",
      secretBoxKey: SECRET_BOX_TEST_KEY,
      sdkSpawn: (options) => {
        spawned += 1;
        if (!armed) {
          return answering(options);
        }
        const child = held(options);
        children.add(child);
        child.stderr.on("data", (chunk: Buffer) => {
          if (chunk.toString().includes(`${SDK_WIRE_HOLD_MARK}${mode}`)) {
            resolve(child);
          }
        });
        return child;
      },
    }),
  );
  const owned = construction.move();
  return {
    root,
    arm: (): void => {
      armed = true;
    },
    holding,
    spawned: (): number => spawned,
    [Symbol.asyncDispose]: (): Promise<void> => owned.disposeAsync(),
  };
}

/** Whether a child has exited. */
export function hasExited(child: ChildProcessWithoutNullStreams): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

// End a child the root left running and wait for its exit, so it never outlives the case.
async function ended(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (hasExited(child)) {
    return;
  }
  const exited = once(child, "exit");
  child.kill();
  await exited;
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
  return await resolvedForChat(root, principal, connection.id);
}

/** The connection as a chat turn resolves it, once the background work its creation started has settled. */
export async function resolvedForChat(
  root: Awaited<ReturnType<typeof createServerHarness>>,
  principal: Principal,
  connectionId: UserConnectionId,
): Promise<Resolved<"chat">> {
  const { resolved } = await root.app.runtime.resolve({
    signal: new AbortController().signal,
    task: "chat",
    connectionId,
    principal,
    reach: "held",
  });
  await root.settleBackground();
  return resolvedFor(resolved, "chat");
}
