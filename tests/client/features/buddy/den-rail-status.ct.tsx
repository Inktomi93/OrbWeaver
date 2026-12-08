// The Den's rail entry wears what the buddy is doing (D362) through the production app root over a corpus root, with the
// buddy's model scripted at the HTTP edge: idle wears nothing, a running build breathes and reduced motion stills it, a
// question wears the attention mark and its notification's Answer opens the question in the Den, and a sleeping buddy
// is named and wears nothing. The waiting count is the rail's and the bell's: the console lists no inbox command, and
// the palette's "Open inbox" row is an action with no count. On a phone the Den folds into the You sheet, so the
// You tab carries the question.
// Layer: CT, because the subject is what the rail shows and says for each server state. Red: a state the rail draws
// with the wrong mark or name, a pulse that keeps running under reduced motion, or an Answer that lands off the question.
// @subject packages/client/src/features/buddy/hooks/use-den-rail-status.ts

import { spawn } from "node:child_process";
import { BUDDY_ASK_TOOL } from "@orb/contracts/buddy";
import { AGENT_ACTIONS } from "@orb/contracts/identity";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { MS_PER_MINUTE } from "@orb/kit/time";
import { dispatchCommandKey } from "@orb/testkit/browser/spec";
import type { TrpcRoutes } from "@orb/testkit/ct";
import {
  absenceWindow,
  createShellAmbientReads,
  routeOrbSocket,
  routeTrpc,
  SECTION_LABELS,
  SECTION_PROCEDURES,
  serveCorpusProcedures,
  trpcError,
} from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
  WORKLOAD_DEADLINE_MS,
} from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import {
  DEN_COMMANDS_NAME,
  DEN_HELP_LINE,
  DEN_NEW_SESSION_ACTION,
  DEN_PALETTE_INBOX_LABEL,
  DEN_PROMPT_NAME,
  DEN_RAIL_NAMES,
  DEN_SECTION_LABEL,
  denRailWaitingName,
} from "#client/features/buddy/lib/buddy-copy.ts";
import { COMMAND_MODAL_TITLE } from "#client/features/chat/lib/command-palette-names.ts";
import { ANSWER_BUDDY_QUESTION_NAME, NOTIFICATIONS_BELL_NAME } from "#client/features/notifications/lib/notifications-copy.ts";
import { YOU_TAB_LABEL } from "#client/lib/rail-names.ts";
import { answerAndFinish, questionOpen, USAGE } from "./_buddy-world.ts";
import type { BuddyShellStory } from "./_shell-stories.tsx";

type Harness = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;
type CorpusPlayback = Parameters<typeof createShellAmbientReads>[0];
type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;

const STORY = "tests/client/features/buddy/_shell-stories/BuddyShellStory";
// How long the rail may take to show the count a finished build left: the status poll plus the reads it triggers.
const BUILD_END_WAIT_MS = 20_000;
// How long the page is watched for a request it should not make.
const SETTLE_MS = 1500;
const QUESTION = "Which city should the weather plugin show?";
const ASK_STEP: CorpusProviderCompletion = {
  text: "",
  toolCalls: [{ name: BUDDY_ASK_TOOL, argumentsJson: JSON.stringify({ question: QUESTION }) }],
  usage: USAGE,
};
// The step the answer resumes: an ask holds its build open (D370), so the run finishes only after the answer.
const DONE_STEP: CorpusProviderCompletion = { text: "Done.", toolCalls: [], usage: USAGE };
const SHELL_PROCEDURES = [
  "settings.updateUserSettingsSection",
  "notifications.list",
  "notifications.dismiss",
  "buddy.companion",
  "buddy.greet",
  "buddy.listSessions",
  "buddy.listProposals",
  "buddy.transcript",
  "buddy.reviewDrafts",
  "buddy.context",
  "buddy.budget",
  "buddy.sessionFiles",
  "buddy.testRunBudgets",
] as const;
const STREAM_ROUTES: TrpcRoutes<"stream.attach" | "stream.detach"> = {
  "stream.attach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
  "stream.detach": ({ ref }) => (ref.channel === "user" || ref.channel === "notifications" ? null : trpcError({ code: "NOT_FOUND" })),
};

test.use({ viewport: { width: 1280, height: 900 } });

// The states with no build to run never reach the model.
function noModelCall(): CorpusProviderCompletion {
  throw new Error("this state calls no model");
}

