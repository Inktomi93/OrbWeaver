// @subject packages/client/src/features/credentials/components/connection-editor-purpose.tsx
import { connectionSummary, factRowId, ROLE_ROWS_ORDERED } from "@orb/client/lib";
import type { RoutableTask } from "@orb/contracts/inference";
import { builtinProvider, OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { createShellAmbientReads, routeAuthConfig, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
  createServerHarness,
} from "@orb/testkit/node/composed";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import type { Locator, PlaywrightTestArgs } from "@playwright/test";
import type { ConnectionsListStory } from "./_connections-list-stories.tsx";

const STORY = "tests/client/features/credentials/components/_connections-list-stories/ConnectionsListStory";
const SERVED = [
  "sessions.me",
  "settings.getUserSettings",
  "connection.list",
  "connection.listBindings",
  "connection.providersAvailable",
  "connection.catalogModels",
  "connection.get",
  "connection.capabilities",
  "connection.resolveExplain",
  "connection.embedSpaceChangePreview",
  // The editor records its own model check once the catalog answers.
  "connection.update",
  "credentials.list",
  "credentials.storageStatus",
] as const;

function roleLabel(task: RoutableTask): string {
  const row = ROLE_ROWS_ORDERED.find((candidate) => candidate.task === task);
  if (row === undefined) {
    throw new Error(`Model roles has no ${task} row`);
  }
  return row.label;
}

// Each case opens the connection the corpus binds to `serves` and names a role of another kind it must not list.
const CASES = [
  { model: "a chat model", serves: "chat", foreign: "embed" },
  { model: "an embedding model", serves: "embed", foreign: "chat" },
] as const satisfies readonly { readonly model: string; readonly serves: RoutableTask; readonly foreign: RoutableTask }[];

for (const { model, serves, foreign } of CASES) {
  test(`the Purpose section of ${model} states its kind and lists only the roles it can serve`, async ({ corpus, mount, page }) => {
    const provider = createCorpusProviderExecution({
      modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL],
      embedding: CORPUS_EMBEDDING_VECTOR,
      structuredReplies: new Map(),
      chatText: (): never => {
        throw new Error("The Purpose section must not request a chat completion");
      },
      images: [],
    });
    await using root = await createCorpusHarness(undefined, { providerFetch: provider.execute, startJobs: false });
    const caller = await root.internalCallerFor(root.ownerId);
    const bindings = await caller.connection.listBindings();
    const connectionId = bindings.find((binding) => binding.task === serves)?.binding?.connectionId;
    if (connectionId === null || connectionId === undefined) {
      throw new Error(`The corpus binds no connection to ${serves}`);
    }
    const connection = await caller.connection.get({ connectionId });
    const view = capabilityReadOf(await caller.connection.capabilities({ reach: "full", connectionId }));
    const servable = ROLE_ROWS_ORDERED.filter((row) => view.tasks.includes(row.task)).map((row) => row.label);
    expect(servable).toContain(roleLabel(serves));
    expect(servable).not.toContain(roleLabel(foreign));

    await routeTrpc(page, { ...createShellAmbientReads(corpus, root.ownerId), ...serveCorpusProcedures(caller, SERVED) });
    await mount<typeof ConnectionsListStory>(STORY, {});
    // The list is taller than the story's column, so the row opens from the keyboard, where its place on screen does not matter.
    const listRow = page.getByRole("button", { name: connectionSummary(connection), exact: true });
    await listRow.focus();
    await listRow.press("Enter");

    await expect(page.locator('[data-slot="connection-kind-verdict"]').getByRole("combobox")).toBeVisible();
    await expect(page.locator('[data-slot="connection-capability-rail"] [data-slot="badge"]')).toHaveText(servable);
  });
}

// A user's own sampling declaration beats a dated measurement of the same field, and the Purpose section names that
// field: the measured row says this route strips what OpenRouter's catalog lists, so a declared range is the user's
// word against a probe.
const MEASURED_ROUTE_MODEL = "anthropic/claude-opus-5.5";
// The fact the declaration states and a dated measurement also states, as the note's row handle names it.
const OVERRIDDEN_KEYS = ["generation", "sampling"] as const;
const DECLARED_OVER_MEASUREMENT = { kind: "generation", generation: { sampling: { temperature: { min: 0, max: 1 } } } } as const;

