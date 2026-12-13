// @subject packages/client/src/features/credentials/components/add-connection-provider-fields.tsx
// An own server that wants a header on every request (a gateway token, an API version) is added through the dialog:
// the dialog's model list sends the typed headers, so a server that refuses a headerless read lists, and the saved
// connection keeps them as its transport headers. A headerless draft is refused by that same server, so the list a
// person sees is the proof the header rode the read.
import { CUSTOM_OPENAI_PROVIDER_ID, providerDisplayLabel } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { nonEmpty } from "@orb/testkit/iso";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { Locator, Page, PlaywrightTestArgs } from "@playwright/test";
import { ADD_CONNECTION_NAME, CONNECTION_PROVIDER_FIELD_NAME } from "#client/features/credentials/lib/connections-copy.ts";
import {
  CONNECTION_HEADERS_FIELD_NAME,
  CONNECTION_SERVER_URL_FIELD_NAME,
  LIST_MODELS_NAME,
  OWN_SERVER_COPY,
} from "#client/features/credentials/lib/credentials-names.ts";
import type { ConnectionsListStory } from "./_connections-list-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-list-stories/ConnectionsListStory";
const READS = [
  "sessions.me",
  "settings.getUserSettings",
  "connection.list",
  "connection.listBindings",
  "connection.setBinding",
  "credentials.list",
  "credentials.add",
  "credentials.storageStatus",
  "connection.providersAvailable",
  "connection.draftCatalogModels",
  "connection.catalogModels",
  "connection.create",
  "connection.capabilities",
  "connection.resolveExplain",
  "connection.update",
  "connection.get",
  "connection.embedSpaceChangePreview",
  "search.spaceStatus",
] as const;
const GATEWAY_HOST = "gateway.example.com";
const GATEWAY_URL = `https://${GATEWAY_HOST}/v1`;
const GATEWAY_PROVIDER = CUSTOM_OPENAI_PROVIDER_ID;
const GATEWAY_MODEL = "vendor/gated-model";
const TOKEN_HEADER = "X-Gateway-Token";
const TOKEN = "synthetic-gateway-token";
const PUBLIC_ADDRESS = "93.184.215.14";

/** The gateway: it lists its model only for a request that carries its token, and records which requests did. */
function gatewayServers(seen: { readonly listed: boolean[] }): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (request.method === "GET" && url.hostname === GATEWAY_HOST && url.pathname === "/v1/models") {
      const carried = request.headers.get(TOKEN_HEADER) === TOKEN;
      seen.listed.push(carried);
      return Promise.resolve(
        carried ? Response.json({ object: "list", data: [{ id: GATEWAY_MODEL, object: "model" }] }) : new Response("{}", { status: HTTP_STATUS.unauthorized }),
      );
    }
    return Promise.resolve(new Response("{}", { status: HTTP_STATUS.notFound }));
  };
}

type Root = Awaited<ReturnType<typeof createServerHarness>>;

function gatewayRootOptions(servers: typeof fetch): Parameters<typeof createServerHarness>[0] {
  return {
    startJobs: false,
    providerFetch: servers,
    networkExecution: {
      fetch: servers,
      resolver: (hostname: string): Promise<string[]> =>
        hostname === GATEWAY_HOST ? Promise.resolve([PUBLIC_ADDRESS]) : Promise.reject(new Error(`Unscripted address: ${hostname}`)),
    },
    secretBoxKey: Buffer.alloc(32, 23),
  };
}

/** Mounts the Connections section over `root` and opens Add connection on the gateway's own-server row, URL typed and
 *  More open, where the headers wait. */
async function openGatewayDialog(root: Root, page: Page, mount: PlaywrightTestArgs["mount"]): Promise<Locator> {
  const caller = await root.internalCallerFor(root.ownerId);
  const provider = (await caller.connection.providersAvailable()).find((entry) => entry.provider.id === GATEWAY_PROVIDER)?.provider;
  if (provider === undefined) {
    throw new Error(`The root offers no ${GATEWAY_PROVIDER} provider`);
  }
  await routeTrpc(page, serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...READS]));
  await mount<typeof ConnectionsListStory>(STORY, {});
  await page.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: CONNECTION_PROVIDER_FIELD_NAME, exact: true }).click();
  await page
    .getByRole("option", { name: providerDisplayLabel(provider) })
    .first()
    .click();
  await dialog.getByLabel(CONNECTION_SERVER_URL_FIELD_NAME, { exact: true }).fill(GATEWAY_URL);
  await dialog.getByRole("button", { name: OWN_SERVER_COPY.more, exact: true }).click();
  return dialog;
}

test("a gateway that wants a header lists its models and is saved with that header", async ({ mount, page }) => {
  const seen: { listed: boolean[] } = { listed: [] };
  await using root = await createServerHarness(gatewayRootOptions(gatewayServers(seen)));
  const dialog = await openGatewayDialog(root, page, mount);
  const listModels = dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true });

  // Control: with no header the gateway refuses the read, so no model is offered.
  await listModels.click();
  await expect.poll(() => seen.listed).toEqual([false]);
  await expect(dialog.getByRole("option", { name: new RegExp(GATEWAY_MODEL, "u") })).toHaveCount(0);

  await dialog.getByLabel(CONNECTION_HEADERS_FIELD_NAME, { exact: true }).fill(`${TOKEN_HEADER}: ${TOKEN}`);
  await listModels.click();
  await expect(dialog.getByRole("option", { name: new RegExp(GATEWAY_MODEL, "u") })).toBeVisible();
  expect(seen.listed.at(-1)).toBe(true);

  await dialog.getByRole("option", { name: new RegExp(GATEWAY_MODEL, "u") }).click();
  await dialog.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true }).click();
  const caller = await root.internalCallerFor(root.ownerId);
  await expect
    .poll(async () => (await caller.connection.list()).find((row) => row.providerId === GATEWAY_PROVIDER)?.transport)
    .toEqual({ headers: { [TOKEN_HEADER]: TOKEN } });
});

test("a header line with no colon is refused on the field and nothing is saved until it is fixed", async ({ mount, page }) => {
  const seen: { listed: boolean[] } = { listed: [] };
  await using root = await createServerHarness(gatewayRootOptions(gatewayServers(seen)));
  const dialog = await openGatewayDialog(root, page, mount);
  const headers = dialog.getByLabel(CONNECTION_HEADERS_FIELD_NAME, { exact: true });
  const add = dialog.getByRole("button", { name: ADD_CONNECTION_NAME, exact: true });
  const caller = await root.internalCallerFor(root.ownerId);

  await headers.fill(`${TOKEN_HEADER} ${TOKEN}`);
  await add.click();
  await expect(headers).toHaveAttribute("aria-invalid", "true");
  expect(nonEmpty(await caller.connection.list()).filter((row) => row.providerId === GATEWAY_PROVIDER)).toEqual([]);

  // Positive control: the same header written as `Name: value` is accepted, lists the gateway's model and is saved.
  await headers.fill(`${TOKEN_HEADER}: ${TOKEN}`);
  await dialog.getByRole("button", { name: LIST_MODELS_NAME, exact: true }).click();
  await dialog.getByRole("option", { name: new RegExp(GATEWAY_MODEL, "u") }).click();
  await add.click();
  await expect
    .poll(async () => (await caller.connection.list()).find((row) => row.providerId === GATEWAY_PROVIDER)?.transport)
    .toEqual({ headers: { [TOKEN_HEADER]: TOKEN } });
});