/** The model edge: every call reaches the scripted provider through `edge`, which can hold a call open. */
type ModelEdge = (execute: typeof fetch) => typeof fetch;

/** A corpus root whose owner has hatched a buddy bound to the scripted model, with `take` answering each model call. */
async function hatchedOwner(take: () => CorpusProviderCompletion, edge: ModelEdge = (execute) => execute): Promise<Harness> {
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
    await createCorpusHarness(undefined, {
      pluginSpawn: spawn,
      providerFetch: edge(provider.execute),
      startJobs: false,
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
    }),
  );
  const caller = await root.internalCallerFor(root.ownerId);
  const connection = await root.services.connection.create({
    principal: await root.principalFor(root.ownerId),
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
  construction.move();
  return root;
}

async function serveShell(
  page: Page,
  corpus: CorpusPlayback,
  caller: Caller,
  procedures: readonly (typeof SHELL_PROCEDURES)[number][] = SHELL_PROCEDURES,
): Promise<void> {
  const viewer = await caller.sessions.me();
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, viewer.userId),
    ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...procedures]),
    ...STREAM_ROUTES,
  });
  await routeOrbSocket(page);
}

/** A build the buddy has started and not finished: queued for its workload, which this root runs only on request. */
async function startBuild(caller: Caller): Promise<{
  readonly sessionId: Awaited<ReturnType<Caller["buddy"]["startSession"]>>["id"];
  readonly workloadId: Awaited<ReturnType<Caller["buddy"]["send"]>>["id"];
}> {
  const session = await caller.buddy.startSession({ name: "weather" });
  const workload = await caller.buddy.send({ sessionId: session.id, text: "Make me a weather plugin." });
  return { sessionId: session.id, workloadId: workload.id };
}

async function runBuild(root: Harness, workloadId: Awaited<ReturnType<Caller["buddy"]["send"]>>["id"]): Promise<void> {
  if (root.runAdmittedWorkload === undefined) {
    throw new Error("the harness owns workload execution only with startJobs: false");
  }
  await root.runAdmittedWorkload(workloadId, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
}

function denEntry(page: Page, name: string): Locator {
  return page.getByRole("button", { name, exact: true });
}

async function markOf(entry: Locator): Promise<{ readonly iterations: string; readonly name: string } | null> {
  const mark = entry.locator('[data-slot="badge"]');
  if ((await mark.count()) === 0) {
    return null;
  }
  return await mark.evaluate((node) => {
    const style = getComputedStyle(node);
    return { iterations: style.animationIterationCount, name: style.animationName };
  });
}

test("an idle buddy's rail entry is the Den and wears nothing", async ({ corpus, mount, page }) => {
  await using root = await hatchedOwner(noModelCall);
  const caller = await root.internalCallerFor(root.ownerId);
  await serveShell(page, corpus, caller);
  await mount<typeof BuddyShellStory>(STORY, {});
  const entry = denEntry(page, DEN_RAIL_NAMES.idle);
  await expect(entry).toBeVisible();
  expect(await markOf(entry)).toBeNull();
});

test("a running build breathes on the rail, and reduced motion stills it", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-rail-working", [{ text: "Done.", toolCalls: [], usage: USAGE }]);
  // The build's model call waits here, so the build is live while the page reads the status.
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const holdCompletions: ModelEdge = (execute) => async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && request.url.endsWith("/chat/completions")) {
      reached.resolve();
      await release.promise;
    }
    return await execute(request);
  };
  await using root = await hatchedOwner(() => replies.take(), holdCompletions);
  const caller = await root.internalCallerFor(root.ownerId);
  const { workloadId } = await startBuild(caller);
  const running = runBuild(root, workloadId);
  await using _released = {
    [Symbol.asyncDispose]: async (): Promise<void> => {
      release.resolve();
      await running;
    },
  };
  await reached.promise;
  await serveShell(page, corpus, caller);
  await page.emulateMedia({ reducedMotion: "no-preference", colorScheme: "no-preference", forcedColors: "none" });
  await mount<typeof BuddyShellStory>(STORY, {});
  const entry = denEntry(page, DEN_RAIL_NAMES.working);
  await expect(entry).toBeVisible();
  expect(await markOf(entry)).toEqual({ iterations: "infinite", name: "pulse" });

  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "no-preference", forcedColors: "none" });
  await expect.poll(async () => (await markOf(entry))?.iterations).toBe("1");
});

