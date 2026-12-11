// @subject packages/client/src/features/discovery/components/corpus-search-results.tsx
// While semantic search cannot serve, a card search shows the server's keyword matches under a status line that names the
// cause, and asks again on its own until the answer is semantic, with no reload. Each cause is a real server state: an
// encoder outage at the provider, a switch to a second encoder whose rebuild has not run, and a new account whose first
// index has not finished.

import type { SearchFallbackCause } from "@orb/contracts/search";
import { createShellAmbientReads, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_ALTERNATE_EMBED_MODEL,
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
  seedCorpusConnections,
  seedEmbeddingConnection,
} from "@orb/testkit/node/composed";
import { CORPUS_KEYWORD_FALLBACK_TEXT, CORPUS_SEARCH_DISCLOSURE_NAME } from "#client/features/discovery/lib/corpus-control-names.ts";
import { CORPUS_SEMANTIC_RETRY_MS } from "#client/features/discovery/lib/corpus-search-targets.ts";
import type { CorpusSearchControlsStory } from "./_search-controls-stories.tsx";

const STORY = "tests/client/features/discovery/surfaces/_search-controls-stories/CorpusSearchControlsStory";
const EMBEDDINGS_PATH = "/v1/embeddings";
const QUERY = "ledger keeper";
const SERVED = [
  "sessions.me",
  "connection.list",
  "connection.listBindings",
  "search.suggest",
  "search.spaceStatus",
  "workloads.list",
  "discovery.browseCharacters",
  "discovery.characterFacets",
  "discovery.catalog",
] as const;
const WORKLOAD_DEADLINE_MS = 60_000;
const FALLBACK = '[data-slot="search-keyword-fallback"]';

test.use({ hasTouch: false, isMobile: false });

interface Box extends AsyncDisposable {
  readonly root: ServerTestHarness;
  /** Fail the provider's embeddings requests while `true`. */
  readonly failEmbeds: (failing: boolean) => void;
}

/** The corpus harness, running no job on its own, over a local provider wire that serves both encoders. */
async function corpusBox(): Promise<Box> {
  const wire = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: () => CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  let failing = false;
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createCorpusHarness(undefined, {
      startJobs: false,
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        if (failing && new URL(request.url).pathname.endsWith(EMBEDDINGS_PATH)) {
          return Response.json({ error: { message: "scripted encoder outage" } }, { status: 503 });
        }
        return await wire.execute(request);
      },
    }),
  );
  const lifetime = construction.move();
  return {
    root,
    failEmbeds: (next): void => {
      failing = next;
    },
    [Symbol.asyncDispose]: () => lifetime.disposeAsync(),
  };
}

/** The status line above the keyword matches, for `cause`. */
function fallbackLine(cause: SearchFallbackCause): string {
  return `${FALLBACK}[data-cause="${cause}"]`;
}

test("an encoder outage shows keyword matches as the model unavailable, then turns semantic on its own when the encoder answers", async ({
  mount,
  page,
  corpus,
}) => {
  await using box = await corpusBox();
  const caller = await box.root.internalCallerFor(box.root.ownerId);
  await page.clock.install();
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, box.root.ownerId),
    ...serveCorpusProcedures(caller, [...SERVED, "search.search"]),
  });
  box.failEmbeds(true);
  const component = await mount<typeof CorpusSearchControlsStory>(STORY, { query: QUERY, targetId: "characters" });

  const line = component.locator(fallbackLine("unavailable"));
  await expect(line).toHaveRole("status");
  await expect(line).toHaveText(CORPUS_KEYWORD_FALLBACK_TEXT.unavailable);
  await expect(component.getByRole("listitem").first()).toBeVisible();
  await expect(component.getByText(CORPUS_SEARCH_DISCLOSURE_NAME)).toHaveCount(0);
  // The cause line and the coverage gloss are two separate blocks, not one run of fine print.
  const noteGap = await line.evaluate((node) =>
    node.nextElementSibling === null ? -1 : node.nextElementSibling.getBoundingClientRect().top - node.getBoundingClientRect().bottom,
  );
  expect(noteGap).toBeGreaterThan(0);
  // The result list is the same node across the flip, so a keyboard user's place in it survives.
  const results = component.getByRole("list", { name: /^Search results/u });
  await results.evaluate((node) => node.setAttribute("data-kept-across-flip", ""));

  box.failEmbeds(false);
  await page.clock.fastForward(CORPUS_SEMANTIC_RETRY_MS);
  await expect(component.getByText(CORPUS_SEARCH_DISCLOSURE_NAME)).toBeVisible();
  await expect(component.locator(FALLBACK)).toHaveCount(0);
  await expect(results).toHaveAttribute("data-kept-across-flip", "");
});

test("a switch to a second embedding model shows keyword matches as re-indexing", async ({ mount, page, corpus }) => {
  await using box = await corpusBox();
  const principal = await box.root.principalFor(box.root.ownerId);
  const caller = await box.root.internalCallerFor(box.root.ownerId);
  const second = await seedEmbeddingConnection(box.root, principal, { model: CORPUS_ALTERNATE_EMBED_MODEL });
  await box.root.services.connection.setBinding({ principal, task: "embed", connectionId: second.id });
  await box.root.settleBackground();
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, box.root.ownerId),
    ...serveCorpusProcedures(caller, [...SERVED, "search.search"]),
  });
  const component = await mount<typeof CorpusSearchControlsStory>(STORY, { query: QUERY, targetId: "characters" });

  await expect(component.locator(fallbackLine("reindexing"))).toHaveText(CORPUS_KEYWORD_FALLBACK_TEXT.reindexing);
  await expect(component.getByRole("listitem").first()).toBeVisible();
});

test("a new account whose first index is still building shows its keyword matches as indexing", async ({ mount, page, corpus }) => {
  await using box = await corpusBox();
  const actor = await box.root.actor();
  const principal = await box.root.principalFor(actor.id);
  const caller = await box.root.internalCallerFor(actor.id);
  await seedCorpusConnections(box.root, principal);
  await caller.settings.updateUserSettingsSection({ section: "memory", patch: { enabled: true } });
  await caller.character.create({ input: { handle: "ledger-keeper", name: "Ledger keeper", description: "Preserves the orbital ledger." } });
  // Only the card sweep runs: memory and documents have not finished, so the first index is still building.
  const cards = await caller.workloads.start({ input: { kind: "index", params: { source: "all" } }, mode: "singular" });
  const run = box.root.runAdmittedWorkload;
  if (run === undefined) {
    throw new Error("the harness owns workload execution only with startJobs: false");
  }
  await run(cards.id, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, box.root.ownerId),
    ...serveCorpusProcedures(caller, [...SERVED, "search.search"]),
  });
  const component = await mount<typeof CorpusSearchControlsStory>(STORY, { query: QUERY, targetId: "characters" });

  await expect(component.locator(fallbackLine("indexing"))).toHaveText(CORPUS_KEYWORD_FALLBACK_TEXT.indexing);
  await expect(component.getByRole("listitem").filter({ hasText: "Ledger keeper" })).toBeVisible();
});
