// @subject packages/server/src/domain/connection/verbs/admin-providers.ts
// Admin provider rows through the composed root: only an admin lists, creates, edits or removes one, at the router and
// again at the domain; the admin who creates a row is its origin and an edit by another admin keeps it; the endpoint is
// fixed once created and a fixed base URL passes the egress admission; a removed row leaves its users' connections
// listed with no provider the picker offers, and their roles read no connection; the removal reaches those users' and
// the admin's user bus as connectionsChanged.

import {
  ADMIN_PROVIDER_LABEL_MAX_CHARS,
  adminRouteMatchOf,
  BUILTIN_PROVIDERS,
  CONNECTION_LABEL_SEPARATOR,
  CONNECTION_OP_CODES,
  primaryRoute,
  providerDefSchema,
} from "@orb/contracts/inference";
import type { UserBusEvent } from "@orb/contracts/user-bus";
import { DomainForbiddenError } from "@orb/kit/errors";
import type { UserId } from "@orb/kit/ids";
import { makeProviderRow, makeProviderRowInput, nonEmpty, PUBLIC_PEER_ADDRESS, pluginProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";

const PUBLIC_HOST = "api.acme.test";
const PRIVATE_HOST = "intranet.acme.test";
const BOX_HOST = "box.acme.test";
const PRIVATE_ADDRESS = "10.0.0.9";
const MODEL = "acme-model";

// The transport's create door takes the authored FLAT document; the domain verb and every view speak the canonical
// row. Both spellings come from one input so the fixtures cannot drift.
const HOSTED_INPUT = makeProviderRowInput("acme-hosted", { label: "Acme", auth: "apiKey", baseUrl: `https://${PUBLIC_HOST}/v1` });
const HOSTED = makeProviderRow("acme-hosted", { label: "Acme", auth: "apiKey", baseUrl: `https://${PUBLIC_HOST}/v1` });
const ENDPOINT_INPUT = makeProviderRowInput("acme-endpoint", { label: "Acme box" });
const ENDPOINT = makeProviderRow("acme-endpoint", { label: "Acme box" });
// A routed document: the one door takes either authored spelling, so a server with two protocols is creatable there.
const ROUTED = providerDefSchema.parse({
  id: "acme-routed",
  label: "Acme routed",
  auth: "apiKey",
  baseUrl: `https://${PUBLIC_HOST}/v1`,
  catalog: "url",
  metered: false,
  routes: [
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] },
    { wire: "anthropic-messages", apis: ["anthropic-messages"] },
  ],
});

const refusal = (code: string): object => ({ code: "BAD_REQUEST", cause: { code } });

/** A root whose scripted resolver puts the two Acme hosts on a public address and the intranet host on a private one,
 *  and whose every model list names {@link MODEL}. */
async function newRoot(): Promise<ServerTestHarness> {
  const scripted: typeof fetch = () => Promise.resolve(Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] }));
  const addresses = new Map([
    [PUBLIC_HOST, PUBLIC_PEER_ADDRESS],
    [BOX_HOST, PUBLIC_PEER_ADDRESS],
    [PRIVATE_HOST, PRIVATE_ADDRESS],
  ]);
  return await createServerHarness({
    startJobs: false,
    providerFetch: scripted,
    networkExecution: {
      fetch: scripted,
      resolver: (hostname: string): Promise<string[]> => {
        const address = addresses.get(hostname);
        return address === undefined ? Promise.reject(new Error(`Unscripted address: ${hostname}`)) : Promise.resolve([address]);
      },
    },
  });
}