test("a question wears the attention mark, and its notification's Answer opens the question in the Den", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-rail-ask", [ASK_STEP, DONE_STEP]);
  await using root = await hatchedOwner(() => replies.take());
  const caller = await root.internalCallerFor(root.ownerId);
  const { sessionId, workloadId } = await startBuild(caller);
  // The ask holds its build open (D370), so the run is not awaited: the question's own notice is the cue that it is
  // open, and the answer at the end is what lets the run finish.
  const running = runBuild(root, workloadId);
  await questionOpen(caller, sessionId);
  await serveShell(page, corpus, caller);
  await mount<typeof BuddyShellStory>(STORY, {});

  const entry = denEntry(page, DEN_RAIL_NAMES.asking);
  await expect(entry).toBeVisible();
  // The attention mark is still: only work in progress breathes.
  expect(await markOf(entry)).toEqual({ iterations: "1", name: "none" });

  await page.getByRole("button", { name: NOTIFICATIONS_BELL_NAME }).first().click();
  await page.getByRole("button", { name: ANSWER_BUDDY_QUESTION_NAME, exact: true }).click();
  await expect(denEntry(page, DEN_RAIL_NAMES.asking)).toHaveAttribute("aria-current", "page");
  await expect(page.getByText(QUESTION, { exact: true })).toBeVisible();
  await answerAndFinish(caller, sessionId, running, "Lisbon.");
});

test("a draft waiting for the user wears the attention mark on the rail with its count", async ({ corpus, mount, page }) => {
  await using root = await hatchedOwner(noModelCall);
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.buddy.setGrants({ actions: [...AGENT_ACTIONS] });
  const changes = [{ section: "chat", key: "enterSends", value: false }];
  const stored = await root.services.buddy.writeDraft({ principal: await root.principalFor(root.ownerId), kind: "settings", value: { changes } });
  expect(stored.kind).toBe("stored");
  await serveShell(page, corpus, caller);
  await mount<typeof BuddyShellStory>(STORY, {});

  // The count is the inbox summary's: the sessions with proposals waiting plus the drafts waiting.
  const entry = denEntry(page, denRailWaitingName(1));
  await expect(entry).toBeVisible();
  // The attention mark is still: only work in progress breathes.
  expect(await markOf(entry)).toEqual({ iterations: "1", name: "none" });
});

test("the inbox is a palette action, not a console command, and its count stays on the rail", async ({ corpus, mount, page }) => {
  await using root = await hatchedOwner(noModelCall);
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.buddy.setGrants({ actions: [...AGENT_ACTIONS] });
  await caller.buddy.startSession({ name: "Drafts" });
  const changes = [{ section: "chat", key: "enterSends", value: false }];
  const stored = await root.services.buddy.writeDraft({ principal: await root.principalFor(root.ownerId), kind: "settings", value: { changes } });
  expect(stored.kind).toBe("stored");
  await serveShell(page, corpus, caller);
  await mount<typeof BuddyShellStory>(STORY, {});

  await denEntry(page, denRailWaitingName(1)).click();
  // The draft is the only thing waiting: no session holds a proposal, so a count of one is the draft's.
  expect(await caller.buddy.listProposals()).toEqual([]);

  // No console command lists the inbox, and /help names none.
  const chips = page.getByRole("group", { name: DEN_COMMANDS_NAME, exact: true }).getByRole("button");
  await expect(chips.filter({ hasText: "/inbox" })).toHaveCount(0);
  await page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true }).fill("/help");
  await page.keyboard.press("Enter");
  await expect(page.getByText(DEN_HELP_LINE, { exact: true })).toBeVisible();
  expect(DEN_HELP_LINE).not.toContain("/inbox");

  // From another section, the palette's "Open inbox" row is the door, and it carries no count even while one waits.
  await page.locator(".shell-rail").getByRole("button", { name: SECTION_LABELS.chats, exact: true }).click();
  expect(await dispatchCommandKey(page, { ctrlKey: true })).toBe(true);
  const palette = page.getByRole("dialog", { name: COMMAND_MODAL_TITLE, exact: true });
  const row = palette.getByRole("option", { name: DEN_PALETTE_INBOX_LABEL, exact: true });
  await expect(row).toBeVisible();
  await expect(row).toHaveText(DEN_PALETTE_INBOX_LABEL);
  await row.click();
  // The row opens the Den on its list: its entry is current and the list band's own start action shows.
  await expect(denEntry(page, denRailWaitingName(1))).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: DEN_NEW_SESSION_ACTION, exact: true })).toBeVisible();
});

