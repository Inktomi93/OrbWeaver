// @subject packages/server/src/domain/credentials/verbs/relabel.ts
// A key follows its connection's rename to the next free label on its provider. A relabel and a key added under the
// same name at the same moment both read that name as free before either write lands; the owner-provider-label unique
// index refuses the later write, and the relabel takes the next free spelling and shows no database error.
import { OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";

const PROVIDER = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
const SHARED = "Work";

test("a key relabeled and a key added under one name at once each keep a distinct label", async () => {
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY });
  const principal = await root.principalFor(root.ownerId);
  const { credentials } = root.services;
  const held = await credentials.add({ principal, provider: PROVIDER, key: "held-key", label: "Alpha" });

  // The relabel starts first and its fetch of the row leaves the add to read and write between its read and its write.
  const [, added] = await Promise.all([
    credentials.relabel({ principal, credentialId: held.id, from: "Alpha", to: SHARED }),
    credentials.add({ principal, provider: PROVIDER, key: "other-key", label: SHARED }),
  ]);

  const labels = (await credentials.list({ principal })).flatMap((view) => (view.provider === PROVIDER && view.label !== null ? [view.label] : []));
  expect(labels.toSorted((a, b) => a.localeCompare(b))).toEqual([SHARED, `${SHARED} (2)`]);
  // Positive control: the add kept the name it asked for, so the relabel is the row that moved.
  expect(added.label).toBe(SHARED);
});