test("a member is refused every admin provider verb at the router and at the domain, and an admin's create is the control", async () => {
  await using root = await newRoot();
  const member = await root.actor();
  const memberCaller = await root.internalCallerFor(member.id);
  const memberPrincipal = await root.principalFor(member.id);
  const ownerCaller = await root.internalCallerFor(root.ownerId);
  const forbidden = { code: "FORBIDDEN" };

  await expect(memberCaller.connection.adminProviders()).rejects.toMatchObject(forbidden);
  await expect(memberCaller.connection.createAdminProvider({ provider: HOSTED_INPUT })).rejects.toMatchObject(forbidden);
  await expect(memberCaller.connection.updateAdminProvider({ providerId: HOSTED.id, patch: { label: "Mine" } })).rejects.toMatchObject(forbidden);
  await expect(memberCaller.connection.removeAdminProvider({ providerId: HOSTED.id })).rejects.toMatchObject(forbidden);
  // The domain's own gate, behind the router's: the same member reaching the service directly.
  const service = root.services.connection;
  await expect(service.listAdminProviders({ principal: memberPrincipal })).rejects.toBeInstanceOf(DomainForbiddenError);
  await expect(service.createAdminProvider({ principal: memberPrincipal, provider: HOSTED })).rejects.toBeInstanceOf(DomainForbiddenError);
  await expect(service.updateAdminProvider({ principal: memberPrincipal, providerId: HOSTED.id, patch: {} })).rejects.toBeInstanceOf(DomainForbiddenError);
  await expect(service.removeAdminProvider({ principal: memberPrincipal, providerId: HOSTED.id })).rejects.toBeInstanceOf(DomainForbiddenError);
  expect(await ownerCaller.connection.adminProviders()).toEqual([]);

  await ownerCaller.connection.createAdminProvider({ provider: HOSTED_INPUT });
  expect((await ownerCaller.connection.adminProviders()).map((view) => view.provider.id)).toEqual([HOSTED.id]);
});

test("the creating admin is the row's origin, a second admin's edit keeps it, and every user's picker offers the row", async () => {
  await using root = await newRoot();
  const delegate = await root.actor({ role: "admin" });
  const member = await root.actor();
  const delegateCaller = await root.internalCallerFor(delegate.id);
  const ownerCaller = await root.internalCallerFor(root.ownerId);

  const created = await delegateCaller.connection.createAdminProvider({ provider: HOSTED_INPUT });
  expect(created).toMatchObject({ provider: { id: HOSTED.id, label: "Acme" }, originUserId: delegate.id, connectionCount: 0 });

  const edited = await ownerCaller.connection.updateAdminProvider({ providerId: HOSTED.id, patch: { label: "Acme Cloud", docsUrl: "https://docs.acme.test" } });
  expect(edited).toMatchObject({ provider: { label: "Acme Cloud", docsUrl: "https://docs.acme.test", baseUrl: HOSTED.baseUrl }, originUserId: delegate.id });
  expect(edited.createdAt).toBe(created.createdAt);
  expect(await ownerCaller.connection.adminProviders()).toEqual([edited]);

  // An absent key keeps the stored value, a set one replaces it, and `null` clears it back to the schema's absence.
  const match = adminRouteMatchOf(primaryRoute(HOSTED));
  const narrowed = await ownerCaller.connection.updateAdminProvider({ providerId: HOSTED.id, patch: { routes: [{ match, serves: ["chat"] }] } });
  expect(narrowed.provider).toMatchObject({ routes: [{ serves: ["chat"] }], docsUrl: "https://docs.acme.test", label: "Acme Cloud" });
  const relabelled = await ownerCaller.connection.updateAdminProvider({ providerId: HOSTED.id, patch: { label: "Acme" } });
  expect(relabelled.provider).toMatchObject({ routes: [{ serves: ["chat"] }], docsUrl: "https://docs.acme.test", label: "Acme" });
  const cleared = await ownerCaller.connection.updateAdminProvider({
    providerId: HOSTED.id,
    patch: { docsUrl: null, routes: [{ match, serves: null }], label: "Acme Cloud" },
  });
  expect(cleared.provider).not.toHaveProperty("docsUrl");
  expect(cleared.provider.routes[0]).not.toHaveProperty("serves");
  expect(primaryRoute(cleared.provider).apis).toEqual(["chat-completions"]);

  const offered = await (await root.internalCallerFor(member.id)).connection.providersAvailable();
  expect(offered.find((entry) => entry.provider.id === HOSTED.id)?.provider).toMatchObject({ label: "Acme Cloud" });
});

