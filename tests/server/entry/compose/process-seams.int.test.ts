// @subject packages/server/src/entry/compose/services.ts
// The harness root's seeded nonce, not an ambient UUID, names the supervised work the composed graph starts.

import { readdir } from "node:fs/promises";
import { createCharacterSchema } from "@orb/contracts/character";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, CSRF_HEADER } from "@orb/contracts/identity";
import { importStartedSchema } from "@orb/contracts/import";
import { PORTABILITY_ROUTES } from "@orb/contracts/portability";
import { streamConnectInputSchema } from "@orb/contracts/stream";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";

// Every trace the ring still holds; the test filters to the names its own act started.
const TRACE_WINDOW = 10_000;
// The seeded `uuid` keeps its counter in the low 32 bits of a fixed v4 shape.
const SEEDED_UUID = "00000000-0000-4000-8000-0000([0-9a-f]{8})";
// A supervised name ends in `:<nonce>`.
const SEEDED_NONCE = new RegExp(`:${SEEDED_UUID}$`, "u");
const SEEDED_BUNDLE_TOKEN = new RegExp(`^import-bundle-${SEEDED_UUID}\\.zip$`, "u");
const HEX_RADIX = 16;
const BUNDLE_ROUTE = PORTABILITY_ROUTES.importBundle;

function traceIds(root: Pick<ServerTestHarness, "observability">): ReadonlySet<string> {
  return new Set(root.observability.traces(TRACE_WINDOW).map((entry) => entry.requestId));
}

/** The seeded counter behind each new supervised name under `prefix`; `null` marks a nonce of any other shape. */
function startedCounters(root: Pick<ServerTestHarness, "observability">, before: ReadonlySet<string>, prefix: string): readonly (number | null)[] {
  return [...traceIds(root)]
    .filter((requestId) => requestId.startsWith(prefix) && !before.has(requestId))
    .map((requestId) => {
      const counter = SEEDED_NONCE.exec(requestId)?.[1];
      return counter === undefined ? null : Number.parseInt(counter, HEX_RADIX);
    });
}

/** Whether a counter was minted by the harness ids inside the act's window `(after, through]`. */
function mintedWithin(after: number, through: number): (counter: number | null) => boolean {
  return (counter) => counter !== null && counter > after && counter <= through;
}

test("a domain event's bus dispatch and automation watcher name their supervised work with the root's seeded nonce", async ({ harness }) => {
  const before = traceIds(harness);
  const minted = harness.ids.snapshot();
  // Creating a card is a production write that raises `character.updated` on the domain bus.
  await harness.services.character.create({
    principal: await harness.principalFor(harness.ownerId),
    input: createCharacterSchema.parse({ handle: "seam-witness", name: "Seam witness", description: "Raises one domain event." }),
  });
  await harness.settleBackground();
  const inWindow = mintedWithin(minted, harness.ids.snapshot());
  for (const prefix of ["domain-event:character.updated:", "automation:domain:character.updated:"]) {
    const counters = startedCounters(harness, before, prefix);
    expect(counters.length, prefix).toBeGreaterThan(0);
    expect(
      nonEmpty(counters).filter((counter) => !inWindow(counter)),
      prefix,
    ).toEqual([]);
  }
});

test("a stream socket's room pump is supervised under the root's seeded nonce", async ({ harness, ownerCaller }) => {
  const room = (await ownerCaller.chat.startChat({ characterIds: [] })).chat;
  const { socketId } = streamConnectInputSchema.parse({ socketId: harness.ids.uuid() });
  const prefix = `stream-room:${socketId}:`;
  const before = traceIds(harness);
  const frames = (await ownerCaller.stream.connect({ socketId }))[Symbol.asyncIterator]();
  try {
    expect((await frames.next()).done).toBe(false);
    const minted = harness.ids.snapshot();
    await ownerCaller.stream.attach({ socketId, ref: { channel: "chat", chatId: room.id }, sinceSeq: null });
    await ownerCaller.stream.detach({ socketId, ref: { channel: "chat", chatId: room.id } });
    await expect.poll(() => startedCounters(harness, before, prefix)).toHaveLength(1);
    expect(nonEmpty(startedCounters(harness, before, prefix)).every(mintedWithin(minted, harness.ids.snapshot()))).toBe(true);
  } finally {
    await frames.return?.();
  }
});

test("a staged bundle upload is named with the root's seeded nonce", async () => {
  await using root = await createServerHarness({
    physicalPeer: () => "127.0.0.1",
    startJobs: false,
    env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" },
  });
  const minted = root.ids.snapshot();
  const response = await root.http.request(BUNDLE_ROUTE, { method: "POST", headers: { [CSRF_HEADER]: "1" }, body: new Uint8Array([1]) });
  expect(response.status).toBe(202);
  const { workloadId } = importStartedSchema.parse(await response.json());
  const workload = await root.services.workloads.get({ id: workloadId, caller: await root.principalFor(root.ownerId) });
  if (workload.kind !== "import-bundle" || workload.poison) {
    throw new Error("the bundle upload left no typed import-bundle workload");
  }
  const counter = SEEDED_BUNDLE_TOKEN.exec(workload.params.token)?.[1];
  expect(mintedWithin(minted, root.ids.snapshot())(counter === undefined ? null : Number.parseInt(counter, HEX_RADIX))).toBe(true);
  expect(await readdir(root.stagedImportsOf(root.ownerId))).toEqual([workload.params.token]);
});
