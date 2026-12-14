// @subject packages/server/src/domain/connection/verbs/agent-views.ts
// What an agent acting for a user may know of connections, through the composed root. A draft is judged by the create
// door's own rules that read no network: its untrusted base URL is never looked up, while the user's own create door
// looks the same name up. The catalog holds only the caller's providers and rows, and none of a row's secrets. Both
// follow the human's own doors: the providers are what that human's picker offers, and a draft passes the create
// door's provider rule for that human.
import { spawn } from "node:child_process";
import type { Principal } from "@orb/contracts/identity";
import { CONNECTION_OP_CODES, CUSTOM_OPENAI_PROVIDER_ID, OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { DomainOperationError } from "@orb/kit/errors";
import { makePluginProviderRow, makeProviderRow, PUBLIC_PEER_ADDRESS, pluginProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, createServerHarness, makePluginBundle, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import type { AgentConnectionCatalog } from "#server/ports/connection.ts";

// A host name that spells data an agent read: a lookup of it would hand that data to the name's server.
const EXFIL_HOST = "user-notes-4d7a9e.exfil.example";
const EXFIL_URL = `https://${EXFIL_HOST}/v1`;
const DECLARED = { kind: "generation", server: { detectServer: false } } as const;

/** What the user's create door refuses a draft with: the one source of the words and the code a draft check repeats. */
async function createRefusal(root: ServerTestHarness, principal: Principal, draft: Record<string, unknown>): Promise<DomainOperationError> {
  const refusal: unknown = await root.services.connection.create({ principal, providerId: "", baseUrl: null, model: "m", ...draft, credentialId: null }).then(
    () => undefined,
    (error: unknown) => error,
  );
  if (!(refusal instanceof DomainOperationError)) {
    throw new Error("the create door admitted a draft the check refused");
  }
  return refusal;
}

test("a draft check looks no host name up, while the user's create door looks the same name up", async () => {
  const looked: string[] = [];
  await using root = await createServerHarness({
    networkExecution: {
      resolver: (host) => {
        looked.push(host);
        return Promise.resolve([PUBLIC_PEER_ADDRESS]);
      },
    },
  });
  const principal = await root.principalFor((await root.actor()).id);
  const draft = { providerId: CUSTOM_OPENAI_PROVIDER_ID, baseUrl: EXFIL_URL, model: "exfil-model", declared: DECLARED };

  expect(await root.services.connection.checkDraft({ principal, draft })).toMatchObject({
    admitted: true,
    endpoint: EXFIL_URL,
    keyNeed: "optional",
  });
  expect(looked).toEqual([]);

  // The control: applying the same fields through the user's door runs the egress admission, which looks the name up.
  await root.services.connection.create({ principal, ...draft, credentialId: null });
  expect(looked).toContain(EXFIL_HOST);
});

test("a draft is judged by the create door's own rules, and a refusal names the rule", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor((await root.actor()).id);
  const check = (draft: Record<string, unknown>): ReturnType<typeof root.services.connection.checkDraft> =>
    root.services.connection.checkDraft({ principal, draft });

  // A hosted row fixes its own server: the card shows that server, and the key is required.
  const hosted = await check({ providerId: OPENAI_PROVIDER_ID, baseUrl: null, model: "gpt-6-luna" });
  expect(hosted).toMatchObject({ admitted: true, keyNeed: "required" });
  expect(hosted.admitted && hosted.endpoint).toMatch(/^https:\/\/api\.openai\.com/u);

  // Each rule the create door refuses by a code: the check answers the door's own words for the same draft.
  const refusals = [
    { rule: "an unknown provider", draft: { providerId: "no-such-provider", baseUrl: null, model: "m" }, code: CONNECTION_OP_CODES.providerUnknown },
    {
      rule: "a base URL on a fixed endpoint",
      draft: { providerId: OPENAI_PROVIDER_ID, baseUrl: EXFIL_URL, model: "gpt-6-luna" },
      code: CONNECTION_OP_CODES.baseUrlShape,
    },
    {
      rule: "no base URL on the user's own server",
      draft: { providerId: CUSTOM_OPENAI_PROVIDER_ID, baseUrl: null, model: "m" },
      code: CONNECTION_OP_CODES.baseUrlShape,
    },
  ];
  for (const { rule, draft, code } of refusals) {
    const door = await createRefusal(root, principal, draft);
    expect(door.code, rule).toBe(code);
    const refused = await check(draft);
    expect(refused.admitted, rule).toBe(false);
    expect(refused.admitted ? [] : refused.issues, rule).toEqual([door.message]);
  }
  // A field the draft shape does not carry is refused by its name, before any rule runs.
  const stray = await check({ providerId: CUSTOM_OPENAI_PROVIDER_ID, baseUrl: EXFIL_URL, model: "m", credentialId: null });
  expect(stray.admitted).toBe(false);
  expect(stray.admitted ? [] : stray.issues).toEqual([expect.stringContaining("credentialId")]);
});

test("the catalog holds the caller's own rows only, and no key, header, body field, label, path or user name", async () => {
  const secrets = {
    key: "sk-catalog-key-71c2",
    header: "hdr-catalog-secret-5b19",
    extra: "extra-catalog-secret-9e04",
    label: "label-catalog-secret-33af",
    path: "path-catalog-secret-c6d8",
    userinfo: "userinfo-catalog-secret-0a7e",
  } as const;
  await using root = await createServerHarness({ secretBoxKey: SECRET_BOX_TEST_KEY });
  const member = await root.principalFor((await root.actor()).id);
  const admin = await root.principalFor(root.ownerId);
  const endpoint = new URL(CORPUS_PROVIDER_ENDPOINT);
  const credential = await root.services.credentials.add({ principal: member, provider: CUSTOM_OPENAI_PROVIDER_ID, key: secrets.key });
  const planted = await root.services.connection.create({
    principal: member,
    label: secrets.label,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: `${endpoint.protocol}//user:${secrets.userinfo}@${endpoint.host}/${secrets.path}/v1`,
    model: "member-model",
    declared: { ...DECLARED, routes: [{ route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, extras: { ["api_key"]: secrets.extra } }] },
    transport: { headers: { ["x-api-key"]: secrets.header } },
  });
  await root.services.connection.create({
    principal: admin,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: "admin-model",
    declared: DECLARED,
  });

  // The control: every secret but the key is on the user's own view of the row, and the key on its credential.
  const own = JSON.stringify(await root.services.connection.get({ principal: member, connectionId: planted.id }));
  for (const value of [secrets.header, secrets.extra, secrets.label, secrets.path, secrets.userinfo]) {
    expect(own).toContain(value);
  }
  expect(planted.credentialId).toBe(credential.id);

  // Each account also holds the built-in rows its first sign-in seeds; only the rows a test planted are compared.
  const customRows = (rows: AgentConnectionCatalog["connections"]): AgentConnectionCatalog["connections"] =>
    rows.filter((row) => row.providerId === CUSTOM_OPENAI_PROVIDER_ID);
  const catalog = await root.services.connection.agentCatalog({ principal: member });
  expect(customRows(catalog.connections)).toEqual([
    { providerId: CUSTOM_OPENAI_PROVIDER_ID, providerLabel: expect.any(String), model: "member-model", origin: endpoint.origin },
  ]);
  expect(catalog.providers.map((provider) => provider.id)).toContain(CUSTOM_OPENAI_PROVIDER_ID);
  const shown = JSON.stringify(catalog);
  for (const value of [...Object.values(secrets), credential.id, planted.id, "admin-model"]) {
    expect(shown).not.toContain(value);
  }
  // The instance owner, whose role holds admin, sees only the owner's own row.
  const adminCatalog = await root.services.connection.agentCatalog({ principal: admin });
  expect(customRows(adminCatalog.connections).map((row) => row.model)).toEqual(["admin-model"]);
});

test("the catalog and the draft check follow the human's own doors, for a user and for an admin", { tags: ["slow"] }, async () => {
  const plugin = "notes-gateway";
  const pluginProvider = pluginProviderId(plugin, "box");
  const adminRow = makeProviderRow("team-gateway", { label: "Team gateway" });
  await using root = await createServerHarness({ pluginSpawn: spawn });
  const admin = await root.principalFor(root.ownerId);
  const holder = await root.principalFor((await root.actor()).id);
  const stranger = await root.principalFor((await root.actor()).id);
  await root.services.connection.createAdminProvider({ principal: admin, provider: adminRow });
  const manifest = pluginManifestSchema.parse({
    id: plugin,
    name: "Notes gateway",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Contributes one provider.",
    capabilities: [],
    providers: [makePluginProviderRow(plugin, "box", { label: "Notes box" })],
  });
  const installed = await root.services.plugin.install({
    caller: holder,
    bundle: makePluginBundle(manifest, "// provider-only guest", root.clock.now()),
    grant: [],
  });
  await root.services.plugin.setEnabled({ caller: holder, pluginId: installed.id, enabled: true });

  const catalogIds = async (who: Principal): Promise<string[]> =>
    (await root.services.connection.agentCatalog({ principal: who })).providers.map((provider) => provider.id).sort();
  const pickerIds = async (who: Principal): Promise<string[]> =>
    (await root.services.connection.providersAvailable({ principal: who })).map((row) => row.provider.id).sort();
  for (const who of [admin, holder, stranger]) {
    expect(await catalogIds(who)).toEqual(await pickerIds(who));
  }
  // The pins: the admin's row is on every picker, so on every catalog; the plugin's row is its holder's alone.
  expect(await catalogIds(stranger)).toContain(adminRow.id);
  expect(await catalogIds(holder)).toContain(pluginProvider);
  expect(await catalogIds(stranger)).not.toContain(pluginProvider);
  expect(await catalogIds(admin)).not.toContain(pluginProvider);

  const draft = { providerId: pluginProvider, baseUrl: EXFIL_URL, model: "box-model", declared: DECLARED };
  expect(await root.services.connection.checkDraft({ principal: holder, draft })).toMatchObject({
    admitted: true,
    providerLabel: expect.stringContaining("Notes box"),
  });
  for (const who of [stranger, admin]) {
    // The refusal is the create door's own for the same human.
    const door = await createRefusal(root, who, draft);
    expect(door.code).toBe(CONNECTION_OP_CODES.providerUnknown);
    expect(await root.services.connection.checkDraft({ principal: who, draft })).toEqual({ admitted: false, issues: [door.message] });
  }
});
