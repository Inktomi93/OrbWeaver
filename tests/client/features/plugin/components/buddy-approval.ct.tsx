// The buddy's approval screen (D364) over a real build: the composed root runs the buddy with its model scripted at the
// HTTP edge, and the screen renders from the bytes the build left. The screen lives in one place, the Den's Workshop;
// Settings → Plugins lists the waiting sessions and its Review opens that session's approval there. A reply carrying
// markup renders as inert text, the host the manifest reaches shows though the reply leaves it out, and the approval
// installs into the list with no reload. An update names the installed plugin it replaces, and one that reuses an
// installed plugin's id under another name shows the refusal with both answers disabled. A plugin changed outside the
// buddy diffs from what is installed now and says so;
// a review that refused an item lists what it could not include; and an installed plugin's row offers its owner the
// bundle download.
import { spawn } from "node:child_process";
import { BUDDY_RULE_PROPOSALS_DIR } from "@orb/contracts/buddy";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_BUNDLE_ROUTE, PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { absenceWindow, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies, nonEmpty, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  makePluginBundle,
  SECRET_BOX_TEST_KEY,
  WORKLOAD_DEADLINE_MS,
} from "@orb/testkit/node/composed";
import { moreActionsName } from "@orb/ui/lib";
import type { Page } from "@playwright/test";
import { DEN_VIEW_WORDS, WORKSHOP_APPROVAL_EMPTY } from "#client/features/buddy/lib/buddy-copy.ts";
import {
  BUDDY_ASKS_HEADING,
  BUDDY_DIFF_BASE_LINE,
  BUDDY_FILES_HEADING,
  BUDDY_INSTALL_ENABLE_NAME,
  BUDDY_ISSUES_HEADING,
  BUDDY_NOT_TEST_RUN,
  BUDDY_SAYS_HEADING,
  BUDDY_SURFACES_HEADING,
  buddyProposalTitle,
  buddyReplacesLine,
  buddyReviewInDenName,
  buddySurfaceLine,
} from "#client/features/plugin/lib/buddy-approval-copy.ts";
import { capabilityCopy, DOWNLOAD_PLUGIN_BUNDLE_LABEL, PLUGIN_INSTALL_NAME } from "#client/features/plugin/lib/plugin-copy.ts";
import type { BuddyApprovalStory } from "./_buddy-approval-stories.tsx";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type Harness = Awaited<ReturnType<typeof createServerHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;
type Principal = Awaited<ReturnType<Harness["principalFor"]>>;

const STORY = "tests/client/features/plugin/components/_buddy-approval-stories/BuddyApprovalStory";
const HOST = "api.weather.example";
const NAME = "Weather note";
const VERSION = "1.0.0";
const USAGE = { promptTokens: 100, completionTokens: 10 };
const MARKUP_REPLY = "All offline. **No server**, and ![pixel](https://pixel.example/p.png) stays out.";
const REPLY = "Here it is.";
const MAIN = "// weather\n";
const OUTSIDE_EDIT = "// edited by hand\n";
const BROKEN_RULE = `${BUDDY_RULE_PROPOSALS_DIR}broken.json`;
const SESSION = "weather";
const NOTE_SETTLE_MS = 1000;
// A declared surface, in the manifest beside the registrations it names.
const DECLARED_SURFACE = { id: "dice", anchor: "page", title: "Two Dice" } as const;
const EXTRA_FILES = ["lib/one.js", "lib/two.js", "lib/three.js"] as const;
// The Den's own doors and the Installed list's, which the story mounts beside it.
const PROCEDURES = [
  "sessions.me",
  "settings.getUserSettings",
  "settings.updateUserSettingsSection",
  "settings.listThemes",
  "buddy.status",
  "buddy.companion",
  "buddy.greet",
  "buddy.listSessions",
  "buddy.startSession",
  "buddy.listProposals",
  "buddy.reviewSession",
  "buddy.installSession",
  "buddy.applyProposals",
  "buddy.discardProposals",
  "buddy.transcript",
  "buddy.grants",
  "buddy.listMemories",
  "buddy.context",
  "buddy.budget",
  "buddy.setLimit",
  "buddy.sessionFiles",
  "buddy.sessionHistory",
  "buddy.snapshotDiff",
  "buddy.testRunBudgets",
  "buddy.send",
  "buddy.compact",
  "buddy.chatTranscript",
  "buddy.reviewDrafts",
  "workloads.list",
  "workloads.cancel",
  "plugin.list",
  "plugin.listSurfaces",
  "plugin.getLog",
  "plugin.listCommands",
  "plugin.listMacros",
  "plugin.listBundleAssets",
  "connection.list",
  "connection.listBindings",
] as const;
const WIDTHS = [
  { name: "desktop", width: 720, viewport: { width: 1280, height: 900 } },
  { name: "phone", width: 342, viewport: { width: 390, height: 844 } },
] as const;

