// @subject packages/inference/src/backends/agent-sdk/catalog.ts
// A caller's abort during each agent-sdk probe ends the probe as a cancellation: the model listing, the verify turn, and
// the verify's kind read while the shared catalog warm it waits on is held.
// Each child holds its probe until the parent ends it, and the case aborts only once the child reports the hold, so the
// abort lands inside that probe.
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { heldRootFor, savedConnection } from "./sdk-wire.fixtures.ts";
import { SDK_WIRE_HOLDS } from "./sdk-wire-hold.ts";

const CANCELLED = { kind: "aborted" } as const;

test("an abort while the model listing waits on the catalog ends the listing as cancelled", { tags: "slow" }, async () => {
  const { root: harness, arm, holding } = await heldRootFor(SDK_WIRE_HOLDS.catalog);
  await using root = harness;
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  arm();
  const caller = new AbortController();
  const listing = root.services.connection.catalogModels({ signal: caller.signal, principal, connectionId: connection.connectionId });
  await holding;
  caller.abort();
  await expect(listing).rejects.toBeInstanceOf(ProviderError);
  await expect(listing).rejects.toMatchObject(CANCELLED);
});

test("an abort while the verify turn is held ends the verify as cancelled", { tags: "slow" }, async () => {
  const { root: harness, arm, holding } = await heldRootFor(SDK_WIRE_HOLDS.turn);
  await using root = harness;
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  arm();
  const caller = new AbortController();
  const verified = root.services.connection.verifyAuth({ signal: caller.signal, principal, connectionId: connection.connectionId });
  await holding;
  caller.abort();
  await expect(verified).rejects.toBeInstanceOf(ProviderError);
  await expect(verified).rejects.toMatchObject(CANCELLED);
});

test("an abort while the verify waits on a held catalog warm ends the verify as cancelled", { tags: "slow" }, async () => {
  const { root: harness, arm, holding } = await heldRootFor(SDK_WIRE_HOLDS.catalog);
  await using root = harness;
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  arm();
  const caller = new AbortController();
  const verified = root.services.connection.verifyAuth({ signal: caller.signal, principal, connectionId: connection.connectionId });
  await holding;
  caller.abort();
  await expect(verified).rejects.toBeInstanceOf(ProviderError);
  await expect(verified).rejects.toMatchObject(CANCELLED);
});
