// A native SDK model listing with a malformed identity refuses before the catalog: the stored settings
// rows stay byte-for-byte unchanged. A listing with one unreadable row beside readable ones lists the readable ones and
// names the skipped row on the warn line.
// @subject packages/inference/src/backends/agent-sdk/wire-read.ts
// @subject packages/inference/src/backends/agent-sdk/runner.ts
// @subject packages/inference/src/backends/agent-sdk/catalog.ts

import { settings } from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import { MODEL, rootFor, savedConnection } from "../verbs/sdk-wire.fixtures.ts";

const LOG_SCAN_LIMIT = 200;

test("native SDK malformed model identity refuses instead of entering the catalog", { tags: ["slow"] }, async () => {
  await using root = await rootFor("bad-models");
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  const before = await root.db.select().from(settings);
  const listing = await root.services.connection.catalogModels({ signal: new AbortController().signal, principal, connectionId: connection.connectionId });
  expect(listing.listed).toBe(false);
  expect(await root.db.select().from(settings)).toEqual(before);
});

test("native SDK listing with one unreadable row lists the readable model and names the skipped row", { tags: ["slow"] }, async () => {
  await using root = await rootFor("mixed-models", "warn");
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  const listing = await root.services.connection.catalogModels({ signal: new AbortController().signal, principal, connectionId: connection.connectionId });

  expect(listing.listed ? listing.models.map((model) => model.id) : listing).toEqual([MODEL]);
  expect(root.observability.logLines(LOG_SCAN_LIMIT).join("\n")).toMatch(
    /agent-sdk models: skipped 1 of 2 rows the schema cannot read — sdk-unreadable-model: description: /u,
  );
});
