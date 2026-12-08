// The buddy world the Den's CTs share: a composed root with the buddy switched on and its model scripted at the HTTP edge,
// one hatched user holding every grant, and the doors that seed a draft or a proposal the way the buddy makes one: its
// own chat-area tools through a chat turn, and a scripted build that writes the proposal files.

import { spawn } from "node:child_process";
import { connectionSummary, contextToggleLabel } from "@orb/client/lib";
import type { BuddyFood } from "@orb/contracts/buddy";
import { BUDDY_FOODS, BUDDY_PET_DEFAULT, buddyFavouriteFood } from "@orb/contracts/buddy";
import { AGENT_ACTIONS } from "@orb/contracts/identity";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { TrpcRecorder, TrpcRoutes } from "@orb/testkit/ct";
import { createShellAmbientReads, routeOrbSocket, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect } from "@orb/testkit/ct-corpus";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
  createServerHarness,
  SECRET_BOX_TEST_KEY,
  WORKLOAD_DEADLINE_MS,
} from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import { DEN_CHAT_LOG_NAME, DEN_FEED_ACTION, DEN_FOOD_LABEL, DEN_MORE_ACTIONS, DEN_SECTION_LABEL } from "#client/features/buddy/lib/buddy-copy.ts";

export type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
export type Harness = Awaited<ReturnType<typeof createServerHarness>>;
export type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;
/** What a buddy world reads off a root, corpus-seeded or empty. */
type CorpusHarness = Awaited<ReturnType<typeof createCorpusHarness>>;
type BuddyRoot = Pick<Harness, "ownerId" | "actor" | "internalCallerFor">;

export const USAGE = { promptTokens: 100, completionTokens: 10 };

/** One scripted model reply: the tool calls it makes, then its text. */
export const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});

// The model edge and the host options every buddy root shares.
function buddyRootOptions(
  take: () => CorpusProviderCompletion,
): NonNullable<Parameters<typeof createCorpusHarness>[1]> & Parameters<typeof createServerHarness>[0] {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: take,
  });
  return {
    pluginSpawn: spawn,
    providerFetch: provider.execute,
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  };
}

// The buddy is an instance setting: the owner switches it on.
async function switchOn(root: BuddyRoot): Promise<void> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
}

/** A root with the buddy switched on, its model scripted at the HTTP edge by `take`. */
export async function buddyHarness(take: () => CorpusProviderCompletion): Promise<Harness> {
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createServerHarness(buddyRootOptions(take)));
  await switchOn(root);
  construction.move();
  return root;
}

/** The same root over the committed corpus, whose owner is the viewer the shell's captured reads were taken as: the
 *  root a CT that mounts the whole app shell needs. */
export async function buddyCorpusHarness(take: () => CorpusProviderCompletion): Promise<CorpusHarness> {
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createCorpusHarness(undefined, buddyRootOptions(take)));
  await switchOn(root);
  construction.move();
  return root;
}

/** A user of the root with the buddy hatched on a model that makes tool calls, holding every action the buddy can be granted.
 *  `instanceOwner` is the root's own admin; any other user is a plain member. */
export async function hatchedUser(root: BuddyRoot, who: "member" | "instanceOwner"): Promise<Caller> {
  return await hatch(root, who === "instanceOwner" ? root.ownerId : (await root.actor()).id);
}

async function hatch(root: BuddyRoot, userId: Awaited<ReturnType<Harness["actor"]>>["id"]): Promise<Caller> {
  const caller = await root.internalCallerFor(userId);
  await caller.buddy.hatch({ grants: [...AGENT_ACTIONS], connectionId: (await toolModel(caller)).id });
  return caller;
}

/** The same hatch for a known user id, with the caller and the principal a workbench run names. */
export async function hatchedAs(
  root: BuddyRoot & Pick<Harness, "principalFor">,
  userId: Awaited<ReturnType<Harness["actor"]>>["id"],
): Promise<{ readonly caller: Caller; readonly principal: Awaited<ReturnType<Harness["principalFor"]>> }> {
  return { caller: await hatch(root, userId), principal: await root.principalFor(userId) };
}

/** The caller's rules named `name`: the one a draft or a proposal makes, apart from the rules the corpus owner holds. */
export async function rulesNamed(caller: Caller, name: string): Promise<Awaited<ReturnType<Caller["automation"]["listOwnerRules"]>>> {
  return (await caller.automation.listOwnerRules()).filter((rule) => rule.name === name);
}

/** A model connection of `caller`'s that makes tool calls, as the hatch form's model picker names it. */
export async function toolModelFor(caller: Caller): Promise<string> {
  return connectionSummary(await toolModel(caller));
}

async function toolModel(caller: Caller): Promise<Awaited<ReturnType<Caller["connection"]["create"]>>> {
  return await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: "Builder",
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
}