test("an edit cannot move the endpoint and must still fit the wire; create refuses reserved, taken and private ids and hosts", async () => {
  await using root = await newRoot();
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.createAdminProvider({ provider: HOSTED_INPUT });

  // The endpoint fields are not in the patch shape (`tests/contracts/inference/admin-provider.contract.test.ts`); a
  // changed api the wire does not speak is the domain's refusal.
  const match = adminRouteMatchOf(primaryRoute(HOSTED));
  await expect(
    caller.connection.updateAdminProvider({ providerId: HOSTED.id, patch: { routes: [{ match, apis: ["anthropic-messages"] }] } }),
  ).rejects.toMatchObject(refusal(CONNECTION_OP_CODES.providerRowInvalid));
  expect(nonEmpty(await caller.connection.adminProviders())[0].provider).toEqual(HOSTED);

  const builtin = nonEmpty([...BUILTIN_PROVIDERS])[0];
  const reserved = [makeProviderRowInput(builtin.id), makeProviderRowInput(pluginProviderId("acme-plugin", "acme"))];
  for (const provider of reserved) {
    await expect(caller.connection.createAdminProvider({ provider }), provider.id).rejects.toMatchObject(refusal(CONNECTION_OP_CODES.providerIdReserved));
  }
  await expect(caller.connection.createAdminProvider({ provider: { ...HOSTED_INPUT, label: "Squat" } })).rejects.toMatchObject(
    refusal(CONNECTION_OP_CODES.providerIdTaken),
  );
  const intranet = makeProviderRowInput("acme-intranet", { auth: "apiKey", baseUrl: `https://${PRIVATE_HOST}/v1` });
  await expect(caller.connection.createAdminProvider({ provider: intranet })).rejects.toMatchObject(refusal(CONNECTION_OP_CODES.baseUrlRefused));
  await expect(caller.connection.updateAdminProvider({ providerId: builtin.id, patch: { label: "Mine" } })).rejects.toMatchObject(
    refusal(CONNECTION_OP_CODES.providerNotAdminRow),
  );
  expect(await caller.connection.adminProviders()).toEqual([expect.objectContaining({ provider: HOSTED })]);
});

