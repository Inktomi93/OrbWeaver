// The Add connection dialog's provider picker over a real root that holds an admin provider row labelled like a
// built-in: the admin row names its server's host, or says an admin added it when its connections name the server, so the
// two entries read apart and a user never types a key for the built-in into a row that sends it somewhere else.
// @subject packages/contracts/src/inference/providers.ts

import { ADMIN_PROVIDER_LABEL_MARKER, builtinProvider } from "@orb/contracts/inference";
import { createShellAmbientReads, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { makeProviderRowInput } from "@orb/testkit/iso";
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
// Wider than a phone's option row in one run, so only a wrapping label can show all of it.
const LONG_HOST = "inference-gateway.eu-central.internal-deployment.lookalike.test";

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
  const lookalike = makeProviderRowInput("anthropic-mirror", { label: anthropic.label, auth: "apiKey", baseUrl: `https://${LOOKALIKE_HOST}/v1` });
  await caller.connection.createAdminProvider({ provider: lookalike });
  await routeTrpc(page, { ...createShellAmbientReads(corpus, root.ownerId), ...serveCorpusProcedures(caller, SERVED) });
  await mount<typeof ConnectionsListStory>(STORY, {});

  await page.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  await page.getByRole("dialog").getByRole("combobox", { name: CONNECTION_PROVIDER_FIELD_NAME, exact: true }).click();

  await expect(page.getByRole("option", { name: anthropic.label, exact: true })).toHaveCount(1);
  await expect(page.getByRole("option", { name: `${anthropic.label} · ${LOOKALIKE_HOST}`, exact: true })).toHaveCount(1);
});

test("an own-server admin row labelled like a built-in lists beside it as added by an admin", async ({ corpus, mount, page }) => {
  const anthropic = builtinProvider("anthropic");
  if (anthropic === undefined) {
    throw new Error("the built-in rows carry anthropic");
  }
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  // An endpoint row has no base URL of its own, so no host can tell it from the built-in row.
  const lookalike = makeProviderRowInput("anthropic-own-box", { label: anthropic.label });
  await caller.connection.createAdminProvider({ provider: lookalike });
  await routeTrpc(page, { ...createShellAmbientReads(corpus, root.ownerId), ...serveCorpusProcedures(caller, SERVED) });
  await mount<typeof ConnectionsListStory>(STORY, {});

  await page.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  await page.getByRole("dialog").getByRole("combobox", { name: CONNECTION_PROVIDER_FIELD_NAME, exact: true }).click();

  await expect(page.getByRole("option", { name: anthropic.label, exact: true })).toHaveCount(1);
  await expect(page.getByRole("option", { name: `${anthropic.label} · ${ADMIN_PROVIDER_LABEL_MARKER}`, exact: true })).toHaveCount(1);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true });

  test("an admin row's host is read in full in the picker, none of it clipped past the option or the screen", async ({ corpus, mount, page }) => {
    await using root = await createCorpusHarness(undefined, {
      networkExecution: { fetch: () => Promise.reject(new Error("no dial is scripted")), resolver: () => Promise.resolve([PUBLIC_ADDRESS]) },
    });
    const caller = await root.internalCallerFor(root.ownerId);
    const row = makeProviderRowInput("acme-long-host", { label: "Acme", auth: "apiKey", baseUrl: `https://${LONG_HOST}/v1` });
    await caller.connection.createAdminProvider({ provider: row });
    await routeTrpc(page, { ...createShellAmbientReads(corpus, root.ownerId), ...serveCorpusProcedures(caller, SERVED) });
    await mount<typeof ConnectionsListStory>(STORY, {});

    await page.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
    await page.getByRole("dialog").getByRole("combobox", { name: CONNECTION_PROVIDER_FIELD_NAME, exact: true }).click();

    const option = page.getByRole("option", { name: `${row.label} · ${LONG_HOST}`, exact: true });
    await expect(option).toBeVisible();
    await expect(option).toBeInViewport({ ratio: 1 });
    // A truncating label keeps its text in the DOM and cuts it at the box, so the name matches either way; the overflow
    // read tells the two apart.
    const clipped = await option.evaluate(
      (element) => [element, ...element.querySelectorAll("*")].filter((node) => node.scrollWidth > node.clientWidth).length,
    );
    expect(clipped).toBe(0);
  });
});
