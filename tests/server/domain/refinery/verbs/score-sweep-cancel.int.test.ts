// @subject packages/server/src/domain/refinery/verbs/score-sweep.ts
// A cancel that lands while a card's score retry is in flight ends the sweep: the abort is not that card's failure, so
// no card in its wave is stamped after the cancel. Only a refused call or a reply that never validates is counted failed.

import { createCharacterSchema } from "@orb/contracts/character";
import type { StartWorkloadInput } from "@orb/contracts/workloads";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { executeAdmitted, fundedOwner, heldRetryWire } from "../../workloads/funding.fixtures.ts";

const FILL = { kind: "refine-score-sweep", params: {} } satisfies StartWorkloadInput;
const HELD_CARD = "A lamplighter whose score retry never answers.";
const SCORED_CARD = "A tidewright who mends the harbour bells.";

test("a workload cancel during a held score retry ends the sweep cancelled, with no card of that wave stamped", async () => {
  const wire = heldRetryWire();
  await using root = await createServerHarness({ providerFetch: wire.execute });
  const owner = await root.principalFor(root.ownerId);
  await fundedOwner(root, owner);
  const create = async (handle: string, description: string): ReturnType<typeof root.services.character.create> =>
    await root.services.character.create({ principal: owner, input: createCharacterSchema.parse({ handle, name: handle, description }) });
  const held = await create("lamplighter", HELD_CARD);
  const scored = await create("tidewright", SCORED_CARD);
  await root.settleBackground();
  const retryHeld = wire.arm(HELD_CARD);

  const sweep = await root.services.workloads.start({ caller: owner, ownerId: null, mode: "singular", input: FILL });
  const running = executeAdmitted(root, sweep.id);
  await retryHeld;
  await root.services.workloads.cancel({ caller: owner, id: sweep.id });
  await running;
  expect(await root.services.workloads.get({ caller: owner, id: sweep.id })).toMatchObject({ status: "cancelled", result: null });
  for (const card of [held, scored]) {
    expect((await root.services.character.get({ principal: owner, characterId: card.id })).refinery).toBeNull();
  }

  // Control: the same cards score once nothing is held, so the empty rows above are the cancel's, not the replies'.
  const again = await root.services.workloads.start({ caller: owner, ownerId: null, mode: "singular", input: FILL });
  await executeAdmitted(root, again.id);
  expect(await root.services.workloads.get({ caller: owner, id: again.id })).toMatchObject({ status: "succeeded", result: { scored: 2, failed: 0 } });
  for (const card of [held, scored]) {
    expect((await root.services.character.get({ principal: owner, characterId: card.id })).refinery?.score).toBe(7);
  }
});
