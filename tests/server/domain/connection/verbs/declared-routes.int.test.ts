// A connection's route entries name keys its row's resolve reads, each once: the create, update and draft-check doors
// refuse an entry for a key the row lacks (a route as a whole included, where no task resolves on it without an api) and
// a second entry for one key, since the fold reads neither. An entry stored before its route went passes an update
// unchanged, so the connection's next edit still saves; changed, it is refused like any new one.
// @subject packages/server/src/domain/connection/substrate/connection-patch.ts

import type { DeclaredCapability, DeclaredRoute } from "@orb/contracts/inference";
import {
  adminRouteMatchOf,
  CONNECTION_OP_CODES,
  CUSTOM_OPENAI_PROVIDER_ID,
  declaredRouteKeySchema,
  primaryRoute,
  providerDefSchema,
  VLLM_PROVIDER_ID,
  WIRE,
} from "@orb/contracts/inference";
import { makeProviderRow } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

const CHAT_ROUTE = { wire: "openai-compat", api: "chat-completions", path: null } as const;
const RESPONSES_ROUTE = { wire: "openai-compat", api: "responses", path: null } as const;
const PRICED: DeclaredRoute = { route: CHAT_ROUTE, features: { pricing: { inputPerMTok: 1, outputPerMTok: 2 } } };
const LOCAL_BASE = "http://127.0.0.1:9999/v1";
const refusal = { code: CONNECTION_OP_CODES.declaredRouteIncoherent };
const declaring = (routes: readonly DeclaredRoute[]): DeclaredCapability => ({ kind: "generation", server: { detectServer: false }, routes: [...routes] });

/** The error a door refuses with, so the draft check can be held to the same words. */
async function refusalOf(attempt: Promise<unknown>): Promise<Error> {
  const failure: unknown = await attempt.then(
    () => undefined,
    (error: unknown) => error,
  );
  if (!(failure instanceof Error)) {
    throw new Error("the door admitted a declaration it must refuse");
  }
  return failure;
}

test("an entry for a route the row lacks, or a second entry for one route, is refused at create and at update", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const fields = { principal, providerId: CUSTOM_OPENAI_PROVIDER_ID, credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;

  // The positive control: an entry for the row's own route is taken and reads back.
  const row = await root.services.connection.create({ ...fields, declared: declaring([PRICED]) });
  expect(row.declared?.routes).toEqual([PRICED]);

  // The entries carry the features a draft may carry, so the draft check reaches the route rule rather than the draft shape.
  const foreign: DeclaredRoute = { route: { wire: WIRE.anthropicMessages, api: "anthropic-messages", path: null }, features: PRICED.features };
  const strayPath: DeclaredRoute = { route: declaredRouteKeySchema.parse({ ...CHAT_ROUTE, path: "/beta" }), features: PRICED.features };
  for (const routes of [[foreign], [strayPath], [PRICED, PRICED]]) {
    const created = await refusalOf(root.services.connection.create({ ...fields, declared: declaring(routes) }));
    expect(created).toMatchObject(refusal);
    await expect(root.services.connection.update({ principal, connectionId: row.id, patch: { declared: declaring(routes) } })).rejects.toMatchObject(refusal);
    const checked = await root.services.connection.checkDraft({
      principal,
      draft: { providerId: fields.providerId, baseUrl: LOCAL_BASE, model: fields.model, declared: declaring(routes) },
    });
    // The draft door names the create door's own reason.
    expect(checked).toEqual({ admitted: false, issues: [created.message] });
  }
  // The draft door's positive control: the row's own route is admitted there too.
  const admitted = await root.services.connection.checkDraft({
    principal,
    draft: { providerId: fields.providerId, baseUrl: LOCAL_BASE, model: fields.model, declared: declaring([PRICED]) },
  });
  expect(admitted.admitted).toBe(true);
  // The refused updates left the stored entry as it was.
  expect((await root.services.connection.get({ principal, connectionId: row.id })).declared?.routes).toEqual([PRICED]);
});

test("a route as a whole is refused where every task it carries is addressed by a chat api", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const fields = { principal, providerId: VLLM_PROVIDER_ID, credentialId: null, baseUrl: LOCAL_BASE, model: "owned-model" } as const;
  // vLLM's Messages route carries chat tasks only, so nothing resolves on it with no api.
  const whole: DeclaredRoute = { route: { wire: WIRE.anthropicMessages, api: null, path: null }, extras: { seed: 1 } };
  await expect(root.services.connection.create({ ...fields, declared: declaring([whole]) })).rejects.toMatchObject(refusal);
  // The control: the same route under its api, and the chat route as a whole, which an embedding resolves on.
  const named: DeclaredRoute = { ...whole, route: { ...whole.route, api: "anthropic-messages" } };
  const embedding: DeclaredRoute = { route: { wire: WIRE.openaiCompat, api: null, path: null }, extras: { seed: 2 } };
  const row = await root.services.connection.create({ ...fields, declared: declaring([named, embedding]) });
  expect(row.declared?.routes).toEqual([named, embedding]);
});

test("an entry stored before its route went passes the next edit unchanged, and is refused once changed", async () => {
  await using root = await createServerHarness({ startJobs: false });
  const principal = await root.principalFor(root.ownerId);
  const box = makeProviderRow("acme-two", { label: "Acme two", apis: ["chat-completions", "responses"] });
  await root.services.connection.createAdminProvider({ principal, provider: box });
  const answered: DeclaredRoute = { route: RESPONSES_ROUTE, extras: { seed: 2 } };
  const row = await root.services.connection.create({
    principal,
    providerId: box.id,
    credentialId: null,
    baseUrl: LOCAL_BASE,
    model: "owned-model",
    declared: declaring([PRICED, answered]),
  });
  // The admin narrows the row's one route to chat completions, addressing it by the identity it was stored under.
  await root.services.connection.updateAdminProvider({
    principal,
    providerId: box.id,
    patch: { routes: [{ match: adminRouteMatchOf(primaryRoute(providerDefSchema.parse(box))), apis: ["chat-completions"] }] },
  });

  // The editor writes the whole block back with a model fact changed: the gone route's entry rides along unchanged.
  const edited: DeclaredCapability = { ...declaring([PRICED, answered]), generation: { context: { window: 4096 } } };
  const saved = await root.services.connection.update({ principal, connectionId: row.id, patch: { declared: edited } });
  expect(saved.declared).toEqual(edited);
  // Changed, it is a new statement for a route the row lacks.
  const changed: DeclaredRoute = { ...answered, extras: { seed: 3 } };
  await expect(root.services.connection.update({ principal, connectionId: row.id, patch: { declared: declaring([PRICED, changed]) } })).rejects.toMatchObject(
    refusal,
  );
  // Removing it saves.
  const removed = await root.services.connection.update({ principal, connectionId: row.id, patch: { declared: declaring([PRICED]) } });
  expect(removed.declared?.routes).toEqual([PRICED]);
});
