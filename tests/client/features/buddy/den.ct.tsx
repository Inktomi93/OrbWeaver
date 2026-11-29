// The Den (D362, D364) through the composed section door over a real root: the buddy runs with its model scripted at the
// HTTP edge. Before the hatch the Den is only its offer; hatched, it shows the session's console, a queued build holds the
// prompt, a finished build lands in the Workshop's log with each step's spend, a build stopped at the workspace limit
// resumes when the limit is raised, and a proposal's Review hands off to the approval screen, whose approval installs the
// plugin.
// @subject packages/client/src/features/buddy/surfaces/den-surface.tsx

import { spawn } from "node:child_process";
import { BUDDY_TASK } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { MS_PER_MINUTE } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  SECRET_BOX_TEST_KEY,
  WORKLOAD_DEADLINE_MS,
} from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import {
  BUILD_STATE_WORDS,
  DEN_BUSY_NOTE,
  DEN_HATCH_ACTION,
  DEN_HATCH_TITLE,
  DEN_LOG_NAME,
  DEN_NO_SESSION_TITLE,
  DEN_PROMPT_NAME,
  DEN_SEND_NAME,
  DEN_SESSION_FIELD_NAME,
  DEN_VIEW_LABEL,
  denReviewProposalName,
  WORKSHOP_BUDGET_TOKENS_LABEL,
  WORKSHOP_CAPPED_LINE,
  WORKSHOP_FILES_NAME,
  WORKSHOP_LIMIT_SAVE,
  WORKSHOP_LIMIT_TOKENS_NAME,
  WORKSHOP_LIMIT_USD_NAME,
  WORKSHOP_LOG_NAME,
  WORKSHOP_STOP_NAME,
  workshopSpend,
} from "#client/features/buddy/lib/buddy-copy.ts";
import { BUDDY_APPROVE_NAME } from "#client/features/plugin/lib/buddy-approval-copy.ts";
import type { DenStory } from "./_den-stories.tsx";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type Harness = Awaited<ReturnType<typeof createServerHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;

const STORY = "tests/client/features/buddy/_den-stories/DenStory";
const WIDTH = 960;
const USAGE = { promptTokens: 100, completionTokens: 10 };
const STEP_TOKENS = USAGE.promptTokens + USAGE.completionTokens;
// Room for one scripted step and not a second, so the build stops at the limit before its second step.
const ONE_STEP_LIMIT = STEP_TOKENS + 1;
const RAISED_LIMIT = 100_000;
const ASK = "Make me a dice roller.";
const REPLY = "Here is your dice roller.";
const SESSION = "dice";
const PROCEDURES = [
  "sessions.me",
  "settings.getUserSettings",
  "buddy.status",
  "buddy.hatch",
  "buddy.listSessions",
  "buddy.startSession",
  "buddy.listProposals",
  "buddy.reviewSession",
  "buddy.installSession",
  "buddy.transcript",
  "buddy.context",
  "buddy.budget",
  "buddy.setLimit",
  "buddy.sessionFiles",
  "buddy.testRunBudgets",
  "buddy.send",
  "buddy.compact",
  "workloads.list",
  "workloads.cancel",
  "plugin.list",
  "plugin.listSurfaces",
  "connection.listBindings",
] as const;
const REGIMES = [
  { name: "desktop", width: WIDTH, viewport: { width: 1280, height: 900 } },
  { name: "phone", width: 342, viewport: { width: 390, height: 844 } },
] as const;

test.use({ viewport: { width: 1280, height: 900 } });

const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});

const MANIFEST = JSON.stringify(
  pluginManifestSchema.parse({
    id: "dice-roller",
    name: "Dice roller",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Rolls dice.",
    capabilities: [],
  }),
);

/** A root with the buddy switched on, its model scripted at the HTTP edge by `take`. */
async function buddyHarness(take: () => CorpusProviderCompletion): Promise<Harness> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: take,
  });
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createServerHarness({
      pluginSpawn: spawn,
      providerFetch: provider.execute,
      startJobs: false,
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    }),
  );
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  construction.move();
  return root;
}

