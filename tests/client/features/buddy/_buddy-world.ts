// The buddy world the Den's CTs share: a composed root with the buddy switched on and its model scripted at the HTTP edge,
// one hatched user holding every grant, and the doors that seed a draft or a proposal the way the buddy makes one: its
// own chat-area tools through a chat turn, and a scripted build that writes the proposal files.

import { spawn } from "node:child_process";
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
  createCorpusProviderExecution,
  createServerHarness,
  SECRET_BOX_TEST_KEY,
  WORKLOAD_DEADLINE_MS,
} from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";

export type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
export type Harness = Awaited<ReturnType<typeof createServerHarness>>;
export type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;

export const USAGE = { promptTokens: 100, completionTokens: 10 };

/** One scripted model reply: the tool calls it makes, then its text. */
export const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});

/** A root with the buddy switched on, its model scripted at the HTTP edge by `take`. */
export async function buddyHarness(take: () => CorpusProviderCompletion): Promise<Harness> {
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

/** A user of the root with the buddy hatched on a model that makes tool calls, holding every action the buddy can be granted.
 *  `instanceOwner` is the root's own admin; any other user is a plain member. */
export async function hatchedUser(root: Harness, who: "member" | "instanceOwner"): Promise<Caller> {
  const userId = who === "instanceOwner" ? root.ownerId : (await root.actor()).id;
  const caller = await root.internalCallerFor(userId);
  const connection = await caller.connection.create({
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
  await caller.buddy.hatch({ connectionId: connection.id, grants: [...AGENT_ACTIONS] });
  return caller;
}

export async function runBuild(root: Harness, workloadId: Parameters<NonNullable<Harness["runAdmittedWorkload"]>>[0]): Promise<void> {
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
