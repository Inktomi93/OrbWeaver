// A settings backup whose payload cannot be read is a failed file in the bundle import's result, and it leaves the
// owner's settings as they were; a readable backup in the same bundle shape imports.
// @subject packages/server/src/primitives/serde/user-settings/index.ts
// @subject packages/server/src/domain/settings/verbs/import-user-settings.ts
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, CSRF_HEADER } from "@orb/contracts/identity";
import { importStartedSchema } from "@orb/contracts/import";
import { PORTABILITY_ROUTES, PORTABLE_DIRECTORIES } from "@orb/contracts/portability";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, WORKLOAD_DEADLINE_MS } from "@orb/testkit/node/composed";
import { failOnExportNote } from "@orb/testkit/node/helpers";
import { strToU8, zipSync } from "fflate";
import { z } from "zod";

// fflate's DOS date reads local time and throws near the epoch, so a mid-year stamp stays valid in every zone.
const ZIP_MTIME = new Date("2025-07-01T12:00:00Z");
const envelopeSchema = z.looseObject({ schemaKind: z.string(), schemaVersion: z.int(), settings: z.record(z.string(), z.json()) });

/** The owner's own settings backup, as the production export writes it. */
async function exportedBackup(root: ServerTestHarness): Promise<{ readonly filename: string; readonly text: string }> {
  const descriptor = root.app.portability.find((entity) => entity.kind === "user-settings");
  if (descriptor === undefined) {
    throw new Error("the production graph omitted the user-settings portability descriptor");
  }
  for await (const file of descriptor.exportAll(root.ownerId, failOnExportNote)) {
    return { filename: file.filename, text: new TextDecoder().decode(file.bytes) };
  }
  throw new Error("the production export wrote no user-settings file");
}

/** Upload a bundle holding one settings file as the owner, run its import, and answer the finished result. */
async function importedBundle(root: ServerTestHarness, filename: string, text: string): Promise<unknown> {
  const bundle = zipSync({ [`${PORTABLE_DIRECTORIES["user-settings"]}${filename}`]: strToU8(text) }, { mtime: ZIP_MTIME });
  const response = await root.http.request(PORTABILITY_ROUTES.importBundle, { method: "POST", headers: { [CSRF_HEADER]: "1" }, body: Uint8Array.from(bundle) });
  expect(response.status).toBe(202);
  const { workloadId } = importStartedSchema.parse(await response.json());
  await root.runAdmittedWorkload?.(workloadId, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
  const done = await root.services.workloads.get({ id: workloadId, caller: await root.principalFor(root.ownerId) });
  expect(done.status).toBe("succeeded");
  return done.result;
}

test.for([
  { payload: "a list", settings: ["chat", "appearance"] },
  { payload: "a string", settings: "chat" },
  { payload: "null", settings: null },
])("a backup whose payload is $payload fails in the bundle result and changes no setting", async ({ settings }) => {
  await using root = await createServerHarness({
    physicalPeer: () => "127.0.0.1",
    startJobs: false,
    env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" },
  });
  const owner = await root.principalFor(root.ownerId);
  const backup = await exportedBackup(root);

  // Positive control: the same envelope with a readable payload lands through the same bundle door.
  const readable = JSON.stringify({ ...envelopeSchema.parse(JSON.parse(backup.text)), settings: { chat: { smoothStreamCps: 45 } } });
  expect(await importedBundle(root, backup.filename, readable)).toMatchObject({ failed: 0 });
  expect((await root.services.settings.getUserSettings({ principal: owner })).config.chat.smoothStreamCps).toBe(45);

  const unreadable = JSON.stringify({ ...envelopeSchema.parse(JSON.parse(backup.text)), settings });
  expect(await importedBundle(root, backup.filename, unreadable)).toMatchObject({ imported: 0, inLibrary: 0, failed: 1 });
  expect((await root.services.settings.getUserSettings({ principal: owner })).config.chat.smoothStreamCps).toBe(45);
});
