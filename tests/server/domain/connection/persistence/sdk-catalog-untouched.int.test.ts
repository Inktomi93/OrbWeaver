// A native SDK model listing with a malformed identity refuses before the catalog: the stored settings
// rows stay byte-for-byte unchanged. A listing with one unreadable row beside readable ones lists the readable ones and
// names the skipped row on the warn line, under the provider of the row whose key listed it.
// @subject packages/inference/src/backends/agent-sdk/wire-read.ts
// @subject packages/inference/src/backends/agent-sdk/runner.ts
// @subject packages/inference/src/backends/agent-sdk/catalog.ts

import { AGENT_SDK_AUTHS, providerIdSchema } from "@orb/contracts/inference";
import { settings } from "@orb/db";
import { builtinAgentSdkRow } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { DAEMON_LIST_LABEL } from "#inference/backends/agent-sdk/catalog.ts";
import { namedItems, skippedRowsLine } from "#inference/backends/wire/list-copy.ts";
import { MODEL, rootFor, savedConnection } from "../verbs/sdk-wire.fixtures.ts";
import { MIXED_BAD_MODEL } from "../verbs/sdk-wire-hold.ts";

const LOG_SCAN_LIMIT = 200;
// The scripted runtime lists two rows, one with no readable description: the skip line names that row and its field. The
// schema's own wording after the field is not the case's to state, so the expected line stops where it begins.
const SKIP_LINE = skippedRowsLine(DAEMON_LIST_LABEL, 1, 2, namedItems([`${MIXED_BAD_MODEL}: description: `]));
const logEntrySchema = z.object({ providerId: providerIdSchema, msg: z.string() });

test("native SDK malformed model identity refuses instead of entering the catalog", { tags: ["slow"] }, async () => {
  await using root = await rootFor("bad-models");
  const connection = await savedConnection(root);
  const principal = await root.principalFor(root.ownerId);
  const before = await root.db.select().from(settings);
  const listing = await root.services.connection.catalogModels({ signal: new AbortController().signal, principal, connectionId: connection.connectionId });
  expect(listing.listed).toBe(false);
  expect(await root.db.select().from(settings)).toEqual(before);
});

test.for(AGENT_SDK_AUTHS)(
  "native SDK listing under a %s key with one unreadable row lists the readable model and names the skip under the row's provider",
  { tags: ["slow"] },
  async (auth) => {
    await using root = await rootFor("mixed-models", "warn");
    const connection = await savedConnection(root, auth);
    const principal = await root.principalFor(root.ownerId);
    const listing = await root.services.connection.catalogModels({ signal: new AbortController().signal, principal, connectionId: connection.connectionId });

    expect(listing.listed ? listing.models.map((model) => model.id) : listing).toEqual([MODEL]);
    const skips = root.observability.logLines(LOG_SCAN_LIMIT).flatMap((line) => {
      const entry = logEntrySchema.safeParse(JSON.parse(line));
      return entry.success && entry.data.msg.includes(SKIP_LINE) ? [entry.data.providerId] : [];
    });
    expect(skips).toEqual([builtinAgentSdkRow(auth).id]);
  },
);