export async function runBuild(
  root: Pick<Harness, "runAdmittedWorkload">,
  workloadId: Parameters<NonNullable<Harness["runAdmittedWorkload"]>>[0],
): Promise<void> {
  if (root.runAdmittedWorkload === undefined) {
    throw new Error("the harness owns workload execution only with startJobs: false");
  }
  await root.runAdmittedWorkload(workloadId, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
}

/** Answer a build an ask is holding and let it finish (D370): the ask holds its turn open, so a CT that leaves a run
 *  unawaited to inspect the question must answer it before the root is disposed. The script's next reply is the step
 *  the answer resumes. */
export async function answerAndFinish(
  caller: Caller,
  sessionId: Awaited<ReturnType<Caller["buddy"]["startSession"]>>["id"],
  running: Promise<void>,
  text: string,
): Promise<void> {
  await caller.buddy.send({ sessionId, text });
  await running;
}

/** Wait until the question's own notice is raised: the notice is published after the ask is open (D370), so an answer
 *  sent after it lands in that ask rather than starting a second build. */
export async function questionOpen(caller: Caller, sessionId: Awaited<ReturnType<Caller["buddy"]["startSession"]>>["id"]): Promise<void> {
  await expect
    .poll(
      async () => (await caller.notifications.list()).items.some((item) => item.payload.type === "buddy-needs-input" && item.payload.sessionId === sessionId),
      { timeout: 30_000 },
    )
    .toBe(true);
}

/** The procedures the composed Den reads and writes, hatched and unhatched. */
export const DEN_PROCEDURES = [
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
  "buddy.setGrants",
  "buddy.listMemories",
  "buddy.context",
  "buddy.budget",
  "buddy.setLimit",
  "buddy.sessionFiles",
  "buddy.sessionHistory",
  "buddy.snapshotDiff",
  "buddy.restoreSnapshot",
  "buddy.testRunBudgets",
  "buddy.send",
  "buddy.compact",
  "buddy.chat",
  "buddy.chatTranscript",
  "buddy.reviewDrafts",
  "buddy.applyDrafts",
  "buddy.discardDrafts",
  "automation.listBuddyFires",
  "workloads.list",
  "workloads.cancel",
  "plugin.list",
  "plugin.listSurfaces",
  "connection.list",
  "connection.listBindings",
] as const;

/** The corpus capture the shell's ambient reads replay. */
export type CorpusPlayback = Parameters<typeof createShellAmbientReads>[0];

// The shell joins the user's own rooms; any other room is not this test's to serve.
const STREAM_ROUTES: TrpcRoutes<"stream.attach" | "stream.detach"> = {
  "stream.attach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
  "stream.detach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
};

/** Serve the app shell over the corpus and the Den's doors from `caller`'s root, the corpus owner: the page reads and
 *  writes through the real procedures. `overrides` replace a served procedure, for a request the test holds or fails. */
export async function serveDenDoors(
  { page, corpus }: { readonly page: Page; readonly corpus: CorpusPlayback },
  caller: Caller,
  procedures: Parameters<typeof serveCorpusProcedures>[1],
  overrides: TrpcRoutes = {},
): Promise<TrpcRecorder> {
  const viewer = await caller.sessions.me();
  const recorder = await routeTrpc(page, {
    ...createShellAmbientReads(corpus, viewer.userId),
    ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...procedures]),
    ...STREAM_ROUTES,
    ...overrides,
  });
  await routeOrbSocket(page);
  return recorder;
}

// The block size every Den CT opens at: a tall phone's, which a laptop's screen also holds.
const DEN_VIEWPORT_BLOCK = 844;

/** Size the page to `width` before the Den mounts: the shell picks its regime from the viewport, not from a box. */
export async function denViewport(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: DEN_VIEWPORT_BLOCK });
}

/** Bring the familiar's pane into view: docked beside the content on a desktop, behind the detail toggle on a phone.
 *  The toggle offers to show the pane only while it is hidden, so a docked pane is left as it is. The toggle draws a
 *  beat after `mount()` resolves and a phone's open sheet hides it, so the case waits for it to exist and reads its name
 *  rather than whether it is visible yet. */
export async function showFamiliarPane(page: Page): Promise<void> {
  const toggle = (collapsed: boolean): Locator => page.getByRole("button", { name: contextToggleLabel(collapsed), exact: true, includeHidden: true });
  await expect(toggle(true).or(toggle(false))).toBeAttached();
  if ((await toggle(true).count()) > 0) {
    await toggle(true).click();
  }
}

/** A session's row in the Den's list; the session on show is the row that is `aria-current`. */
export function sessionRow(page: Page, name: string): Locator {
  return page.getByRole("region", { name: DEN_SECTION_LABEL, exact: true }).getByRole("button", { name, exact: true });
}

/** Open the chat with the familiar through its row in the Den's list, as a user does. */
export async function openChatRow(page: Page): Promise<void> {
  await page.getByRole("region", { name: DEN_SECTION_LABEL, exact: true }).getByRole("button", { name: DEN_CHAT_LOG_NAME, exact: true }).click();
}

/** A food the default pet does not favour: its treat is the plain `fed`. */
export const PLAIN_FOOD: BuddyFood = BUDDY_FOODS.find((food) => food !== buddyFavouriteFood(BUDDY_PET_DEFAULT)) ?? BUDDY_FOODS[0];

/** Open the care row's overflow menu, which holds the mute and Change your familiar. */
export async function openCareMenu(page: Page): Promise<void> {
  await page.getByRole("button", { name: DEN_MORE_ACTIONS, exact: true }).click();
}

/** Give a treat through the Den's menu: open it, then pick `food`. */
export async function giveTreat(page: Page, food: BuddyFood = PLAIN_FOOD): Promise<void> {
  await page.getByRole("button", { name: DEN_FEED_ACTION, exact: true }).click();
  await page.getByRole("menuitem", { name: DEN_FOOD_LABEL[food], exact: true }).click();
}
