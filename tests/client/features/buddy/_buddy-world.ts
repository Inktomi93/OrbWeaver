// The buddy world the Den's CTs share: a composed root with the buddy switched on and its model scripted at the HTTP edge,
// one hatched user holding every grant, and the doors that seed a draft or a proposal the way the buddy makes one: its
// own chat-area tools through a chat turn, and a scripted build that writes the proposal files.

import { spawn } from "node:child_process";
import { connectionSummary } from "@orb/client/lib";
import type { BuddyFood } from "@orb/contracts/buddy";
import { BUDDY_FOODS, BUDDY_PET_DEFAULT, buddyFavouriteFood } from "@orb/contracts/buddy";
import { AGENT_ACTIONS } from "@orb/contracts/identity";
import type { TrpcRoutes } from "@orb/testkit/ct";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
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
import type { Page } from "@playwright/test";
import { DEN_FEED_ACTION, DEN_FOOD_LABEL } from "#client/features/buddy/lib/buddy-copy.ts";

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

/** A model connection of `caller`'s that makes tool calls, as the hatch form's model picker names it. */
export async function toolModelFor(caller: Caller): Promise<string> {
  return connectionSummary(await toolModel(caller));
}

async function toolModel(caller: Caller): Promise<Awaited<ReturnType<Caller["connection"]["create"]>>> {
  return await caller.connection.create({
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: "Builder",
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      features: { detectServer: false },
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
  "buddy.testRunBudgets",
  "buddy.send",
  "buddy.compact",
  "buddy.chat",
  "buddy.chatTranscript",
  "buddy.reviewDrafts",
  "buddy.applyDrafts",
  "buddy.discardDrafts",
  "workloads.list",
  "workloads.cancel",
  "plugin.list",
  "plugin.listSurfaces",
  "connection.list",
  "connection.listBindings",
] as const;

/** Serve the Den's doors from `caller`'s root: the page reads and writes through the real procedures. `overrides` replace
 *  a served procedure, for a request the test holds or fails. */
export async function serveDenDoors(
  page: Page,
  caller: Caller,
  procedures: Parameters<typeof serveCorpusProcedures>[1],
  overrides: TrpcRoutes = {},
): Promise<void> {
  await routeTrpc(page, { ...serveCorpusProcedures(caller, procedures), ...overrides });
}

/** A food the default pet does not favour: its treat is the plain `fed`. */
export const PLAIN_FOOD: BuddyFood = BUDDY_FOODS.find((food) => food !== buddyFavouriteFood(BUDDY_PET_DEFAULT)) ?? BUDDY_FOODS[0];

/** Give a treat through the Den's menu: open it, then pick `food`. */
export async function giveTreat(page: Page, food: BuddyFood = PLAIN_FOOD): Promise<void> {
  await page.getByRole("button", { name: DEN_FEED_ACTION, exact: true }).click();
  await page.getByRole("menuitem", { name: DEN_FOOD_LABEL[food], exact: true }).click();
}
