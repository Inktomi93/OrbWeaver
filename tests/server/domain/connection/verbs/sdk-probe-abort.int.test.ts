// @subject packages/inference/src/backends/agent-sdk/catalog.ts
// A caller's abort during each agent-sdk probe ends the probe as a cancellation and ends the child the probe spawned: the
// model listing, the verify turn, and the verify's kind read while the shared catalog warm it waits on is held. The warm
// is shared, but its only waiter left, so nothing is left to wait on the child.
// Each child holds its probe until the parent ends it, and the case aborts only once the child reports the hold, so the
// abort lands inside that probe.
import { setTimeout } from "node:timers/promises";
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { hasExited, heldRootFor, savedConnection } from "./sdk-wire.fixtures.ts";
import { SDK_WIRE_HOLDS } from "./sdk-wire-hold.ts";

const CANCELLED = { kind: "aborted" } as const;
// The query's close ends the child within its own grace of about two seconds; a warm no abort ends would hold it until
// the 15 second discovery deadline, past this bound.
const CHILD_ENDS_WITHIN_MS = 8000;
// Past the close's grace: a child the first abort had ended would have exited by then.
const PAST_CLOSE_GRACE_MS = 4000;
// A probe ends on its caller's abort at once. One that still waits, as on a warm no abort reaches, fails here by
// assertion instead of by the test's own timeout.
const ABORT_ENDS_PROBE_WITHIN_MS = 5000;
const STILL_WAITING = "the probe still waits after its caller aborted";

/** A read of whether `pending` has settled, for a bounded poll. */
function settledRead(pending: Promise<unknown>): () => boolean {
  let settled = false;
  const settle = (): void => {
    settled = true;
  };
  void pending.then(settle, settle);
  return () => settled;
}

/** Abort `caller` and wait, within the bound, for `pending` to settle. */
async function abortEnds(caller: AbortController, pending: Promise<unknown>): Promise<void> {
  const settled = settledRead(pending);
  caller.abort();
  await expect.poll(settled, { timeout: ABORT_ENDS_PROBE_WITHIN_MS, message: STILL_WAITING }).toBe(true);
}

test("an abort while the model listing waits on the catalog ends the listing as cancelled", { tags: "slow" }, async () => {
  await using held = await heldRootFor(SDK_WIRE_HOLDS.catalog);
  const { root, arm, holding } = held;
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  arm();
  const caller = new AbortController();
  const listing = root.services.connection.catalogModels({ signal: caller.signal, principal, connectionId: connection.connectionId });
  const child = await holding;
  // Positive control: the child is alive and holding when the caller aborts.
  expect(hasExited(child)).toBe(false);
  await abortEnds(caller, listing);
  await expect(listing).rejects.toBeInstanceOf(ProviderError);
  await expect(listing).rejects.toMatchObject(CANCELLED);
  // The held child ends with the abort, before the root is disposed.
  // A listing asked while the ended warm's child is still closing asks the daemon again, never the ended warm.
  const before = held.spawned();
  const again = new AbortController();
  const relisting = root.services.connection.catalogModels({ signal: again.signal, principal, connectionId: connection.connectionId });
  await expect.poll(() => held.spawned()).toBe(before + 1);
  await expect.poll(() => hasExited(child), { timeout: CHILD_ENDS_WITHIN_MS }).toBe(true);
  await abortEnds(again, relisting);
  await expect(relisting).rejects.toMatchObject(CANCELLED);
});

test("each listing asks the daemon once its last answer has landed, never the warm that answered it", { tags: "slow" }, async () => {
  await using held = await heldRootFor(SDK_WIRE_HOLDS.catalog);
  const { root } = held;
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  const listed = (): Promise<unknown> =>
    root.services.connection.catalogModels({ signal: new AbortController().signal, principal, connectionId: connection.connectionId });

  const before = held.spawned();
  await expect(listed()).resolves.toMatchObject({ listed: true });
  await expect(listed()).resolves.toMatchObject({ listed: true });

  expect(held.spawned()).toBe(before + 2);
});

test("an abort while the verify turn is held ends the verify as cancelled", { tags: "slow" }, async () => {
  await using held = await heldRootFor(SDK_WIRE_HOLDS.turn);
  const { root, arm, holding } = held;
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  arm();
  const caller = new AbortController();
  const verified = root.services.connection.verifyAuth({ signal: caller.signal, principal, connectionId: connection.connectionId });
  const child = await holding;
  // Positive control: the child is alive and holding when the caller aborts.
  expect(hasExited(child)).toBe(false);
  await abortEnds(caller, verified);
  await expect(verified).rejects.toBeInstanceOf(ProviderError);
  await expect(verified).rejects.toMatchObject(CANCELLED);
  // The held child ends with the abort, before the root is disposed.
  await expect.poll(() => hasExited(child), { timeout: CHILD_ENDS_WITHIN_MS }).toBe(true);
});

test("an abort while the verify waits on a held catalog warm ends the verify as cancelled", { tags: "slow" }, async () => {
  await using held = await heldRootFor(SDK_WIRE_HOLDS.catalog);
  const { root, arm, holding } = held;
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  arm();
  const caller = new AbortController();
  const verified = root.services.connection.verifyAuth({ signal: caller.signal, principal, connectionId: connection.connectionId });
  const child = await holding;
  // Positive control: the child is alive and holding when the caller aborts.
  expect(hasExited(child)).toBe(false);
  await abortEnds(caller, verified);
  await expect(verified).rejects.toBeInstanceOf(ProviderError);
  await expect(verified).rejects.toMatchObject(CANCELLED);
  // The held child ends with the abort, before the root is disposed.
  await expect.poll(() => hasExited(child), { timeout: CHILD_ENDS_WITHIN_MS }).toBe(true);
});

test("one listing's abort leaves the shared catalog warm running for the other, whose abort then ends it", { tags: "slow" }, async () => {
  await using held = await heldRootFor(SDK_WIRE_HOLDS.catalog);
  const { root, arm, holding } = held;
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  arm();
  const leaving = new AbortController();
  const staying = new AbortController();
  const before = held.spawned();
  const left = root.services.connection.catalogModels({ signal: leaving.signal, principal, connectionId: connection.connectionId });
  const stayed = root.services.connection.catalogModels({ signal: staying.signal, principal, connectionId: connection.connectionId });
  const child = await holding;
  // Both listings wait on one spawn.
  expect(held.spawned()).toBe(before + 1);

  await abortEnds(leaving, left);
  await expect(left).rejects.toMatchObject(CANCELLED);
  await setTimeout(PAST_CLOSE_GRACE_MS);
  // The other listing still waits on this child, so it runs on.
  expect(hasExited(child)).toBe(false);

  await abortEnds(staying, stayed);
  await expect(stayed).rejects.toMatchObject(CANCELLED);
  await expect.poll(() => hasExited(child), { timeout: CHILD_ENDS_WITHIN_MS }).toBe(true);
});