async function openRouterRow(
  declared: typeof DECLARED_OVER_MEASUREMENT | null,
): Promise<{ readonly harness: AsyncDisposable; readonly caller: object; readonly authConfig: string; readonly summary: string }> {
  const provider = builtinProvider(providerIdSchema.parse(OPENROUTER_PROVIDER_ID));
  if (provider?.baseUrl === undefined) {
    throw new Error("The warnings witness requires the hosted OpenRouter row");
  }
  const origin = new URL(provider.baseUrl).origin;
  const catalogFetch: typeof fetch = (input, init) => {
    const url = new URL(new Request(input, init).url);
    if (url.origin !== origin) {
      throw new Error(`Unexpected warnings witness physical request: ${url.origin}${url.pathname}`);
    }
    return Promise.resolve(
      Response.json({
        data: url.searchParams.has("output_modalities")
          ? []
          : [
              {
                id: MEASURED_ROUTE_MODEL,
                architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: ["text"] },
                ["supported_parameters"]: ["temperature"],
              },
            ],
      }),
    );
  };
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createServerHarness({
      secretBoxKey: Buffer.alloc(32, 17),
      startJobs: false,
      providerFetch: catalogFetch,
      networkExecution: { fetch: catalogFetch, resolver: () => Promise.resolve(["93.184.215.14"]) },
    }),
  );
  const caller = await root.internalCallerFor(root.ownerId);
  const credential = await caller.credentials.add({ provider: provider.id, key: "synthetic-warnings-key" });
  const created = await caller.connection.create({
    providerId: provider.id,
    credentialId: credential.id,
    baseUrl: null,
    model: MEASURED_ROUTE_MODEL,
    ...(declared === null ? {} : { declared }),
  });
  await caller.connection.update({ connectionId: created.id, patch: { modelCheck: "listed" } });
  const summary = connectionSummary(await caller.connection.get({ connectionId: created.id }));
  const authConfig = await (await root.http.request("/api/auth/config")).text();
  const lifetime = construction.move();
  return { harness: { [Symbol.asyncDispose]: () => lifetime.disposeAsync() }, caller, authConfig, summary };
}

async function openPurposeNotes(
  { mount, page }: Pick<PlaywrightTestArgs, "mount" | "page">,
  declared: typeof DECLARED_OVER_MEASUREMENT | null,
): Promise<{ readonly notes: Locator; readonly harness: AsyncDisposable }> {
  const opened = await openRouterRow(declared);
  await routeAuthConfig(page, opened.authConfig);
  await routeTrpc(page, serveCorpusProcedures(opened.caller, SERVED));
  await mount<typeof ConnectionsListStory>(STORY, {});
  const listRow = page.getByRole("button", { name: opened.summary, exact: true });
  await listRow.focus();
  await listRow.press("Enter");
  await expect(page.locator('[data-slot="connection-capability-rail"]')).toBeVisible();
  return { notes: page.locator('[data-slot="connection-purpose-notes"]'), harness: opened.harness };
}

test("the Purpose section names a declared field that overrides a dated measurement", async ({ mount, page }) => {
  const { notes, harness } = await openPurposeNotes({ mount, page }, DECLARED_OVER_MEASUREMENT);
  await using _harness = harness;
  await expect(notes.locator(`[data-fact="${factRowId(OVERRIDDEN_KEYS)}"]`)).toBeVisible();
});

test("the Purpose section of a connection that declares nothing carries no override line", async ({ mount, page }) => {
  const { harness } = await openPurposeNotes({ mount, page }, null);
  await using _harness = harness;
  await expect(page.locator('[data-slot="connection-capability-rail"]')).toBeVisible();
  await expect(page.locator('[data-slot="connection-purpose-notes"] [data-fact]')).toHaveCount(0);
});