const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});

function manifestOf(extra: Partial<PluginManifest>): PluginManifest {
  return pluginManifestSchema.parse({
    id: "weather-note",
    name: NAME,
    version: VERSION,
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Shows the weather.",
    capabilities: [],
    ...extra,
  });
}

const writePlugin = (main: string, extra: Partial<PluginManifest> = {}): CorpusProviderCompletion[] => [
  step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: JSON.stringify(manifestOf(extra)) } }]),
  step([{ name: "write", args: { path: PLUGIN_MAIN_ENTRY, content: main } }]),
];

interface BuddyWorld extends AsyncDisposable {
  readonly root: Harness;
  readonly caller: Caller;
  readonly principal: Principal;
  /** Sends `text` to the session and runs the build it queues to its end. */
  readonly build: (text: string) => Promise<void>;
  readonly sessionId: Awaited<ReturnType<Caller["buddy"]["startSession"]>>["id"];
}

/** A root with the buddy switched on, one hatched user with a bound model scripted by `take`, and one session. */
async function buddyWorld(take: () => CorpusProviderCompletion): Promise<BuddyWorld> {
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
  const user = await root.actor();
  const caller = await root.internalCallerFor(user.id);
  const principal = await root.principalFor(user.id);
  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  // The hatch judges the model and binds it to the buddy role.
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: connection.id });
  const session = await caller.buddy.startSession({ name: SESSION });
  const build = async (text: string): Promise<void> => {
    const queued = await caller.buddy.send({ sessionId: session.id, text });
    if (root.runAdmittedWorkload === undefined) {
      throw new Error("the harness owns workload execution only with startJobs: false");
    }
    await root.runAdmittedWorkload(queued.id, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
  };
  construction.move();
  return { root, caller, principal, build, sessionId: session.id, [Symbol.asyncDispose]: () => root[Symbol.asyncDispose]() };
}

function serve(page: Page, caller: Caller): ReturnType<typeof routeTrpc> {
  return routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
}

/** The session's Changes, where the approval screen lives. */
async function openWorkshop(page: Page): Promise<void> {
  await page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true }).click();
}

/** Installs the session's reviewed plugin as the user would approve it, and returns the installed row's id. */
async function approveNow(world: BuddyWorld): Promise<Awaited<ReturnType<Caller["buddy"]["installSession"]>>["id"]> {
  const review = await world.caller.buddy.reviewSession({ sessionId: world.sessionId });
  if (review.plugin === null) {
    throw new Error("the build left no plugin to approve");
  }
  return (await world.caller.buddy.installSession({ sessionId: world.sessionId, pin: review.plugin.pin, enable: false })).id;
}

