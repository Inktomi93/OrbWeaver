// @subject packages/server/src/domain/settings/substrate/merge.ts
// A tagged settings value is one discriminated-union variant, not a map of independently patchable keys: a
// later arm replaces the stored arm whole. Key-wise merging keeps the previous arm's fields, the strict union
// rejects the mixed object, and its catch heals the role's choice to the defaults (4529).
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { deepMergePlain } from "#server/domain/settings/substrate/merge.ts";

const ids = createSeededIds();

test("a later tagged value replaces the stored variant instead of merging its fields", () => {
  const stored = { preset: { kind: "preset", presetId: ids.typeId(ID_PREFIX.preset) } };

  const patched = deepMergePlain(stored, { preset: { kind: "same-as-chat" } });

  expect(patched).toStrictEqual({ preset: { kind: "same-as-chat" } });
});

test("a named-preset patch replaces the stored named preset whole", () => {
  const first = ids.typeId(ID_PREFIX.preset);
  const second = ids.typeId(ID_PREFIX.preset);

  const patched = deepMergePlain({ summarizePreset: { kind: "preset", presetId: first } }, { summarizePreset: { kind: "preset", presetId: second } });

  expect(patched).toStrictEqual({ summarizePreset: { kind: "preset", presetId: second } });
});

test("an untagged nested object still merges key by key", () => {
  const stored = { databank: { chunk: { chunkSize: 1200, overlapPercent: 10 }, slotTokenBudget: 4096 } };

  const patched = deepMergePlain(stored, { databank: { chunk: { overlapPercent: 0 } } });

  expect(patched).toStrictEqual({ databank: { chunk: { chunkSize: 1200, overlapPercent: 0 }, slotTokenBudget: 4096 } });
});
