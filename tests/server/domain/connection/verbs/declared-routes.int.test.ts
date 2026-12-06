// A connection's route entries name routes its row has, each once: the create and the update doors refuse an entry for a
// route the row lacks and a second entry for one route, since the fold reads neither.
// @subject packages/server/src/domain/connection/substrate/connection-patch.ts

import type { DeclaredCapability, DeclaredRoute } from "@orb/contracts/inference";
import { CONNECTION_OP_CODES, declaredRouteKeySchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

const CHAT_ROUTE = { wire: "openai-compat", api: "chat-completions", path: null } as const;
const PRICED: DeclaredRoute = { route: CHAT_ROUTE, features: { pricing: { inputPerMTok: 1, outputPerMTok: 2 } } };

test("an entry for a route the row lacks, or a second entry for one route, is refused at create and at update", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const fields = { principal, providerId: "custom-openai", credentialId: null, baseUrl: "http://127.0.0.1:9999/v1", model: "owned-model" } as const;
  const declaring = (routes: readonly DeclaredRoute[]): DeclaredCapability => ({ kind: "generation", server: { detectServer: false }, routes: [...routes] });
  const refusal = { code: CONNECTION_OP_CODES.declaredRouteIncoherent };

  // The positive control: an entry for the row's own route is taken and reads back.
  const row = await root.services.connection.create({ ...fields, declared: declaring([PRICED]) });
  expect(row.declared?.routes).toEqual([PRICED]);

  const foreign: DeclaredRoute = { route: { wire: "anthropic-messages", api: "anthropic-messages", path: null }, extras: { seed: 1 } };
  const strayPath: DeclaredRoute = { route: declaredRouteKeySchema.parse({ ...CHAT_ROUTE, path: "/beta" }), extras: { seed: 1 } };
  for (const routes of [[foreign], [strayPath], [PRICED, PRICED]]) {
    await expect(root.services.connection.create({ ...fields, declared: declaring(routes) })).rejects.toMatchObject(refusal);
    await expect(root.services.connection.update({ principal, connectionId: row.id, patch: { declared: declaring(routes) } })).rejects.toMatchObject(refusal);
  }
  // The refused updates left the stored entry as it was.
  expect((await root.services.connection.get({ principal, connectionId: row.id })).declared?.routes).toEqual([PRICED]);
});