for (const regime of WIDTHS) {
  test.describe(regime.name, () => {
    test.use({ viewport: regime.viewport });
    test("the approval screen shows the bundle's host beside an inert reply, and approving installs it live", async ({ mount, page }, testInfo) => {
      using replies = finiteReplies("approval", [...writePlugin(MAIN, { capabilities: ["net.fetch"], netHosts: [HOST] }), step([], MARKUP_REPLY)]);
      await using world = await buddyWorld(() => replies.take());
      await world.build("Make me a weather note.");
      const calls = await routeTrpc(page, serveCorpusProcedures(world.caller, PROCEDURES));
      await mount<typeof BuddyApprovalStory>(STORY, { width: regime.width });
      await openWorkshop(page);

      const proposal = page.getByRole("group", { name: buddyProposalTitle(NAME, VERSION, null), exact: true });
      await expect(proposal).toBeVisible();
      // The host is a row of the permission list, from the manifest bytes; the reply beside it never names it.
      await expect(proposal.getByRole("listitem").filter({ hasText: HOST })).toHaveCount(1);
      // Everything the manifest declares is on the screen that asks for it, in the words the app's own grant screen uses.
      const asks = proposal.getByRole("group", { name: BUDDY_ASKS_HEADING, exact: true });
      await expect(asks).toContainText(present(capabilityCopy("net.fetch")).label);
      const says = proposal.locator('[data-slot="buddy-says"]');
      await expect(proposal.getByText(BUDDY_SAYS_HEADING, { exact: true })).toBeVisible();
      // The reply goes through the house markdown on its untrusted tier: the emphasis markers do not print, and the
      // image is dropped with its address.
      await expect(says).toContainText("No server");
      await expect(says).not.toContainText("**");
      await expect(says.locator("img")).toHaveCount(0);
      await expect(says).not.toContainText("pixel.example");
      await expect(proposal.getByText(BUDDY_DIFF_BASE_LINE.empty, { exact: true })).toBeVisible();
      // The build wrote the plugin and never ran it, and the screen says so beside the approve button.
      await expect(proposal.getByText(BUDDY_NOT_TEST_RUN, { exact: true })).toBeVisible();
      await testInfo.attach(`buddy-approval-${regime.name}`, { body: await page.screenshot(), contentType: "image/png" });

      await proposal.getByRole("button", { name: PLUGIN_INSTALL_NAME, exact: true }).click();
      await expect.poll(() => calls.count("buddy.installSession")).toBe(1);
      await expect(page.getByText(WORKSHOP_APPROVAL_EMPTY, { exact: true })).toBeVisible();
      await expect(page.locator('[data-slot="buddy-approval-subject"]')).toContainText(NAME);
      expect(await world.caller.plugin.list()).toMatchObject([
        { slug: "weather-note", status: "disabled", netHosts: [HOST], grantedCapabilities: ["net.fetch"] },
      ]);
    });

    test("a plugin changed outside the buddy diffs from what is installed now and says an approval replaces it", async ({ mount, page }, testInfo) => {
      const more = `${MAIN}// more\n`;
      using replies = finiteReplies("approval-outside", [
        ...writePlugin(MAIN),
        step([], REPLY),
        step([{ name: "write", args: { path: PLUGIN_MAIN_ENTRY, content: more } }]),
        step([], REPLY),
      ]);
      await using world = await buddyWorld(() => replies.take());
      await world.build("Make me a weather note.");
      const pluginId = await approveNow(world);
      // The user changes the installed plugin by hand, at the same version, then asks the buddy for more.
      await world.root.services.plugin.upgrade({
        caller: world.principal,
        pluginId,
        bundle: makePluginBundle(manifestOf({ description: "Edited by hand." }), OUTSIDE_EDIT, world.root.clock.now()),
      });
      await world.build("Add a little more.");
      expect(await world.caller.buddy.reviewSession({ sessionId: world.sessionId })).toMatchObject({ plugin: { diffBase: "outside" } });
      await serve(page, world.caller);
      await mount<typeof BuddyApprovalStory>(STORY, { width: regime.width });
      await openWorkshop(page);

      const proposal = page.getByRole("group", { name: buddyProposalTitle(NAME, VERSION, VERSION), exact: true });
      await expect(proposal.getByText(BUDDY_DIFF_BASE_LINE.outside, { exact: true })).toBeVisible();
      // An update of the plugin under its own name names what it replaces, and stays installable.
      await expect(proposal.getByText(buddyReplacesLine(NAME, VERSION), { exact: true })).toBeVisible();
      await expect(proposal.getByRole("button", { name: PLUGIN_INSTALL_NAME, exact: true })).toBeEnabled();
      // The hand edit is what approving would undo, so it shows as removed; the buddy's line shows as added.
      await expect(proposal.locator('[data-diff="removed"]').filter({ hasText: OUTSIDE_EDIT.trim() })).toHaveCount(1);
      await expect(proposal.locator('[data-diff="added"]').filter({ hasText: "// more" })).toHaveCount(1);
      await testInfo.attach(`buddy-approval-outside-${regime.name}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    });
  });
}

test("the approval names where a declared surface appears", async ({ mount, page }, testInfo) => {
  using replies = finiteReplies("approval-surfaces", [...writePlugin(MAIN, { capabilities: ["ui.surface"], surfaces: [DECLARED_SURFACE] }), step([], REPLY)]);
  await using world = await buddyWorld(() => replies.take());
  await world.build("Make me a dice plugin.");
  await serve(page, world.caller);
  await mount<typeof BuddyApprovalStory>(STORY, { width: 720 });
  await openWorkshop(page);

  const proposal = page.getByRole("group", { name: buddyProposalTitle(NAME, VERSION, null), exact: true });
  const places = proposal.getByRole("list", { name: BUDDY_SURFACES_HEADING, exact: true });
  await expect(places.getByRole("listitem")).toHaveCount(1);
  // The declaration reads as a place a person can go, in the app's own words, with the surface's title.
  await expect(places).toContainText(buddySurfaceLine(DECLARED_SURFACE.title, DECLARED_SURFACE.anchor));
  // The places are the bundle's claim, never a host finding: the words on the card name the plugin as the author of the
  // list, and the list is named by them.
  await expect(proposal.getByText(BUDDY_SURFACES_HEADING, { exact: true })).toBeVisible();
  await expect(places).toHaveAccessibleName(/plugin/i);
  await testInfo.attach("buddy-approval-surfaces", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
});

test("a bundle that declares no surfaces shows no placement list", async ({ mount, page }) => {
  using replies = finiteReplies("approval-no-surfaces", [...writePlugin(MAIN), step([], REPLY)]);
  await using world = await buddyWorld(() => replies.take());
  await world.build("Make me a weather note.");
  await serve(page, world.caller);
  await mount<typeof BuddyApprovalStory>(STORY, { width: 720 });
  await openWorkshop(page);

  // The proposal is drawn, so the list's absence is the screen's answer and not a screen that never rendered.
  const proposal = page.getByRole("group", { name: buddyProposalTitle(NAME, VERSION, null), exact: true });
  await expect(proposal.getByRole("button", { name: PLUGIN_INSTALL_NAME, exact: true })).toBeEnabled();
  await absenceWindow(page, NOTE_SETTLE_MS);
  await expect(proposal.getByRole("list", { name: BUDDY_SURFACES_HEADING, exact: true })).toHaveCount(0);
});

test("the install answers sit beside the ask above a many-file diff, which still reads below them", async ({ mount, page }, testInfo) => {
  using replies = finiteReplies("approval-multifile", [
    ...writePlugin(MAIN),
    ...EXTRA_FILES.map((path) => step([{ name: "write", args: { path, content: `// ${path}\n` } }])),
    step([], REPLY),
  ]);
  await using world = await buddyWorld(() => replies.take());
  await world.build("Make me a weather note.");
  const files = present((await world.caller.buddy.reviewSession({ sessionId: world.sessionId })).plugin).files;
  expect(files.length).toBeGreaterThan(EXTRA_FILES.length);
  await serve(page, world.caller);
  await mount<typeof BuddyApprovalStory>(STORY, { width: 720 });
  await openWorkshop(page);

  const proposal = page.getByRole("group", { name: buddyProposalTitle(NAME, VERSION, null), exact: true });
  const install = proposal.getByRole("button", { name: PLUGIN_INSTALL_NAME, exact: true });
  const enable = proposal.getByRole("button", { name: BUDDY_INSTALL_ENABLE_NAME, exact: true });
  await expect(install).toBeEnabled();
  await expect(enable).toBeEnabled();
  const ask = await proposal.getByText(BUDDY_ASKS_HEADING, { exact: true }).boundingBox();
  const changed = await proposal.getByText(BUDDY_FILES_HEADING, { exact: true }).boundingBox();
  if (ask === null || changed === null) {
    throw new Error("the approval must draw its ask and its changed-files heading");
  }
  // Both answers follow the ask and precede the diff: a many-file change cannot push the decision below its own evidence.
  for (const answer of [install, enable]) {
    const box = present(await answer.boundingBox());
    expect(box.y).toBeGreaterThan(ask.y);
    expect(box.y + box.height).toBeLessThanOrEqual(changed.y);
  }
  // The diff below the answers is still whole: a line from each written file renders.
  for (const path of EXTRA_FILES) {
    await expect(proposal.locator('[data-diff="added"]').filter({ hasText: `// ${path}` })).toHaveCount(1);
  }
  await testInfo.attach("buddy-approval-multifile", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
});

test("Install and enable starts the plugin on what its bundle declares, live in the list with no reload", async ({ mount, page }) => {
  using replies = finiteReplies("approval-enable", [...writePlugin(MAIN, { capabilities: ["net.fetch"], netHosts: [HOST] }), step([], REPLY)]);
  await using world = await buddyWorld(() => replies.take());
  await world.build("Make me a weather note.");
  await serve(page, world.caller);
  await mount<typeof BuddyApprovalStory>(STORY, { width: 720 });
  await openWorkshop(page);

  const proposal = page.getByRole("group", { name: buddyProposalTitle(NAME, VERSION, null), exact: true });
  await proposal.getByRole("button", { name: BUDDY_INSTALL_ENABLE_NAME, exact: true }).click();

  await expect(page.getByText(WORKSHOP_APPROVAL_EMPTY, { exact: true })).toBeVisible();
  await expect(page.locator('[data-slot="buddy-approval-subject"]')).toContainText(NAME);
  const [listed] = nonEmpty(await world.caller.plugin.list());
  expect(listed).toMatchObject({ slug: "weather-note", status: "enabled", netHosts: [HOST], grantedCapabilities: ["net.fetch"] });
  // What it was granted is exactly what the screen asked for.
  expect(listed.grantedCapabilities).toStrictEqual(listed.declaredCapabilities);
});

test("Install and enable of a plugin that does not start leaves it installed and off, and says why", async ({ mount, page }) => {
  const Down = "the weather station is down";
  using replies = finiteReplies("approval-enable-refused", [...writePlugin(`throw new Error("${Down}");\n`), step([], REPLY)]);
  await using world = await buddyWorld(() => replies.take());
  await world.build("Make me a weather note.");
  await serve(page, world.caller);
  await mount<typeof BuddyApprovalStory>(STORY, { width: 720 });
  await openWorkshop(page);

  const proposal = page.getByRole("group", { name: buddyProposalTitle(NAME, VERSION, null), exact: true });
  await proposal.getByRole("button", { name: BUDDY_INSTALL_ENABLE_NAME, exact: true }).click();

  await expect(page.locator('[data-slot="toast-root"]').filter({ hasText: Down })).toBeVisible();
  // The install stands, so the list shows the plugin and it is not on.
  await expect(page.locator('[data-slot="buddy-approval-subject"]')).toContainText(NAME);
  const [listed] = nonEmpty(await world.caller.plugin.list());
  expect(listed).toMatchObject({ slug: "weather-note" });
  expect(listed.status).not.toBe("enabled");
});

test("an update names the installed plugin it replaces, and one that takes over an installed plugin under another name cannot be installed", async ({
  mount,
  page,
}, testInfo) => {
  const renamed = { name: "Daily greeting", version: "2.0.0" };
  using replies = finiteReplies("approval-renamed", [...writePlugin(MAIN, renamed), step([], REPLY)]);
  await using world = await buddyWorld(() => replies.take());
  // The user's own plugin, installed by hand under the id the familiar's bundle reuses.
  await world.root.services.plugin.install({ caller: world.principal, bundle: makePluginBundle(manifestOf({}), MAIN, world.root.clock.now()), grant: [] });
  await world.build("Make me a daily greeting.");
  const refusal = present((await world.caller.buddy.reviewSession({ sessionId: world.sessionId })).plugin?.refusal);
  await serve(page, world.caller);
  await mount<typeof BuddyApprovalStory>(STORY, { width: 720 });
  await openWorkshop(page);

  const proposal = page.getByRole("group", { name: buddyProposalTitle(renamed.name, renamed.version, VERSION), exact: true });
  await expect(proposal.getByText(buddyReplacesLine(NAME, VERSION), { exact: true })).toBeVisible();
  await expect(proposal.getByText(refusal, { exact: true })).toBeVisible();
  for (const answer of [PLUGIN_INSTALL_NAME, BUDDY_INSTALL_ENABLE_NAME]) {
    const button = proposal.getByRole("button", { name: answer, exact: true });
    await expect(button).toBeDisabled();
    await expect(button).toHaveAccessibleDescription(refusal);
  }
  await testInfo.attach("buddy-approval-renamed", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
});

test("a review that refused an item lists what it could not include, as a plain list with no approve", async ({ mount, page }) => {
  using replies = finiteReplies("approval-issues", [step([{ name: "write", args: { path: BROKEN_RULE, content: "{" } }]), step([], REPLY)]);
  await using world = await buddyWorld(() => replies.take());
  await world.build("Add a rule.");
  const review = await world.caller.buddy.reviewSession({ sessionId: world.sessionId });
  expect(review.plugin).toBeNull();
  expect(review.issues.length).toBeGreaterThan(0);
  await serve(page, world.caller);
  await mount<typeof BuddyApprovalStory>(STORY, { width: 720 });
  await openWorkshop(page);

  const issues = page.getByRole("list", { name: BUDDY_ISSUES_HEADING, exact: true });
  await expect(issues.getByRole("listitem")).toHaveCount(review.issues.length);
  await expect(issues.getByRole("listitem").filter({ hasText: BROKEN_RULE })).not.toHaveCount(0);
  await expect(page.getByRole("button", { name: PLUGIN_INSTALL_NAME, exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: BUDDY_INSTALL_ENABLE_NAME, exact: true })).toHaveCount(0);
});

test("a build that ran the plugin before asking for approval carries no not-test-run note", async ({ mount, page }) => {
  // The model builds the source, then runs the bundle it built: a run that reached the plugin host.
  using replies = finiteReplies("approval-test-run", [
    step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: JSON.stringify(manifestOf({})) } }]),
    step([{ name: "write", args: { path: "main.ts", content: MAIN } }]),
    step([{ name: "bash", args: { script: "build; run" } }]),
    step([], REPLY),
  ]);
  await using world = await buddyWorld(() => replies.take());
  await world.build("Make me a weather note.");
  expect(await world.caller.buddy.reviewSession({ sessionId: world.sessionId })).toMatchObject({ plugin: { testRun: true } });
  await serve(page, world.caller);
  await mount<typeof BuddyApprovalStory>(STORY, { width: 720 });
  await openWorkshop(page);

  // The proposal is on screen, so the note's absence is the screen's answer and not a screen that never drew.
  const proposal = page.getByRole("group", { name: buddyProposalTitle(NAME, VERSION, null), exact: true });
  await expect(proposal.getByRole("button", { name: PLUGIN_INSTALL_NAME, exact: true })).toBeEnabled();
  await absenceWindow(page, NOTE_SETTLE_MS);
  await expect(proposal.getByText(BUDDY_NOT_TEST_RUN, { exact: true })).toHaveCount(0);
});

