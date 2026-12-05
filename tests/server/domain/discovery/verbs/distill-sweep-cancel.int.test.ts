// @subject packages/server/src/domain/discovery/verbs/distill.ts
// A cancel that lands while a card's distill retry is in flight ends the pass at that wave: the abort is not that card's
// failure, so the wave never completes and the pass reports no progress after the cancel.

import { createCharacterSchema } from "@orb/contracts/character";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { DISTILL, executeAdmitted, fundedOwner, heldRetryWire } from "../../workloads/funding.fixtures.ts";

const HELD_CARD = "A lamplighter whose distill retry never answers.";
const DISTILLED_CARD = "A tidewright who mends the harbour bells.";

test("a workload cancel during a held distill retry ends the pass cancelled, with no wave progress", async () => {
  const wire = heldRetryWire();
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const owner = await root.principalFor(root.ownerId);
  await fundedOwner(root, owner);
  const create = async (handle: string, description: string): ReturnType<typeof root.services.character.create> =>
    await root.services.character.create({ principal: owner, input: createCharacterSchema.parse({ handle, name: handle, description }) });
  await create("lamplighter", HELD_CARD);
  await create("tidewright", DISTILLED_CARD);
  await root.settleBackground();
  const retryHeld = wire.arm(HELD_CARD);

  const pass = await root.services.workloads.start({ caller: owner, ownerId: null, mode: "singular", input: DISTILL });
  const running = executeAdmitted(root, pass.id);
  const progress = (id: typeof pass.id): readonly unknown[] =>
    root.app.liveBuses.workloads.getRecentWorkloadEvents(id).filter((event) => event.type === "progress");
  await retryHeld;
  const beforeCancel = progress(pass.id);
  expect(beforeCancel.length).toBeGreaterThan(0);
  await root.services.workloads.cancel({ caller: owner, id: pass.id });
  await running;
  expect(await root.services.workloads.get({ caller: owner, id: pass.id })).toMatchObject({ status: "cancelled", result: null });
  expect(progress(pass.id)).toEqual(beforeCancel);

  // Control: the same cards distill once nothing is held, and that pass reports its wave after its opening line.
  const again = await root.services.workloads.start({ caller: owner, ownerId: null, mode: "singular", input: DISTILL });
  await executeAdmitted(root, again.id);
  expect(await root.services.workloads.get({ caller: owner, id: again.id })).toMatchObject({ status: "succeeded", result: { scanned: 2, written: 2 } });
  expect(progress(again.id).length).toBeGreaterThan(beforeCancel.length);
});
