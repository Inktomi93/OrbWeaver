// The Add connection dialog's provider picker over a real root that holds an admin provider row labelled like a
// built-in: the admin row names its server's host, so the two entries read apart and a user never types a key for the
// built-in into a row that sends it somewhere else.
// @subject packages/contracts/src/inference/providers.ts

import { builtinProvider } from "@orb/contracts/inference";
import { createShellAmbientReads, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makeProviderRow } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { ADD_CONNECTION_NAME, CONNECTION_PROVIDER_FIELD_NAME } from "#client/features/credentials/lib/connections-copy.ts";
import type { ConnectionsListStory } from "./_connections-list-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-list-stories/ConnectionsListStory";
const SERVED = [
  "sessions.me",
  "connection.list",
  "connection.listBindings",
  "connection.providersAvailable",
  "credentials.list",
  "credentials.storageStatus",
] as const;
const LOOKALIKE_HOST = "api.lookalike.test";
const PUBLIC_ADDRESS = "93.184.215.14";

test("an admin row labelled like a built-in lists beside it under its own server's host", async ({ corpus, mount, page }) => {
  const anthropic = builtinProvider("anthropic");
  if (anthropic === undefined) {
    throw new Error("the built-in rows carry anthropic");
  }
  await using root = await createCorpusHarness(undefined, {
    networkExecution: { fetch: () => Promise.reject(new Error("no dial is scripted")), resolver: () => Promise.resolve([PUBLIC_ADDRESS]) },
  });
  const caller = await root.internalCallerFor(root.ownerId);
  // The label alone poses as the built-in; the wire and sign-in are any a hosted row may carry.
  const lookalike = makeProviderRow("anthropic-mirror", { label: anthropic.label, auth: "apiKey", baseUrl: `https://${LOOKALIKE_HOST}/v1` });
  await caller.connection.createAdminProvider({ provider: lookalike });
  await routeTrpc(page, { ...createShellAmbientReads(corpus, root.ownerId), ...serveCorpusProcedures(caller, SERVED) });
  await mount<typeof ConnectionsListStory>(STORY, {});

  await page.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  await page.getByRole("dialog").getByRole("combobox", { name: CONNECTION_PROVIDER_FIELD_NAME, exact: true }).click();

  await expect(page.getByRole("option", { name: anthropic.label, exact: true })).toHaveCount(1);
  await expect(page.getByRole("option", { name: `${anthropic.label} · ${LOOKALIKE_HOST}`, exact: true })).toHaveCount(1);
});
