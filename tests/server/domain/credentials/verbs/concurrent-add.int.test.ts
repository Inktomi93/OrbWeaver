// @subject packages/server/src/domain/credentials/verbs/add.ts
// Keys added under one name at the same moment all read that name as free before any write lands; the owner-provider-label
// unique index refuses every later insert, and each add re-reads the owner's labels and takes the next free spelling, so a
// burst of any size ends in distinct labels and no conflict.
import { OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";

const PROVIDER = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
const SHARED = "Work";
const BURST = 5;

test("keys added under one name at once each get a distinct label", async () => {
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY });
  const principal = await root.principalFor(root.ownerId);
  const { credentials } = root.services;

  const added = await Promise.all(
    Array.from({ length: BURST }, (_, index) => credentials.add({ principal, provider: PROVIDER, key: `burst-key-${index}`, label: SHARED })),
  );

  const labels = (await credentials.list({ principal })).flatMap((view) => (view.provider === PROVIDER && view.label !== null ? [view.label] : []));
  const expected = [SHARED, ...Array.from({ length: BURST - 1 }, (_, index) => `${SHARED} (${index + 2})`)];
  expect(labels.toSorted((a, b) => a.localeCompare(b))).toEqual(expected);
  // Each add returns the label its own row holds, so no caller is told a name another row took.
  expect(added.map((view) => view.label).toSorted((a, b) => (a ?? "").localeCompare(b ?? ""))).toEqual(expected);
});
