// A resolve over an uncommitted edit of a connection (`previewConnection`) still answers for the persisted row and its
// owner: the edit resolves only when it is the same owner's edit of the same row the call names. Any other preview is
// refused with the text a foreign or absent id gets, so a caller cannot tell a stranger's row from a missing one.
// @subject packages/inference/src/resolve/resolve-task.ts
import { CUSTOM_OPENAI_PROVIDER_ID, userConnectionSchema } from "@orb/contracts/inference";
import { testModelId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";

const SAVED_MODEL = "saved-model";
const EDITED_MODEL = "edited-model";

test("a preview resolves when it is the owner's edit of the named row, and any other preview is refused as that row not found", async () => {
  await using root = await createRuntimeRoot();
  const saved = await wireConnection(root, { task: "chat", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: SAVED_MODEL, capability: generationCapability() });
  const sibling = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "sibling-model",
    capability: generationCapability(),
  });
  const principal = await root.principalFor(root.ownerId);
  const stranger = (await root.actor()).id;
  const row = userConnectionSchema.parse(await root.services.connection.get({ principal, connectionId: saved.connectionId }));
  const siblingRow = userConnectionSchema.parse(await root.services.connection.get({ principal, connectionId: sibling.connectionId }));
  const signal = new AbortController().signal;
  const resolveWith = (previewConnection: typeof row | undefined): Promise<{ readonly resolved: { readonly model: string } }> =>
    root.app.runtime.resolve({ signal, principal, task: "chat", connectionId: saved.connectionId, reach: "held", previewConnection });

  expect((await resolveWith(undefined)).resolved.model).toBe(SAVED_MODEL);
  // Control: the owner's edit of the named row resolves, and it is the edit that answers.
  expect((await resolveWith({ ...row, model: testModelId(EDITED_MODEL) })).resolved.model).toBe(EDITED_MODEL);

  const notFound = { name: "NoConnectionError", message: `connection ${saved.connectionId} not found` };
  await expect(resolveWith({ ...row, ownerId: stranger, model: testModelId(EDITED_MODEL) })).rejects.toMatchObject(notFound);
  await expect(resolveWith({ ...siblingRow, model: testModelId(EDITED_MODEL) })).rejects.toMatchObject(notFound);
  // The id alone, asked by someone who does not hold the row, is the same answer: not found, never a stranger's key spent.
  const strangerPrincipal = await root.principalFor(stranger);
  await expect(
    root.app.runtime.resolve({ signal, principal: strangerPrincipal, task: "chat", connectionId: saved.connectionId, reach: "held" }),
  ).rejects.toMatchObject(notFound);
});
