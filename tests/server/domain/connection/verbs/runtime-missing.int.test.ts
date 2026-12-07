// A host without the bundled Claude runtime is a production state: the agent-sdk wire is never built, so its row reads
// `runtime-missing`, its draft model list refuses by name, and a turn that reaches the dispatcher is refused there. Each
// outcome sits beside the same read on a host that has the runtime, so a refusal that came from a mis-wired root fails
// the control instead.
// @subject packages/inference/src/resolve/availability.ts
// @subject packages/inference/src/catalog/listing.ts
// @subject packages/inference/src/backends/dispatch.ts
// @subject packages/inference/src/roles/runtime-reads.ts
import type { Principal } from "@orb/contracts/identity";
import type { ProviderAvailability } from "@orb/contracts/inference";
import { declaredCapabilitySchema } from "@orb/contracts/inference";
import { ProviderError, toChatRequest } from "@orb/inference";
import type { UserConnectionId, UserCredentialId } from "@orb/kit/ids";
import { builtinAgentSdkRow } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import { unwiredWireMessage } from "#inference/backends/dispatch-copy.ts";
import { runtimeAbsentReason } from "#inference/backends/wire/list-copy.ts";
import { MODEL, resolvedForChat, rootFor, SDK_TOKEN } from "./sdk-wire.fixtures.ts";

type Root = Awaited<ReturnType<typeof createServerHarness>>;

const SDK_ROW = builtinAgentSdkRow("oauthToken");
const SDK_PROVIDER = SDK_ROW.id;

// The same account on either host: a saved credential and a saved connection on the subscription provider.
async function savedAgentSdkConnection(
  root: Root,
): Promise<{ readonly principal: Principal; readonly credentialId: UserCredentialId; readonly connectionId: UserConnectionId }> {
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: SDK_PROVIDER, key: SDK_TOKEN });
  const connection = await root.services.connection.create({
    principal,
    providerId: SDK_PROVIDER,
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    allowBackground: true,
    declared: declaredCapabilitySchema.parse({ kind: "generation", generation: { input: ["text"] } }),
  });
  return { principal, credentialId: credential.id, connectionId: connection.id };
}

function rowFor(rows: readonly ProviderAvailability[], providerId: string): ProviderAvailability | undefined {
  return rows.find((row) => row.provider.id === providerId);
}

test("the provider picker lists the agent-sdk row as runtime-missing on a host without the runtime, and available on one with it", {
  tags: "slow",
}, async () => {
  await using without = await createServerHarness({ claudeExecutable: null, secretBoxKey: SECRET_BOX_TEST_KEY });
  const absent = rowFor(without.app.runtime.providers.available(await without.principalFor(without.ownerId)), SDK_PROVIDER);
  expect(absent).toMatchObject({ available: false, cause: "runtime-missing" });

  await using withRuntime = await rootFor("valid");
  const present = rowFor(withRuntime.app.runtime.providers.available(await withRuntime.principalFor(withRuntime.ownerId)), SDK_PROVIDER);
  expect(present).toMatchObject({ available: true });
});

test("a saved agent-sdk row reads runtime-missing on a host without the runtime, and available on one with it", { tags: "slow" }, async () => {
  await using without = await createServerHarness({ claudeExecutable: null, secretBoxKey: SECRET_BOX_TEST_KEY });
  const saved = await savedAgentSdkConnection(without);
  const verdict = await without.app.runtime.availability({
    signal: new AbortController().signal,
    principal: saved.principal,
    connectionId: saved.connectionId,
    task: "chat",
    reach: "held",
  });
  expect(verdict).toEqual({ available: false, cause: "runtime-missing" });

  await using withRuntime = await rootFor("valid");
  const control = await savedAgentSdkConnection(withRuntime);
  expect(
    await withRuntime.app.runtime.availability({
      signal: new AbortController().signal,
      principal: control.principal,
      connectionId: control.connectionId,
      task: "chat",
      reach: "held",
    }),
  ).toEqual({ available: true });
});

test("the daemon's model list refuses by name on a host without the runtime, and lists on one with it", { tags: "slow" }, async () => {
  await using without = await createServerHarness({ claudeExecutable: null, secretBoxKey: SECRET_BOX_TEST_KEY });
  const saved = await savedAgentSdkConnection(without);
  const refused = await without.services.connection.draftCatalogModels({
    principal: saved.principal,
    providerId: SDK_PROVIDER,
    credentialId: saved.credentialId,
    signal: new AbortController().signal,
  });
  expect(refused).toMatchObject({ listed: false, reason: runtimeAbsentReason(SDK_ROW.label) });

  await using withRuntime = await rootFor("valid");
  const control = await savedAgentSdkConnection(withRuntime);
  const listed = await withRuntime.services.connection.draftCatalogModels({
    principal: control.principal,
    providerId: SDK_PROVIDER,
    credentialId: control.credentialId,
    signal: new AbortController().signal,
  });
  expect(listed).toMatchObject({ listed: true });
});

test("a turn on an agent-sdk row is refused at the dispatcher when the host has no runtime, and answers when it has one", { tags: "slow" }, async () => {
  await using without = await createServerHarness({ claudeExecutable: null, secretBoxKey: SECRET_BOX_TEST_KEY });
  const saved = await savedAgentSdkConnection(without);
  const resolved = await resolvedForChat(without, saved.principal, saved.connectionId);
  const turn = (root: Root, connection: typeof resolved): Promise<unknown> =>
    root.app.runtime.executor.runChatTurn(
      toChatRequest({
        signal: new AbortController().signal,
        connection,
        params: {},
        systemPrompt: { static: "", dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: "is the runtime here" }] }],
      }),
    );
  const refusal = await turn(without, resolved).then(
    () => null,
    (error: unknown) => error,
  );
  expect(refusal).toBeInstanceOf(ProviderError);
  expect(refusal).toMatchObject({ kind: "invalid", retryable: false, message: unwiredWireMessage("agent-sdk", "chat") });

  await using withRuntime = await rootFor("valid");
  const control = await savedAgentSdkConnection(withRuntime);
  const answered = await turn(withRuntime, await resolvedForChat(withRuntime, control.principal, control.connectionId));
  expect(answered).toMatchObject({ reply: "native wire reply" });
});
