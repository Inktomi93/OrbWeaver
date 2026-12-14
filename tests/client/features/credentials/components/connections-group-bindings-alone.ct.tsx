// @subject packages/client/src/data/trpc.ts
// The Connections group mounts its sections together, and the Model roles read (`connection.listBindings`) resolves every
// role on the server, which can dial a sleeping endpoint. With that read held, the keys section still draws: the bindings
// read rides alone, so no batch holds the keys section's own reads behind it.
import { CONFIG_CATALOG, MODEL_ROLES_SUBCATEGORY_ID } from "@orb/contracts/settings-catalog";
import { routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures, trpcHold } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createServerHarness } from "@orb/testkit/node/composed";
import { SAVED_KEYS_EMPTY_TITLE } from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionsGroupStory } from "./_connections-group-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-group-stories/ConnectionsGroupStory";
const BINDINGS = "connection.listBindings";
const READS = [
  "sessions.me",
  "settings.getUserSettings",
  "connection.list",
  "credentials.list",
  "credentials.storageStatus",
  "connection.providersAvailable",
  "search.spaceStatus",
] as const;

test("with the Model roles read held, the keys section draws its saved keys", async ({ mount, page }) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.internalCallerFor(root.ownerId);
  const bindings = trpcHold<typeof BINDINGS>();
  await routeTrpc(page, { ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...READS]), [BINDINGS]: bindings });
  await mount<typeof ConnectionsGroupStory>(STORY);
  await bindings.requested;
  const rolesHeading = page.getByRole("heading", { name: CONFIG_CATALOG.connections[MODEL_ROLES_SUBCATEGORY_ID].label, exact: true });
  await expect(page.getByText(SAVED_KEYS_EMPTY_TITLE, { exact: true })).toBeVisible();
  // The hold is real: the Model roles section waits on it.
  await expect(rolesHeading).toHaveCount(0);
  bindings.release(await caller.connection.listBindings());
  await expect(rolesHeading).toBeVisible();
});