/** One user of the root; `hatched` also hatches the buddy, grants its build actions and binds its model. */
async function buddyUser(root: Harness, hatched: boolean): Promise<Caller> {
  const user = await root.actor();
  const caller = await root.internalCallerFor(user.id);
  if (!hatched) {
    return caller;
  }
  await caller.buddy.hatch();
  await caller.buddy.setGrants({ actions: ["workspace-write", "build", "test-run"] });
  const connection = await root.services.connection.create({
    principal: await root.principalFor(user.id),
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      features: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  return caller;
}

async function runBuild(root: Harness, workloadId: Parameters<NonNullable<Harness["runAdmittedWorkload"]>>[0]): Promise<void> {
  if (root.runAdmittedWorkload === undefined) {
    throw new Error("the harness owns workload execution only with startJobs: false");
  }
  await root.runAdmittedWorkload(workloadId, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
}

async function serveDen(page: Page, caller: Caller): Promise<void> {
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
}

test("before the hatch the Den is only its offer, and hatching opens an empty Den", async ({ mount, page }) => {
  using replies = finiteReplies("den-prehatch", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, false);
  await serveDen(page, caller);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  await expect(page.getByRole("heading", { name: DEN_HATCH_TITLE, exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true })).toHaveCount(0);
  await expect(page.getByRole("img")).toHaveCount(0);

  await page.getByRole("button", { name: DEN_HATCH_ACTION, exact: true }).click();
  await expect(page.getByRole("heading", { name: DEN_NO_SESSION_TITLE, exact: true })).toBeVisible();
  expect(await caller.buddy.status()).toMatchObject({ hatched: true });
});

test("a hatched, idle Den shows the session's console and sends a message as a queued build that holds the prompt", async ({ mount, page }) => {
  using replies = finiteReplies("den-idle", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const session = await caller.buddy.startSession({ name: SESSION });
  await serveDen(page, caller);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  await expect(page.getByText(BUILD_STATE_WORDS.idle, { exact: true })).toBeVisible();
  const prompt = page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true });
  await prompt.fill(ASK);
  await page.getByRole("button", { name: DEN_SEND_NAME, exact: true }).click();

  // The message joins the transcript when the build runs; until then the prompt has taken it and the build is queued.
  await expect(page.getByText(BUILD_STATE_WORDS.queued, { exact: true })).toBeVisible();
  await expect(prompt).toHaveValue("");
  await expect(page.getByRole("button", { name: DEN_SEND_NAME, exact: true })).toBeDisabled();
  await expect(prompt).toHaveAccessibleDescription(DEN_BUSY_NOTE);
  await page.getByRole("tab", { name: DEN_VIEW_LABEL.workshop, exact: true }).click();
  await expect(page.getByRole("button", { name: WORKSHOP_STOP_NAME, exact: true })).toBeVisible();
  const [build] = await caller.workloads.list({ kind: "buddy-build" });
  expect(build).toMatchObject({ status: "queued", params: { sessionId: session.id, text: ASK } });
});

test("a finished build shows in the Workshop's log with the buddy's reply and the Finished state", async ({ mount, page }) => {
  using replies = finiteReplies("den-finished", [step([], REPLY)]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const session = await caller.buddy.startSession({ name: SESSION });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  await serveDen(page, caller);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  await expect(page.getByText(BUILD_STATE_WORDS.finished, { exact: true })).toBeVisible();
  await expect(page.getByRole("log", { name: DEN_LOG_NAME, exact: true })).toContainText(REPLY);
  await page.getByRole("tab", { name: DEN_VIEW_LABEL.workshop, exact: true }).click();
  const log = page.getByRole("log", { name: WORKSHOP_LOG_NAME, exact: true });
  await expect(log).toContainText(REPLY);
  // The reply's step carries what it spent; the scripted connection has no cost, so it reads tokens only.
  await expect(log).toContainText(workshopSpend(STEP_TOKENS, null));
  await expect(page.getByRole("button", { name: WORKSHOP_STOP_NAME, exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: DEN_SEND_NAME, exact: true })).toHaveCount(0);
});

test("a build stopped at the workspace limit says so, and raising the limit resumes it", async ({ mount, page }) => {
  using replies = finiteReplies("den-capped", [step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: MANIFEST } }])]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const session = await caller.buddy.startSession({ name: SESSION });
  await caller.buddy.setLimit({ sessionId: session.id, limit: { tokens: ONE_STEP_LIMIT, usd: null } });
  const capped = await caller.buddy.send({ sessionId: session.id, text: ASK });
  await runBuild(root, capped.id);
  await serveDen(page, caller);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  await expect(page.getByText(BUILD_STATE_WORDS.capped, { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: DEN_VIEW_LABEL.workshop, exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: WORKSHOP_CAPPED_LINE })).toBeVisible();
  await expect(page.getByRole("meter", { name: WORKSHOP_BUDGET_TOKENS_LABEL, exact: true })).toBeVisible();
  // The scripted connection has no cost, so the editor offers its token half and no money half.
  const limit = page.getByRole("textbox", { name: WORKSHOP_LIMIT_TOKENS_NAME, exact: true });
  await expect(limit).toBeVisible();
  await expect(page.getByRole("textbox", { name: WORKSHOP_LIMIT_USD_NAME, exact: true })).toHaveCount(0);
  await limit.fill(String(RAISED_LIMIT));
  await page.getByRole("button", { name: WORKSHOP_LIMIT_SAVE, exact: true }).click();

  await expect(page.getByText(BUILD_STATE_WORDS.queued, { exact: true })).toBeVisible();
  expect((await caller.buddy.budget({ sessionId: session.id })).workspace?.limit).toEqual({ tokens: RAISED_LIMIT, usd: null });
  const builds = await caller.workloads.list({ kind: "buddy-build" });
  expect(builds.find((row) => row.status === "queued")).toMatchObject({ params: { sessionId: session.id, resumes: capped.id } });
});