test("an installed plugin's row offers its owner the bundle download from the share route", async ({ mount, page }) => {
  using replies = finiteReplies("approval-download", [...writePlugin(MAIN), step([], REPLY)]);
  await using world = await buddyWorld(() => replies.take());
  await world.build("Make me a weather note.");
  const pluginId = await approveNow(world);
  const href = `${PLUGIN_BUNDLE_ROUTE}/${pluginId}`;
  await serve(page, world.caller);
  await mount<typeof BuddyApprovalStory>(STORY, { width: 720 });
  await openWorkshop(page);

  await page.getByRole("button", { name: moreActionsName(NAME), exact: true }).click();
  const item = page.getByRole("menuitem", { name: DOWNLOAD_PLUGIN_BUNDLE_LABEL, exact: true });
  await expect(item).toHaveAttribute("href", href);
  await expect(item).toHaveAttribute("download", "");
  const download = page.waitForEvent("download");
  await item.click();
  // The press downloads from the owner-gated share route; what that route serves is its own suite's to prove.
  expect(new URL((await download).url()).pathname).toBe(href);
});

test("Settings lists the waiting session and its Review opens that session's approval in the Den, which is the one place to approve", async ({
  mount,
  page,
}) => {
  using replies = finiteReplies("approval-pointer", [...writePlugin(MAIN), step([], REPLY)]);
  await using world = await buddyWorld(() => replies.take());
  await world.build("Make me a weather note.");
  await serve(page, world.caller);
  await mount<typeof BuddyApprovalStory>(STORY, { width: 720 });

  const proposal = page.getByRole("group", { name: buddyProposalTitle(NAME, VERSION, null), exact: true });
  const workshop = page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true });
  const review = page.getByRole("button", { name: buddyReviewInDenName(SESSION), exact: true });
  // Settings only points: the Den is on its console and no approval is drawn anywhere yet.
  await expect(review).toBeVisible();
  await expect(workshop).not.toBeChecked();
  await expect(proposal).toHaveCount(0);

  await review.click();

  await expect(workshop).toBeChecked();
  await expect(proposal).toBeVisible();
  // One home: of every Install on the page, only the Den's approval screen holds it.
  await expect(page.getByRole("button", { name: PLUGIN_INSTALL_NAME, exact: true })).toHaveCount(1);
  await expect(proposal.getByRole("button", { name: PLUGIN_INSTALL_NAME, exact: true })).toHaveCount(1);
});
