// @subject packages/client/src/data/invalidation-user.ts
// The Model roles readout judges a role against the server facts already held, so a warm that changes those facts (a
// turn, the editor's capability read, an inspection) refreshes it through the user bus: the Needs rail moves from the
// cold answer to the warmed one with no other refetch.
import { ROLE_ROWS_ORDERED } from "@orb/client/lib";
import { BUILTIN_PROVIDERS } from "@orb/contracts/inference";
import { MS_PER_WEEK } from "@orb/kit/time";
import { createShellAmbientReads, routeTrpc, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { nonEmpty } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { forwardUserEvent } from "../../../components/_forward-user-event.ts";
import type { ModelRolesBusStory } from "./_model-roles-stories.tsx";

const STORY = "tests/client/features/credentials/components/_model-roles-stories/ModelRolesBusStory";
const PROVIDER = "nanogpt";
const MODEL = "vendor/captioner";
const KEY = "synthetic-facts-warm-key";
const CAPTION_CLAUSE = "image input";
const DETAILED_LIST = "/api/v1/models";
const NOT_FOUND = 404;
const PUBLIC_ADDRESS = "93.184.215.14";
const NANOGPT_HOST = new URL(nonEmpty(BUILTIN_PROVIDERS.filter((provider) => provider.id === PROVIDER))[0].baseUrl ?? "").hostname;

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

function utilityRole(): (typeof ROLE_ROWS_ORDERED)[number] {
  const row = ROLE_ROWS_ORDERED.find((candidate) => candidate.task === "summarize");
  if (row === undefined) {
    throw new Error("Model roles carries no Utility row");
  }
  return row;
}

test("a warm that finds the model sees images moves the Utility role's image-input clause from unmet to met", async ({ mount, page }) => {
  const input: { current: readonly string[] } = { current: ["text"] };
  await using root = await createCorpusHarness(undefined, {
    startJobs: false,
    providerFetch: nanoGpt(input),
    networkExecution: {
      fetch: nanoGpt(input),
      resolver: (hostname: string): Promise<string[]> =>
        hostname === NANOGPT_HOST ? Promise.resolve([PUBLIC_ADDRESS]) : Promise.reject(new Error(`Unscripted address: ${hostname}`)),
    },
    secretBoxKey: Buffer.alloc(32, 29),
  });
  await using cleanup = new AsyncDisposableStack();
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: PROVIDER, key: KEY });
  const created = await caller.connection.create({ providerId: PROVIDER, credentialId: credential.id, baseUrl: null, model: MODEL, allowBackground: true });
  await caller.connection.setBinding({ task: "summarize", connectionId: created.id });
  await routeTrpc(page, {
    ...createShellAmbientReads(root.corpus.wire, root.ownerId),
    ...serveCorpusProcedures(caller, [
      "sessions.me",
      "search.spaceStatus",
      "workloads.list",
      "connection.list",
      "connection.listBindings",
      "connection.providersAvailable",
      "preset.list",
    ]),
    "stream.attach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
    "stream.detach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
  });
  await forwardUserEvent(page, root, "connectionFactsChanged", cleanup);
  await mount<typeof ModelRolesBusStory>(STORY, {});

  const role = utilityRole();
  const clause = role.requirements.find((requirement) => requirement.label === CAPTION_CLAUSE);
  if (clause === undefined) {
    throw new Error(`the Utility role states no ${CAPTION_CLAUSE} clause`);
  }
  const group = page.getByRole("group", { name: role.heading, exact: true });
  // The cold answer: the held list says the model reads text only.
  await expect(group.getByText(`${clause.label}: ${clause.unmet}`, { exact: true })).toBeVisible();

  // The server now states image input; past the mirror's ceiling the editor's capability read warms the list again.
  input.current = ["text", "image"];
  root.clock.advance(MS_PER_WEEK);
  const warmed = await caller.connection.capabilities({ connectionId: created.id, listFacts: true });
  // The control: the warm itself read the new answer, so a rail that stays unmet is a readout nobody refreshed.
  expect(warmed.capability).toMatchObject({ generation: { input: ["text", "image"] } });

  await expect(group.getByText(clause.label, { exact: true })).toBeVisible();
  await expect(group.getByText(`${clause.label}: ${clause.unmet}`, { exact: true })).toHaveCount(0);
});