test("a switched-off buddy's rail entry never asks for its waiting items", async ({ corpus, mount, page }) => {
  await using root = await hatchedOwner(noModelCall);
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.buddy.setOn({ on: false });
  // The two reads are not served: a request for either fails the case, because the server refuses both while it is off.
  await serveShell(
    page,
    corpus,
    caller,
    SHELL_PROCEDURES.filter((name) => name !== "buddy.listProposals" && name !== "buddy.reviewDrafts"),
  );
  await mount<typeof BuddyShellStory>(STORY, {});
  await expect(denEntry(page, DEN_RAIL_NAMES.idle)).toBeVisible();
  await absenceWindow(page, SETTLE_MS);
});

test("a draft the buddy leaves while a build runs reaches the rail when the build ends, with no Den open", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-rail-draft-at-end", [{ text: "Done.", toolCalls: [], usage: USAGE }]);
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const holdCompletions: ModelEdge = (execute) => async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && request.url.endsWith("/chat/completions")) {
      reached.resolve();
      await release.promise;
    }
    return await execute(request);
  };
  await using root = await hatchedOwner(() => replies.take(), holdCompletions);
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.buddy.setGrants({ actions: [...AGENT_ACTIONS] });
  const { workloadId } = await startBuild(caller);
  const running = runBuild(root, workloadId);
  await using _released = {
    [Symbol.asyncDispose]: async (): Promise<void> => {
      release.resolve();
      await running;
    },
  };
  await reached.promise;
  await serveShell(page, corpus, caller);
  await mount<typeof BuddyShellStory>(STORY, {});
  await expect(denEntry(page, DEN_RAIL_NAMES.working)).toBeVisible();
  // The build writes a draft and ends: the page learns of both only through the rail's own reads.
  const changes = [{ section: "chat", key: "enterSends", value: false }];
  const stored = await root.services.buddy.writeDraft({ principal: await root.principalFor(root.ownerId), kind: "settings", value: { changes } });
  expect(stored.kind).toBe("stored");
  release.resolve();
  await running;
  await expect(denEntry(page, denRailWaitingName(1))).toBeVisible({ timeout: BUILD_END_WAIT_MS });
});

test("a sleeping buddy is named asleep on the rail and wears nothing", async ({ corpus, mount, page }) => {
  await using root = await hatchedOwner(noModelCall);
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { idleMinutes: 1 } });
  root.clock.advance(2 * MS_PER_MINUTE);
  await serveShell(page, corpus, caller);
  await mount<typeof BuddyShellStory>(STORY, {});
  const entry = denEntry(page, DEN_RAIL_NAMES.asleep);
  await expect(entry).toBeVisible();
  expect(await markOf(entry)).toBeNull();
});

test.describe("on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("the You tab carries the Den's question, and the sheet's Den row wears its mark", async ({ corpus, mount, page }) => {
    using replies = finiteReplies("den-rail-ask-phone", [ASK_STEP, DONE_STEP]);
    await using root = await hatchedOwner(() => replies.take());
    const caller = await root.internalCallerFor(root.ownerId);
    const { sessionId, workloadId } = await startBuild(caller);
    const running = runBuild(root, workloadId);
    await questionOpen(caller, sessionId);
    await caller.notifications.markAllRead();
    await serveShell(page, corpus, caller);
    await mount<typeof BuddyShellStory>(STORY, {});

    const you = page.getByRole("button", { name: YOU_TAB_LABEL, exact: true });
    await expect(you).toHaveAccessibleDescription(new RegExp(DEN_RAIL_NAMES.asking, "u"));
    await expect(you.locator('[data-slot="badge"]')).not.toHaveCount(0);

    await you.click();
    const row = page.getByRole("dialog").getByRole("button", { name: DEN_SECTION_LABEL, exact: true });
    await expect(row).toBeVisible();
    await expect(page.getByRole("dialog").getByText(DEN_RAIL_NAMES.asking, { exact: true })).toBeAttached();
    await answerAndFinish(caller, sessionId, running, "Lisbon.");
  });
});