test("a proposal's Review hands off to the Workshop's approval screen, and approving installs the plugin", async ({ mount, page }) => {
  using replies = finiteReplies("den-approval", [
    step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: MANIFEST } }]),
    step([{ name: "write", args: { path: PLUGIN_MAIN_ENTRY, content: "// dice\n" } }]),
    step([], REPLY),
  ]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const session = await caller.buddy.startSession({ name: SESSION });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
  await serveDen(page, caller);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  await expect(page.getByText(BUILD_STATE_WORDS.proposal, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: denReviewProposalName(SESSION), exact: true }).click();
  await expect(page.getByRole("tab", { name: DEN_VIEW_LABEL.workshop, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("table", { name: WORKSHOP_FILES_NAME, exact: true }).getByText(PLUGIN_MANIFEST_ENTRY, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: BUDDY_APPROVE_NAME, exact: true }).click();

  await expect(page.getByText(BUILD_STATE_WORDS.finished, { exact: true })).toBeVisible();
  expect(await caller.plugin.list()).toMatchObject([{ slug: "dice-roller", status: "disabled" }]);
});

test("a build notice's deep link opens the Workshop on that build's session, not the newest one", async ({ mount, page }) => {
  using replies = finiteReplies("den-deep-link", [step([], REPLY)]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await buddyUser(root, true);
  const built = await caller.buddy.startSession({ name: SESSION });
  await runBuild(root, (await caller.buddy.send({ sessionId: built.id, text: ASK })).id);
  // A later session is what the Den shows with no deep link, so the link has to move it.
  root.clock.advance(MS_PER_MINUTE);
  const newest = await caller.buddy.startSession({ name: "later" });
  expect((await caller.buddy.listSessions()).toSorted((a, b) => b.updatedAt - a.updatedAt)[0]?.id).toBe(newest.id);
  await serveDen(page, caller);
  await mount<typeof DenStory>(STORY, { width: WIDTH, deepLink: built.id });

  await expect(page.getByRole("tab", { name: DEN_VIEW_LABEL.workshop, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("log", { name: WORKSHOP_LOG_NAME, exact: true })).toContainText(REPLY);
  await expect(page.getByRole("combobox", { name: DEN_SESSION_FIELD_NAME, exact: true })).toHaveText(SESSION);
});

/** The proposal state's Den and Workshop at both widths in the shipped default theme, attached as the pane's visual evidence. */
for (const regime of REGIMES) {
  test.describe(regime.name, () => {
    test.use({ viewport: regime.viewport });
    test("the Den and the Workshop hold a proposal at this width", async ({ mount, page }, testInfo) => {
      using replies = finiteReplies("den-shots", [
        step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: MANIFEST } }]),
        step([{ name: "write", args: { path: PLUGIN_MAIN_ENTRY, content: "// dice\n" } }]),
        step([], REPLY),
      ]);
      await using root = await buddyHarness(() => replies.take());
      const caller = await buddyUser(root, true);
      const session = await caller.buddy.startSession({ name: SESSION });
      await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: ASK })).id);
      await serveDen(page, caller);
      await mount<typeof DenStory>(STORY, { width: regime.width });
      await expect(page.getByText(BUILD_STATE_WORDS.proposal, { exact: true })).toBeVisible();
      await testInfo.attach(`den-${regime.name}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
      await page.getByRole("tab", { name: DEN_VIEW_LABEL.workshop, exact: true }).click();
      await expect(page.getByRole("button", { name: BUDDY_APPROVE_NAME, exact: true })).toBeVisible();
      await testInfo.attach(`workshop-${regime.name}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    });
  });
}
