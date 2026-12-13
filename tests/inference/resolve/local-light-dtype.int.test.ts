// The built-in encoder's deployment dtype is execution truth: a connection that declares nothing inherits it, one that
// declares the same dtype resolves, and one that declares another is refused before a vector tagged with a space the
// encoder does not produce can be written. The availability read names that refusal as the row's own unmet requirement,
// so one such row never fails a readout that lists every task, while a binding reader keeps it a fault.
// @subject packages/inference/src/resolve/resolve-task.ts
import type { Capability } from "@orb/contracts/inference";
import { LOCAL_LIGHT_EMBED_DTYPE_DEFAULT } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const ENCODER = "jinaai/jina-clip-v2";
// The deployment default when no dtype is configured.
const SERVED_DTYPE = LOCAL_LIGHT_EMBED_DTYPE_DEFAULT;

function encoder(dtype: string | undefined): Capability {
  return {
    kind: "embedding",
    embedding: {
      dims: 1024,
      maxInputTokens: 8192,
      mrl: false,
      instructionAware: false,
      input: ["text"],
      output: ["vector"],
      ...(dtype === undefined ? {} : { dtype }),
    },
  };
}

test("a built-in encoder declaring the served dtype or none resolves at it, and one declaring another dtype is refused by name", async () => {
  await using root = await createRuntimeRoot();
  const inherited = await wireConnection(root, { task: "embed", providerId: "local-light", model: ENCODER, capability: encoder(undefined) });
  expect(inherited.capability).toMatchObject({ kind: "embedding", embedding: { dtype: SERVED_DTYPE } });
  const declared = await wireConnection(root, { task: "embed", providerId: "local-light", model: ENCODER, capability: encoder(SERVED_DTYPE) });
  expect(declared.capability).toMatchObject({ kind: "embedding", embedding: { dtype: SERVED_DTYPE } });
  await expect(wireConnection(root, { task: "embed", providerId: "local-light", model: ENCODER, capability: encoder("fp32") })).rejects.toMatchObject({
    kind: "invalid",
    retryable: false,
    message: 'local-light embedding dtype "fp32" is not served by this deployment (served dtype: "q8")',
  });
});

test("a built-in encoder row declaring a dtype the deployment does not serve reads as that row's unmet requirement, never a failed read", async () => {
  await using root = await createRuntimeRoot();
  const principal = await root.requestPrincipalFor(root.ownerId);
  const signal = new AbortController().signal;
  const verdict = async (connectionId: UserConnectionId): Promise<unknown> =>
    await root.app.runtime.availability({ signal, principal, task: "embed", connectionId, reach: "held" });
  const served = await wireConnection(root, { task: "embed", providerId: "local-light", model: ENCODER, capability: encoder(SERVED_DTYPE) });
  expect(await verdict(served.connectionId)).toEqual({ available: true });

  const before = new Set((await root.services.connection.list({ principal })).map((row) => row.id));
  await expect(wireConnection(root, { task: "embed", providerId: "local-light", model: ENCODER, capability: encoder("fp32") })).rejects.toMatchObject({
    kind: "invalid",
  });
  const [mismatched, ...others] = (await root.services.connection.list({ principal })).filter((row) => !before.has(row.id));
  expect(others).toEqual([]);
  const mismatchedId = present(mismatched).id;
  expect(await verdict(mismatchedId)).toEqual({ available: false, cause: "requirement-unmet" });

  // A binding reader keeps the dtype a fault: binding the embed role onto that row is refused, never read as an unbound
  // role that only needs a rebuild. The control: the same bind onto the served row is no refusal.
  const bindPreview = async (connectionId: UserConnectionId): Promise<unknown> =>
    (await root.services.connection.previewEmbedSpaceChange({ principal, change: { kind: "bind", task: "embed", connectionId }, signal })).refusal;
  expect(await bindPreview(mismatchedId)).toMatchObject({ kind: "unreachable" });
  expect(await bindPreview(served.connectionId)).toBeNull();
});
