// @subject packages/client/src/data/invalidation-user.ts
// The connection editor reads its row through `connection.get`, whose task list is judged against the server facts
// already held. A warm elsewhere that changes those facts tells the owner over the user bus, and the open editor reads
// its row again instead of keeping the cold answer.
import { BUILTIN_PROVIDERS, NANOGPT_PROVIDER_ID } from "@orb/contracts/inference";
import { MS_PER_WEEK } from "@orb/kit/time";
import { createShellAmbientReads, routeTrpc, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { nonEmpty, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { CONNECTION_EDITOR_TIER_TITLES } from "#client/features/credentials/lib/credentials-names.ts";
import { forwardUserEvent } from "../../../components/_forward-user-event.ts";
import type { ConnectionEditorBusStory } from "./_connection-action-groups-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connection-action-groups-stories/ConnectionEditorBusStory";
const PROVIDER = NANOGPT_PROVIDER_ID;
const MODEL = "vendor/captioner";
const LABEL = "Captioner";
const KEY = "synthetic-editor-facts-key";
const NOT_FOUND = 404;
const EDITOR_WIDTH = 390;
const NANOGPT_BASE = new URL(nonEmpty(BUILTIN_PROVIDERS.filter((provider) => provider.id === PROVIDER))[0].baseUrl ?? "");
const NANOGPT_HOST = NANOGPT_BASE.hostname;
/** The detailed list: the models route under the row's own base path. */
const DETAILED_LIST = `${NANOGPT_BASE.pathname}/models`;

/** NanoGPT's detailed list, stating the model's input as `input` reads it now; its embedding and rerank lists are empty. */
function nanoGpt(input: { current: readonly string[] }): typeof fetch {
  return (request, init) => {
    const url = new URL(new Request(request, init).url);
    if (url.pathname === DETAILED_LIST) {
      return Promise.resolve(
        Response.json({
          data: [{ id: MODEL, ["context_length"]: 32_000, architecture: { ["input_modalities"]: input.current, ["output_modalities"]: ["text"] } }],
        }),
      );
    }
    if (url.pathname.endsWith("-models")) {
      return Promise.resolve(Response.json({ data: [] }));
    }
    return Promise.resolve(new Response("{}", { status: NOT_FOUND }));
  };
}

test("a warm elsewhere that changes the row's facts makes the open editor read its row again", async ({ mount, page }) => {
  const input: { current: readonly string[] } = { current: ["text"] };
  await using root = await createCorpusHarness(undefined, {
    startJobs: false,
    providerFetch: nanoGpt(input),
    networkExecution: {
      fetch: nanoGpt(input),
      resolver: (hostname: string): Promise<string[]> =>
        hostname === NANOGPT_HOST ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`Unscripted address: ${hostname}`)),
    },
    secretBoxKey: Buffer.alloc(32, 31),
  });
  await using cleanup = new AsyncDisposableStack();
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: PROVIDER, key: KEY });
  const created = await caller.connection.create({
    providerId: PROVIDER,
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    label: LABEL,
    modelCheck: "listed",
  });
  // Every fact is held and the list agrees with the saved model before the editor opens, so it writes nothing and its own
  // reads change nothing: the only event is the warm below.
  capabilityReadOf(await caller.connection.capabilities({ connectionId: created.id, reach: "full" }));
  const routes = await routeTrpc(page, {
    ...createShellAmbientReads(root.corpus.wire, root.ownerId),
    ...serveCorpusProcedures(caller, [
      "sessions.me",
      "settings.getUserSettings",
      "connection.list",
      "connection.listBindings",
      "credentials.list",
      "connection.providersAvailable",
      "connection.catalogModels",
      "connection.get",
      "connection.capabilities",
      "connection.resolveExplain",
    ]),
    "stream.attach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
    "stream.detach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
  });
  await forwardUserEvent(page, root, "connectionFactsChanged", cleanup);
  await mount<typeof ConnectionEditorBusStory>(STORY, { width: EDITOR_WIDTH });
  await page.locator('[data-slot="list-row-body"]').filter({ hasText: LABEL }).click();
  await expect(page.getByRole("button", { name: new RegExp(`^${RegExp.escape(CONNECTION_EDITOR_TIER_TITLES.advanced)}`, "u") })).toBeVisible();
  const opened = routes.count("connection.get");
  // The control: the open editor has read its row.
  expect(opened).toBeGreaterThan(0);

  // The server now states image input; past the mirror's ceiling another read warms the list again.
  input.current = ["text", "image"];
  root.clock.advance(MS_PER_WEEK);
  const warmed = capabilityReadOf(await caller.connection.capabilities({ connectionId: created.id, reach: "list" }));
  expect(warmed.capability).toMatchObject({ generation: { input: ["text", "image"] } });

  await expect.poll(() => routes.count("connection.get")).toBeGreaterThan(opened);
});
