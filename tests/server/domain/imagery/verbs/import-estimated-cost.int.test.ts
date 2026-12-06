// A restored imagery history file states each call's cost as the provider stated it. No route can estimate an image's
// cost, so a file that states an estimated one is refused at the library's import door before any row is written;
// stored as an estimate it would fold into stats as plain spend.
// Red: a portable usage schema whose cost provenance admits `estimated`.
// @subject packages/server/src/domain/imagery/verbs/import-provenance.ts

import type { PortableImageryCall } from "@orb/contracts/imagery";
import { modelIdSchema, providerIdSchema } from "@orb/contracts/inference";
import { IMAGERY_SCHEMA_KIND } from "@orb/contracts/portability";
import { ID_PREFIX } from "@orb/kit/ids";
import { FROZEN_AT_MS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

const STATED_COST_USD = 0.04;
const FILENAME = "call.json";
const SCHEMA_VERSION = 1;

test("an imagery file stating an estimated image cost is refused as a malformed file, and a measured one is not", async () => {
  await using root = await createServerHarness();
  const descriptor = root.app.portability.find((entity) => entity.kind === "imagery");
  if (descriptor === undefined) {
    throw new Error("production composition has no imagery portability descriptor");
  }
  const call: PortableImageryCall = {
    execution: {
      sourceCallId: root.idSource.typeId(ID_PREFIX.imageryCall),
      mode: "free",
      prompt: "A lantern on a quiet pier.",
      negativePrompt: null,
      model: modelIdSchema.parse("image-model"),
      provider: providerIdSchema.parse("openrouter"),
      costUsd: STATED_COST_USD,
      usage: {
        servedModel: null,
        tokensIn: null,
        tokensOut: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        reasoningTokens: null,
        costProvenance: "measured",
        costDetails: null,
        tokenDetails: null,
      },
      subjectCharacterHandle: null,
      chatId: null,
      connectionId: null,
      identityHash: null,
      edited: false,
      createdAt: FROZEN_AT_MS,
      genTimeMs: null,
    },
    images: [{ sourceGenerationId: root.idSource.typeId(ID_PREFIX.imageryGeneration), assetId: root.idSource.typeId(ID_PREFIX.asset) }],
  };
  // A hand-made file: the stated provenance is written as the file's author chose, past the typed shape above.
  const fileWith = (costProvenance: string): Uint8Array =>
    new TextEncoder().encode(
      JSON.stringify({
        schemaKind: IMAGERY_SCHEMA_KIND,
        schemaVersion: SCHEMA_VERSION,
        ...call,
        execution: { ...call.execution, usage: { ...call.execution.usage, costProvenance } },
      }),
    );

  const estimated = await descriptor.importFile(root.ownerId, { filename: FILENAME, bytes: fileWith("estimated") });
  const measured = await descriptor.importFile(root.ownerId, { filename: FILENAME, bytes: fileWith("measured") });

  // The malformed refusal names the file it refused; the measured file parses and is refused later, for a missing restored asset.
  expect(estimated.ok).toBe(false);
  expect(measured.ok).toBe(false);
  expect(estimated.ok ? "" : estimated.error).toContain(FILENAME);
  expect(measured.ok ? "" : measured.error).not.toContain(FILENAME);
});
