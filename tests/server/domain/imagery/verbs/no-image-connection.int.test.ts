// @subject packages/server/src/domain/imagery/verbs/generate-picture.ts
// A captioned picture request from a host with no image connection refuses before the paid caption call: the wire sees
// no request and the host's spend stays where it was. The same request with the connection bound spends first, so
// the refusal is not a fixture that never reached the caption.

import { ownFunderOf } from "@orb/contracts/identity";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makeAssetBytes } from "@orb/testkit/node/composed";
import { CAPTION, CAPTION_MODE, physicalExecution, policyRoom } from "./imagery-policy-room.fixtures.ts";

test("a captioned picture with no image connection refuses before any paid call", async () => {
  using wire = physicalExecution([CAPTION]);
  await using root = await createServerHarness({ startJobs: false, providerFetch: wire.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await policyRoom(root);
  wire.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const spend = async (): Promise<number | null | undefined> => (await root.services.stats.overview(room.host.userId))?.costUsd;
  const request = (): ReturnType<ServerTestHarness["services"]["imagery"]["generatePicture"]> =>
    root.services.imagery.generatePicture({
      automationDepth: 0,
      signal: new AbortController().signal,
      caller: room.host,
      mode: CAPTION_MODE,
      subjectCharacterId: room.character.id,
      reuse: "never",
      funder: ownFunderOf(room.host),
    });

  expect((await request()).images).toHaveLength(1);
  const requestsBefore = wire.requests.length;
  const spentBefore = await spend();
  expect(requestsBefore).toBeGreaterThan(1);
  expect(spentBefore).toBeGreaterThan(0);

  await root.services.connection.setBinding({ principal: room.host, task: "generateImage", connectionId: null });
  await expect(request()).rejects.toMatchObject({ name: "ImageryNotConfiguredError" });
  expect(wire.requests).toHaveLength(requestsBefore);
  expect(await spend()).toBe(spentBefore);
});