test("an edit's server quirks round-trip through the update verb, no declared path can name a host, and the endpoint stays put", async () => {
  await using root = await newRoot();
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.createAdminProvider({ provider: HOSTED_INPUT });
  const quirks = { rerankPath: "/rerank", keyCheckPath: "/v1/me", sleep: { isSleepingPath: "/is_sleeping", wakePath: "/wake_up" }, concurrency: { embed: 2 } };

  const edited = await caller.connection.updateAdminProvider({ providerId: HOSTED.id, patch: { features: quirks } });
  expect(edited.provider.features).toEqual(quirks);
  expect(nonEmpty(await caller.connection.adminProviders())[0].provider.features).toEqual(quirks);
  // Only the quirks moved: the endpoint users' keys ride to is the one the row was created with.
  expect(edited.provider).toMatchObject({
    baseUrl: HOSTED.baseUrl,
    routes: [{ wire: primaryRoute(HOSTED).wire, dialect: primaryRoute(HOSTED).dialect }],
    auth: HOSTED.auth,
  });

  // Every declared path rides the row's key, so none may carry a host, another origin, a dot segment or an @ userinfo.
  const hostile = ["//evil.test/rerank", "https://evil.test/rerank", "/a/../b", "/x@evil.test", "/x\\evil.test", "/x%2F..%2Fy", "rerank"];
  for (const path of hostile) {
    for (const features of [{ rerankPath: path }, { keyCheckPath: path }, { betaChatPath: path }, { sleep: { isSleepingPath: path, wakePath: "/wake_up" } }]) {
      const where = `${path} in ${Object.keys(features)[0]}`;
      // The wire parse refuses it at the router. The domain verb takes a parsed patch, so a caller that skips the router
      // cannot hand it an unparsed path (`tests/contracts/inference/declared-path.test-d.ts`).
      await expect(caller.connection.updateAdminProvider({ providerId: HOSTED.id, patch: { features } }), where).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  }
  expect(nonEmpty(await caller.connection.adminProviders())[0].provider.features).toEqual(quirks);

  const cleared = await caller.connection.updateAdminProvider({ providerId: HOSTED.id, patch: { features: null } });
  expect(cleared.provider).not.toHaveProperty("features");
});

test("an edit of a multi-route row lands each route's change on the route it names, and refuses a route the row lacks", async () => {
  await using root = await newRoot();
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.connection.createAdminProvider({ provider: ROUTED });
  const [chat, messages] = nonEmpty(ROUTED.routes.map(adminRouteMatchOf));
  if (messages === undefined) {
    throw new Error("the routed row has two routes");
  }
  // The second route is edited by its identity, whatever its place; the first stays exactly as stored.
  const edited = await caller.connection.updateAdminProvider({
    providerId: ROUTED.id,
    patch: { label: "Acme renamed", routes: [{ match: messages, serves: ["chat"] }] },
  });
  expect(edited.provider.label).toBe("Acme renamed");
  expect(edited.provider.routes).toEqual([ROUTED.routes[0], { ...ROUTED.routes[1], serves: ["chat"] }]);
  // Both routes in one patch, each by its own identity.
  const both = await caller.connection.updateAdminProvider({
    providerId: ROUTED.id,
    patch: {
      routes: [
        { match: messages, serves: null },
        { match: chat, serves: ["summarize"] },
      ],
    },
  });
  expect(both.provider.routes).toEqual([{ ...ROUTED.routes[0], serves: ["summarize"] }, ROUTED.routes[1]]);
  // A match the row no longer holds (here: an api set the editor read before another admin changed it) patches nothing.
  const stale = { ...messages, apis: ["chat-completions" as const] };
  await expect(caller.connection.updateAdminProvider({ providerId: ROUTED.id, patch: { routes: [{ match: stale, serves: ["chat"] }] } })).rejects.toMatchObject(
    refusal(CONNECTION_OP_CODES.providerRouteMissing),
  );
  expect(nonEmpty(await caller.connection.adminProviders())[0].provider.routes).toEqual(both.provider.routes);
  // Two edits of one route in one patch are refused whole, so neither lands with the other unapplied.
  await expect(
    caller.connection.updateAdminProvider({
      providerId: ROUTED.id,
      patch: {
        routes: [
          { match: messages, serves: ["chat"] },
          { match: messages, serves: ["summarize"] },
        ],
      },
    }),
  ).rejects.toMatchObject(refusal(CONNECTION_OP_CODES.providerRowInvalid));
  expect(nonEmpty(await caller.connection.adminProviders())[0].provider.routes).toEqual(both.provider.routes);
});

test("a label carrying the connection label separator is refused on create and on edit, and a clean label is the control", async () => {
  await using root = await newRoot();
  const caller = await root.internalCallerFor(root.ownerId);
  const spoof = `Acme${CONNECTION_LABEL_SEPARATOR}${PRIVATE_HOST}`;
  const refused = refusal(CONNECTION_OP_CODES.providerLabelSeparator);

  await expect(caller.connection.createAdminProvider({ provider: { ...HOSTED_INPUT, label: spoof } })).rejects.toMatchObject(refused);
  // The bare dot is refused too, so removing the spaces around it does not slip a lookalike past.
  await expect(
    caller.connection.createAdminProvider({ provider: { ...HOSTED_INPUT, label: `Acme${CONNECTION_LABEL_SEPARATOR.trim()}${PRIVATE_HOST}` } }),
  ).rejects.toMatchObject(refused);
  expect(await caller.connection.adminProviders()).toEqual([]);

  await caller.connection.createAdminProvider({ provider: HOSTED_INPUT });
  await expect(caller.connection.updateAdminProvider({ providerId: HOSTED.id, patch: { label: spoof } })).rejects.toMatchObject(refused);
  const edited = await caller.connection.updateAdminProvider({ providerId: HOSTED.id, patch: { label: "Acme Cloud" } });
  expect(edited.provider.label).toBe("Acme Cloud");
  expect(nonEmpty(await caller.connection.adminProviders())[0].provider.label).toBe("Acme Cloud");
});

// The separator check walks every code point, so the label's bound is what keeps one write from holding the event loop.
test("a label past the admin cap is refused at the router on create and on edit, and a label at the cap is the control", async () => {
  await using root = await newRoot();
  const caller = await root.internalCallerFor(root.ownerId);
  const longest = "A".repeat(ADMIN_PROVIDER_LABEL_MAX_CHARS);
  const tooLong = `${longest}A`;
  const tooBig = (field: string): object => ({
    code: "BAD_REQUEST",
    cause: expect.objectContaining({ issues: [expect.objectContaining({ code: "too_big", path: [field, "label"] })] }),
  });

  await expect(caller.connection.createAdminProvider({ provider: { ...HOSTED_INPUT, label: tooLong } })).rejects.toMatchObject(tooBig("provider"));
  expect(await caller.connection.adminProviders()).toEqual([]);

  const created = await caller.connection.createAdminProvider({ provider: { ...HOSTED_INPUT, label: longest } });
  expect(created.provider.label).toBe(longest);
  await expect(caller.connection.updateAdminProvider({ providerId: HOSTED.id, patch: { label: tooLong } })).rejects.toMatchObject(tooBig("patch"));
  expect(nonEmpty(await caller.connection.adminProviders())[0].provider.label).toBe(longest);
});

// Each class of lookalike of the separator's dot, as code points so no editor or formatter folds one into another.
const DOT_LOOKALIKES: Readonly<Record<"confusable" | "width" | "case" | "composite" | "spaced", readonly (readonly number[])[]>> = {
  // UTS 39 confusables whose prototype is the middle dot. U+0387 also normalizes to the real separator.
  confusable: [[0x03_87], [0x20_22], [0x20_27], [0x22_19], [0x22_c5], [0x30_fb], [0xa7_8f], [0x14_27], [0x16_eb], [0x2e_31], [0x1_01_01]],
  // The halfwidth katakana middle dot reaches the dot only through its compatibility form.
  width: [[0xff_65]],
  // A capital and a small L with middle dot decompose to a letter and the real separator.
  case: [[0x01_3f], [0x01_40]],
  // A sign that draws several dots, and a syllable drawn as a dot beside a letter.
  composite: [[0x22_ef], [0x14_44]],
  // A lookalike between a no-break space and a thin space, which display as the separator's own spaces.
  spaced: [[0x00_a0, 0x30_fb, 0x20_09]],
};

test("every lookalike of the separator's dot is refused on create and on edit, and labels with other punctuation are the control", async () => {
  await using root = await newRoot();
  const caller = await root.internalCallerFor(root.ownerId);
  const refused = refusal(CONNECTION_OP_CODES.providerLabelSeparator);
  const lookalikes = Object.entries(DOT_LOOKALIKES).flatMap(([kind, rows]) => rows.map((points) => ({ kind, mark: String.fromCodePoint(...points) })));
  expect(lookalikes.length).toBeGreaterThan(Object.keys(DOT_LOOKALIKES).length);

  for (const { kind, mark } of lookalikes) {
    const label = `Acme${mark}${PRIVATE_HOST}`;
    await expect(caller.connection.createAdminProvider({ provider: { ...HOSTED_INPUT, label } }), kind).rejects.toMatchObject(refused);
  }
  expect(await caller.connection.adminProviders()).toEqual([]);

  // Punctuation that is not a dot lookalike stays legal: a full stop, a hyphen, an em dash and a slash.
  const created = await caller.connection.createAdminProvider({ provider: { ...HOSTED_INPUT, label: "Acme.cloud - EU — v1/beta" } });
  expect(created.provider.label).toBe("Acme.cloud - EU — v1/beta");
  for (const { kind, mark } of lookalikes) {
    const label = `Acme${mark}${PRIVATE_HOST}`;
    await expect(caller.connection.updateAdminProvider({ providerId: HOSTED.id, patch: { label } }), kind).rejects.toMatchObject(refused);
  }
  expect(nonEmpty(await caller.connection.adminProviders())[0].provider.label).toBe("Acme.cloud - EU — v1/beta");
});

test("a removed row leaves a member's connection listed, the picker stops offering it, and the member's chat role reads no connection", async () => {
  await using root = await newRoot();
  const member = await root.actor();
  const ownerCaller = await root.internalCallerFor(root.ownerId);
  const memberCaller = await root.internalCallerFor(member.id);
  await ownerCaller.connection.createAdminProvider({ provider: ENDPOINT_INPUT });
  const connection = await memberCaller.connection.create({ providerId: ENDPOINT.id, credentialId: null, baseUrl: `https://${BOX_HOST}`, model: MODEL });
  await memberCaller.connection.setBinding({ task: "chat", connectionId: connection.id });
  expect(nonEmpty(await ownerCaller.connection.adminProviders())[0].connectionCount).toBe(1);
  await expect(memberCaller.connection.resolveChatCapability()).resolves.toMatchObject({ route: { provider: ENDPOINT.id } });

  await ownerCaller.connection.removeAdminProvider({ providerId: ENDPOINT.id });

  expect(await ownerCaller.connection.adminProviders()).toEqual([]);
  // The row stays the member's, labelled by its bare provider id now that no registry row names it.
  expect(await memberCaller.connection.get({ connectionId: connection.id })).toMatchObject({ id: connection.id, providerLabel: ENDPOINT.id });
  expect((await memberCaller.connection.list()).map((row) => row.id)).toContain(connection.id);
  const offered = (await memberCaller.connection.providersAvailable()).map((entry) => entry.provider.id);
  expect(offered).not.toContain(ENDPOINT.id);
  expect(offered).toContain(nonEmpty([...BUILTIN_PROVIDERS])[0].id);
  await expect(memberCaller.connection.resolveChatCapability()).rejects.toMatchObject(refusal(CONNECTION_OP_CODES.roleModelUnset));
  await expect(ownerCaller.connection.removeAdminProvider({ providerId: ENDPOINT.id })).rejects.toMatchObject(refusal(CONNECTION_OP_CODES.providerNotAdminRow));
});

test("creating, editing and removing a row each announce connectionsChanged to every enabled user, a user with no connection included", async () => {
  await using root = await newRoot();
  await using watching = new AsyncDisposableStack();
  const member = await root.actor();
  const bystander = await root.actor();
  const disabled = await root.actor({ enabled: false });
  const ownerCaller = await root.internalCallerFor(root.ownerId);
  const memberCaller = await root.internalCallerFor(member.id);
  const bystanderCaller = await root.internalCallerFor(bystander.id);

  const stop = new AbortController();
  const traces = new Map<UserId, UserBusEvent[]>([root.ownerId, member.id, bystander.id, disabled.id].map((userId) => [userId, []]));
  const loops = [...traces].map(async ([userId, seen]) => {
    for await (const event of root.app.liveBuses.user.subscribeUserEvents(userId, stop.signal)) {
      seen.push(event);
    }
  });
  watching.defer(async () => {
    stop.abort();
    await Promise.allSettled(loops);
  });
  const offered = async (caller: typeof bystanderCaller): Promise<string[]> => (await caller.connection.providersAvailable()).map((entry) => entry.provider.id);
  const enabled = [root.ownerId, member.id, bystander.id];
  const countOf = (userId: UserId): number => traces.get(userId)?.length ?? 0;
  /** Runs one admin write and waits until each enabled user holds exactly one more event than before it, all of them connectionsChanged. */
  const announces = async (write: () => Promise<unknown>): Promise<void> => {
    const before = new Map(enabled.map((userId) => [userId, countOf(userId)]));
    await write();
    for (const userId of enabled) {
      await expect.poll(() => traces.get(userId)?.slice(before.get(userId) ?? 0)).toEqual([{ type: "connectionsChanged" } satisfies UserBusEvent]);
    }
  };

  await announces(() => ownerCaller.connection.createAdminProvider({ provider: ENDPOINT_INPUT }));
  // The control: the bystander's picker offers the row the moment its event lands, and no connection of theirs names it.
  expect(await offered(bystanderCaller)).toContain(ENDPOINT.id);
  await announces(() => ownerCaller.connection.updateAdminProvider({ providerId: ENDPOINT.id, patch: { label: "Acme rack" } }));
  await memberCaller.connection.create({ providerId: ENDPOINT.id, credentialId: null, baseUrl: `https://${BOX_HOST}`, model: MODEL });
  // The member's own create is announced to them too, and the facts its first warm read ride their own event; let both
  // land so the removal's count starts clean.
  await expect
    .poll(() => traces.get(member.id)?.map((event) => event.type))
    .toEqual(["connectionsChanged", "connectionsChanged", "connectionsChanged", "connectionFactsChanged"]);
  await announces(() => ownerCaller.connection.removeAdminProvider({ providerId: ENDPOINT.id }));
  expect(await offered(bystanderCaller)).not.toContain(ENDPOINT.id);

  // A disabled account signs nobody in, so it hears nothing; the three writes above reached everyone else.
  expect(traces.get(disabled.id)).toEqual([]);
});
