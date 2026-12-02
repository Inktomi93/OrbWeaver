// @subject packages/server/src/domain/settings/substrate/merge.ts
// A tagged settings value is one discriminated-union variant, not a map of independently patchable keys: a
// later arm replaces the stored arm whole. Key-wise merging keeps the previous arm's fields, the strict union
// rejects the mixed object, and its catch heals the role's choice to the defaults (4529).
import type { AppSettings } from "@orb/contracts/settings";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { deepMergeAppSettings, deepMergePlain } from "#server/domain/settings/substrate/merge.ts";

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

test("an app-settings patch replaces a tagged member whole instead of merging its fields", () => {
  // No `AppSettings` member is tagged today, so the fixture plants a `kind` member under one: the merge's own parameter
  // type accepts a record, and the guard is the only thing that refuses to treat the variant's fields as keys. The
  // stored arm carries a port the patch omits, so a key-wise merge would resurrect it.
  const tagged = { kind: "lease", address: "192.0.2.10", httpsPort: 443 };
  const patch: Record<string, unknown> = { ipCertificate: tagged };
  const stored: AppSettings = { ipCertificate: { address: "10.0.0.1", httpsPort: 8443, challengePort: 80 } };

  const merged = deepMergeAppSettings(stored, patch);

  expect(merged).toStrictEqual({ ipCertificate: tagged });
});
