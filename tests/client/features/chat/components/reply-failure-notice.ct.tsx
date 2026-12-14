// A send whose message landed and whose reply then failed says so on the composer's line, with the server's reason and
// the next step, and raises no toast beside it. A send the room never took keeps its toast, with the provider's reason
// under it. A member is told the host's connection failed, on the line and in the toast, and is never sent to Connections.
// A reply the server refused for a sampler it was sent offers the fix that stops sending it, saved on the connection.
// @subject packages/client/src/features/chat/components/composer-reply-failure-line.tsx
// @subject packages/client/src/features/chat/hooks/use-send-message.ts
// @subject packages/client/src/features/chat/components/server-fact-fix.tsx

import {
  ADJUSTED_KNOB_NAMES,
  EMPTY_GENERATION_CAUSE,
  EMPTY_GENERATION_OP_CODE,
  PROMPT_TRANSFORM_ABORTED_OP_CODE,
  PROMPT_TRANSFORM_REFUSAL_DETAIL_KEYS,
  PROVIDER_FAILURE_REASON_PREFIX,
  promptTransformRefusalSentence,
  RATE_LIMIT_RESETS_AT_DETAIL_KEY,
} from "@orb/contracts/chat";
import type { ChatApi, GenerationCapability, ReasoningChannel, SamplerKnob } from "@orb/contracts/inference";
import { CHAT_APIS, CUSTOM_OPENAI_PROVIDER_ID, DEFAULT_SAMPLER_KEYS, DIALECT, SAMPLER_KNOBS, SERVER_TYPE_ROWS, WIRE } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import type { ChatId, UserConnectionId, UserId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { seedShellState } from "@orb/testkit/browser/spec";
import type { TrpcRecorder } from "@orb/testkit/ct";
import {
  noticeToast,
  ROOM_PROCEDURES,
  routeOrbSocket,
  routeTrpc,
  SECTION_PROCEDURES,
  SHELL_MOUNT_PROCEDURES,
  serveCorpusProcedures,
  trpcError,
} from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { nonEmpty, present } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_TEXT_MODEL,
  connectDevice,
  createCorpusHarness,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import type { Page } from "@playwright/test";
import { CONNECTION_FIXABLE_FAILURE_REASONS } from "#client/features/chat/lib/bus.ts";
import { CHAT_MESSAGE_INPUT_NAME, CHAT_SEND_NAME } from "#client/features/chat/lib/chat-surface-names.ts";
import { COMPOSER_GENERATE_REPLY_NAME, guidedControlName } from "#client/features/chat/lib/composer-menu-names.ts";
import { VARIANT_GENERATE_NAME } from "#client/features/chat/lib/message-action-names.ts";
import {
  HOST_CONNECTION_FAILED_COPY,
  OPEN_CONNECTIONS_NAME,
  REPLY_NOT_WRITTEN_LEAD,
  RETRY_REPLY_NAME,
  SEND_FAILED_TITLE,
  SWIPE_FAILED_LEAD,
  SWITCH_TO_AUTO_NAME,
} from "#client/features/chat/lib/send-failure-copy.ts";
import { STOP_SENDING_TOOLS_NAME, samplerRefusedLine, stopSendingSamplerName, TOOLS_REFUSED_LINE } from "#client/features/chat/lib/server-fact-copy.ts";
import { OPEN_PARAMS_NAME } from "#client/features/chat/lib/warning-notice.ts";
import { CHAT_API_LABELS } from "#client/lib/provider-labels.ts";
import { UNCOMPOSABLE_FAILURE_REASON } from "#contracts/chat/bus.ts";
import type { ChatRoomShellStory } from "./_chat-room-shell-stories.tsx";

const STORY = "tests/client/features/chat/components/_chat-room-shell-stories/ChatRoomShellStory";
const LINE = '[data-slot="composer-reply-failure"]';
const TOAST = '[data-slot="toast-root"]';
const RESET = '[data-slot="composer-reply-failure-reset"]';
const RATE_LIMITED_REASON = `${PROVIDER_FAILURE_REASON_PREFIX}rate_limit`;
const RESET_AT_MS = 1_900_000_000_000;
const DRAFT = "Open the door.";

type Harness = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;
/** The fixable reasons a provider's own HTTP status produces. The uncomposable turn is no HTTP answer: the server refuses it
 *  before it dials, so its case drives that real refusal below. */
type HttpFixableReason = Exclude<(typeof CONNECTION_FIXABLE_FAILURE_REASONS)[number], typeof UNCOMPOSABLE_FAILURE_REASON>;

/** The provider HTTP status the server classifies as each reason. A new HTTP-driven reason fails `tsc` until it has its status here. */
const REFUSAL_STATUS: Readonly<Record<HttpFixableReason, number>> = {
  ["provider_auth_failed"]: 401,
  ["provider_billing"]: 402,
  ["provider_model_unavailable"]: 404,
};

const REJECTED_KEY = CONNECTION_FIXABLE_FAILURE_REASONS[0];
const REJECTED_KEY_STATUS = REFUSAL_STATUS[REJECTED_KEY];

interface FailingProvider {
  readonly fetch: typeof fetch;
  /** Hold every chat completion until `open` resolves, so the room's bus reaches the page before the failure does. */
  holdUntil: (open: Promise<void>) => void;
}

/** The provider edge: every chat completion is answered by `answer`; the room's recall still embeds. */
function providerAnswering(answer: () => Response): FailingProvider {
  const embeddings = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
  });
  let gate: Promise<void> = Promise.resolve();
  return {
    fetch: async (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")) {
        await gate;
        return answer();
      }
      return await embeddings.execute(request);
    },
    holdUntil: (open): void => {
      gate = open;
    },
  };
}

/** Every chat completion is refused with this provider HTTP status. */
function failingProvider(status: number): FailingProvider {
  return providerAnswering(() => Response.json({ error: { message: "upstream refusal" } }, { status }));
}

/** Every chat completion ends with no prose and this finish reason: a model out of output limit, one that called tools only, or one that said nothing. */
function emptyProvider(finishReason: "length" | "tool_calls" | "stop"): FailingProvider {
  const frame = `data: ${JSON.stringify({ choices: [{ delta: { content: "" } }] })}`;
  return providerAnswering(
    () =>
      new Response(`${frame}\n\n${terminalSseLine({ finishReason, usage: { promptTokens: 4, completionTokens: 3 } })}\n\ndata: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      }),
  );
}

const PLAIN_SERVER: Partial<GenerationCapability> = { input: ["text"], context: { window: 32_000 } };

/** A room the owner hosts with a character reply, its chat turns bound to the scripted endpoint, which states `generation`. */
async function failingRoom(
  root: Harness,
  generation: Partial<GenerationCapability> = PLAIN_SERVER,
): Promise<{ readonly host: Caller; readonly chatId: ChatId; readonly connectionId: UserConnectionId }> {
  const principal = await root.principalFor(root.ownerId);
  const host = await root.internalCallerFor(root.ownerId);
  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: { kind: "generation", generation, server: { detectServer: false } },
  });
  await host.connection.setBinding({ task: "chat", connectionId: connection.id });
  for (const chat of (await host.chat.listChats({ limit: 100 })).items) {
    const detail = await host.chat.getChat({ chatId: chat.id });
    const { messages } = await host.chat.listMessages({ chatId: chat.id, limit: 6 });
    if (detail.viewerIsHost && messages.some((message) => message.role === "assistant" && message.characterId !== null && message.kind === "standard")) {
      return { host, chatId: chat.id, connectionId: connection.id };
    }
  }
  throw new Error("The corpus has no hosted room with a character reply");
}

/** The server's own sentence for this failure, read by sending through the same root. */
async function serverReason(caller: Caller, chatId: ChatId): Promise<string> {
  const failed = await caller.chat.send({ chatId, content: "Read the refusal.", timeZone: UTC_TIME_ZONE }).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : null),
  );
  if (failed === null) {
    throw new Error("The scripted provider failure did not fail the send");
  }
  return failed;
}

/** Open the room as `viewer`, every read and turn answered by that viewer's own root. With `bus`, the room's live
 *  events from the root reach the page, which is how the client learns its message landed. */
async function openRoom(
  page: Page,
  root: Harness,
  room: {
    readonly viewer: Caller;
    readonly chatId: ChatId;
    readonly provider: FailingProvider;
    readonly bus: boolean;
    /** The wire answer a Generate reply gets in place of the server's own, for a failure the harness cannot drive in real time. */
    readonly generateFailure?: ReturnType<typeof trpcError>;
    /** The wire answer a send gets in place of the server's own, for a refusal that needs a plugin to produce. */
    readonly sendFailure?: ReturnType<typeof trpcError>;
    /** The page size, when the case sets its own. */
    readonly viewport?: { readonly width: number; readonly height: number };
  },
): Promise<TrpcRecorder> {
  const { viewer, chatId, provider, bus, generateFailure, sendFailure } = room;
  if (room.viewport === undefined) {
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await seedShellState(page, { activeSection: "chats" });
  const rpc = routeTrpc(page, {
    ...serveCorpusProcedures(viewer, [
      ...SHELL_MOUNT_PROCEDURES,
      ...SECTION_PROCEDURES,
      ...ROOM_PROCEDURES,
      "persona.list",
      "rpg.getGame",
      "rpg.listTurnToolCalls",
      "chat.send",
      "chat.generate",
      "chat.swipe",
      "connection.resolveChatCapability",
      "connection.update",
      "connection.applyServerFix",
    ]),
    ...(generateFailure === undefined ? {} : { "chat.generate": () => generateFailure }),
    ...(sendFailure === undefined ? {} : { "chat.send": () => sendFailure }),
    // The socket below serves this room alone.
    "stream.attach": ({ ref }) => (ref.channel === "chat" && ref.chatId !== chatId ? trpcError({ code: "NOT_FOUND" }) : null),
    "stream.detach": ({ ref }) => (ref.channel === "chat" && ref.chatId !== chatId ? trpcError({ code: "NOT_FOUND" }) : null),
  });
  if (bus) {
    const socket = await routeOrbSocket(page, {
      awaitRooms: [{ channel: "chat", chatId }],
      frames: (signal) =>
        new Promise((resolve) => {
          const stop = root.app.liveBuses.chat.subscribeAllChatEvents(({ event, seq }) => {
            if (event.chatId === chatId && event.type === "messageCommitted" && event.view?.role === "user") {
              stop();
              resolve([{ channel: "chat", chatId, seq, event }]);
            }
          });
          signal.addEventListener("abort", stop, { once: true });
        }),
    });
    provider.holdUntil(socket.served());
  }
  return await rpc;
}

async function send(page: Page): Promise<void> {
  await page.getByRole("textbox", { name: CHAT_MESSAGE_INPUT_NAME, exact: true }).fill(DRAFT);
  await page.getByRole("button", { name: CHAT_SEND_NAME, exact: true }).click();
}

for (const [refusal, status] of Object.entries(REFUSAL_STATUS)) {
  test(`a reply that fails with ${refusal} after the message landed says why on the composer line, offers Connections, and raises no toast`, async ({
    mount,
    page,
  }) => {
    const provider = failingProvider(status);
    await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
    const { host, chatId } = await failingRoom(root);
    const reason = await serverReason(host, chatId);
    const rpc = await openRoom(page, root, { viewer: host, chatId, provider, bus: true });
    await mount<typeof ChatRoomShellStory>(STORY, { chatId, socket: true });
    await send(page);

    const line = page.locator(LINE);
    await expect(line).toBeVisible();
    await expect(line).toHaveAttribute("data-reason", refusal);
    await expect(line).toContainText(reason);
    await expect(line.getByRole("button", { name: OPEN_CONNECTIONS_NAME, exact: true })).toBeVisible();
    await expect(page.locator(TOAST)).toHaveCount(0);

    // The retry is the composer's own generate on the saved message; failing again, it keeps the line.
    await line.getByRole("button", { name: RETRY_REPLY_NAME, exact: true }).click();
    await expect.poll(() => rpc.inputs("chat.generate")).toMatchObject([{ chatId }]);
    await expect(page.locator(LINE)).toHaveAttribute("data-reason", refusal);
    await expect(page.locator(TOAST)).toHaveCount(0);
  });
}

// The harness runs a provider's retry backoff on controlled timers, so a real 429 cannot settle inside a browser test; the
// server half of this case is `tests/server/domain/chat/engine/rate-limit-failure.int.test.ts`, which reads the real
// formatter's detail for a real 429. This case scripts the wire answer that formatter produces.
test("a Generate reply the provider rate-limited says when the limit resets", async ({ mount, page }) => {
  const provider = failingProvider(REJECTED_KEY_STATUS);
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
  const { host, chatId } = await failingRoom(root);
  const resetsAt = RESET_AT_MS;
  const generateFailure = trpcError({
    code: "TOO_MANY_REQUESTS",
    message: "The provider is rate-limiting this connection.",
    reason: RATE_LIMITED_REASON,
    detail: { [RATE_LIMIT_RESETS_AT_DETAIL_KEY]: resetsAt },
  });
  await openRoom(page, root, { viewer: host, chatId, provider, bus: false, generateFailure });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  await generateReply(page);

  const line = page.locator(LINE);
  await expect(line).toHaveAttribute("data-reason", RATE_LIMITED_REASON);
  await expect(line.locator(RESET)).toHaveAttribute("data-resets-at", String(resetsAt));
});

// A transform's refusal is produced by a plugin the browser harness cannot run, so these cases script the wire answer
// the server's formatter gives it (`tests/server/domain/plugin/substrate/prompt-transform-abort.int.test.ts` drives the
// real refusal): the client owes the sender the server's sentence, which names the plugin and carries its reason. The
// words come from the refusal-copy home the server builds its message from.
const TRANSFORM_SOURCE = "Gatekeeper";
const TRANSFORM_REASON = "the gate is shut";
const TRANSFORM_REFUSAL = promptTransformRefusalSentence(TRANSFORM_SOURCE, TRANSFORM_REASON);
const transformRefusal = (): ReturnType<typeof trpcError> =>
  trpcError({
    code: "BAD_REQUEST",
    message: TRANSFORM_REFUSAL,
    reason: PROMPT_TRANSFORM_ABORTED_OP_CODE,
    detail: { [PROMPT_TRANSFORM_REFUSAL_DETAIL_KEYS.source]: TRANSFORM_SOURCE, [PROMPT_TRANSFORM_REFUSAL_DETAIL_KEYS.reason]: TRANSFORM_REASON },
  });

test("a send a prompt transform refused toasts the transform's own sentence, not a generic failure", async ({ mount, page }) => {
  const provider = failingProvider(REJECTED_KEY_STATUS);
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
  const { host, chatId } = await failingRoom(root);
  await openRoom(page, root, { viewer: host, chatId, provider, bus: false, sendFailure: transformRefusal() });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  await send(page);

  await expect(noticeToast(page, { title: TRANSFORM_REFUSAL })).toBeVisible();
  await expect(noticeToast(page, { title: SEND_FAILED_TITLE })).toHaveCount(0);
  await expect(page.locator(LINE)).toHaveCount(0);
});

test("a Generate reply a prompt transform refused says so on the composer line, in the transform's own sentence", async ({ mount, page }) => {
  const provider = failingProvider(REJECTED_KEY_STATUS);
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
  const { host, chatId } = await failingRoom(root);
  await openRoom(page, root, { viewer: host, chatId, provider, bus: false, generateFailure: transformRefusal() });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  await generateReply(page);

  const line = page.locator(LINE);
  await expect(line).toHaveAttribute("data-reason", PROMPT_TRANSFORM_ABORTED_OP_CODE);
  await expect(line).toContainText(TRANSFORM_REFUSAL);
  await expect(page.locator(TOAST)).toHaveCount(0);
});

test("a rejected key's failure line states no reset", async ({ mount, page }) => {
  const provider = failingProvider(REJECTED_KEY_STATUS);
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
  const { host, chatId } = await failingRoom(root);
  await openRoom(page, root, { viewer: host, chatId, provider, bus: true });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId, socket: true });
  await send(page);

  await expect(page.locator(LINE)).toHaveAttribute("data-reason", REJECTED_KEY);
  await expect(page.locator(LINE).locator(RESET)).toHaveCount(0);
});

test("a send whose message the client never saw land keeps the failed-send toast, with the provider's reason under it", async ({ mount, page }) => {
  const provider = failingProvider(REJECTED_KEY_STATUS);
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
  const { host, chatId } = await failingRoom(root);
  const reason = await serverReason(host, chatId);
  await openRoom(page, root, { viewer: host, chatId, provider, bus: false });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  await send(page);

  await expect(noticeToast(page, { title: SEND_FAILED_TITLE, description: reason })).toBeVisible();
  await expect(page.locator(LINE)).toHaveCount(0);
});

/** The failing room shared with the corpus member, with the host online so the member's turn runs at once (an
 *  offline host's room queues it, and nothing fails). Returns the member's caller and the host's own reason. */
async function memberRoom(
  root: Harness,
  memberId: UserId | undefined,
): Promise<{ readonly member: Caller; readonly chatId: ChatId; readonly hostReason: string } & Disposable> {
  if (memberId === undefined) {
    throw new Error("The corpus has no member identity");
  }
  const { host, chatId } = await failingRoom(root);
  await host.settings.updateAppSettings({ partial: { localMultiUser: true } });
  // The multi-human capability binds when a caller is built, so both callers follow the setting.
  const sharing = await root.internalCallerFor(root.ownerId);
  const member = await root.internalCallerFor(memberId);
  await member.invites.redeemInvite({ token: (await sharing.invites.createInvite({ chatId, input: {} })).token });
  const hostReason = await serverReason(sharing, chatId);
  const hostDevice = new AbortController();
  await connectDevice(root, root.ownerId, hostDevice.signal);
  return { member, chatId, hostReason, [Symbol.dispose]: () => hostDevice.abort() };
}

test("a member whose reply fails on the host's connection is told so, without the host's detail or a Connections door", async ({ corpus, mount, page }) => {
  const provider = failingProvider(REJECTED_KEY_STATUS);
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
  using shared = await memberRoom(root, corpus.memberIdentities?.sharedMember.viewer.userId);
  const chatId = shared.chatId;
  await openRoom(page, root, { viewer: shared.member, chatId, provider, bus: true });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId, socket: true });
  await send(page);

  const line = page.locator(LINE);
  await expect(line).toBeVisible();
  await expect(line).toHaveAttribute("data-reason", new RegExp(`^${PROVIDER_FAILURE_REASON_PREFIX}`, "u"));
  await expect(line.getByRole("button", { name: RETRY_REPLY_NAME, exact: true })).toBeVisible();
  // The host's own reason names the host's settings; the member reads neither it nor the door to them.
  await expect(line).not.toContainText(shared.hostReason);
  await expect(line.getByRole("button", { name: OPEN_CONNECTIONS_NAME, exact: true })).toHaveCount(0);
  await expect(page.locator(TOAST)).toHaveCount(0);
});

test("a member whose send the client never saw land reads the failed-send toast without the host's detail", async ({ corpus, mount, page }) => {
  const provider = failingProvider(REJECTED_KEY_STATUS);
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
  using shared = await memberRoom(root, corpus.memberIdentities?.sharedMember.viewer.userId);
  const chatId = shared.chatId;
  await openRoom(page, root, { viewer: shared.member, chatId, provider, bus: false });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  await send(page);

  await expect(noticeToast(page, { title: SEND_FAILED_TITLE, description: HOST_CONNECTION_FAILED_COPY })).toBeVisible();
  await expect(page.locator(TOAST)).not.toContainText(shared.hostReason);
  await expect(page.locator(LINE)).toHaveCount(0);
});

/** The server's own sentence for a failed generate, read by asking for the reply through the same root. */
async function generateReason(caller: Caller, chatId: ChatId): Promise<string> {
  const failed = await caller.chat.generate({ chatId, timeZone: UTC_TIME_ZONE }).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : null),
  );
  if (failed === null) {
    throw new Error("The scripted provider answer did not fail the generate");
  }
  return failed;
}

/** Press the composer's Generate reply, the control a guided response is also fired from. */
async function generateReply(page: Page): Promise<void> {
  // The room's tail line offers an action of the same name for an unanswered message, so the guided cluster is named.
  await page
    .locator('[data-slot="composer-guided-cluster"]')
    .getByRole("button", { name: guidedControlName(COMPOSER_GENERATE_REPLY_NAME, false), exact: true })
    .click();
}

// One row per cause the server states for a generation that ended with no prose; a cause added to the contract fails tsc here.
const EMPTY_KINDS: Record<
  (typeof EMPTY_GENERATION_CAUSE)[keyof typeof EMPTY_GENERATION_CAUSE],
  { readonly finishReason: "length" | "tool_calls" | "stop"; readonly paramsDoor: boolean }
> = {
  [EMPTY_GENERATION_CAUSE.outputLimit]: { finishReason: "length", paramsDoor: true },
  [EMPTY_GENERATION_CAUSE.toolCalls]: { finishReason: "tool_calls", paramsDoor: false },
  [EMPTY_GENERATION_CAUSE.noText]: { finishReason: "stop", paramsDoor: false },
};

for (const [cause, kind] of Object.entries(EMPTY_KINDS)) {
  test(`a Generate reply that ends with ${cause} names the failed action and the server's cause on the composer line, with a toast-free room`, async ({
    mount,
    page,
  }) => {
    const provider = emptyProvider(kind.finishReason);
    await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
    const { host, chatId } = await failingRoom(root);
    const reason = await generateReason(host, chatId);
    await openRoom(page, root, { viewer: host, chatId, provider, bus: false });
    await mount<typeof ChatRoomShellStory>(STORY, { chatId });
    await generateReply(page);

    const line = page.locator(LINE);
    await expect(line).toBeVisible();
    await expect(line).toHaveAttribute("data-reason", EMPTY_GENERATION_OP_CODE);
    await expect(line).toHaveAttribute("data-cause", cause);
    await expect(line).toContainText(`${REPLY_NOT_WRITTEN_LEAD} ${reason}`);
    // Only the output limit is a setting the host changes: the preset's Params. Another reply asks for the same call by its own control.
    await expect(line.getByRole("button", { name: OPEN_PARAMS_NAME, exact: true })).toHaveCount(kind.paramsDoor ? 1 : 0);
    await expect(line.getByRole("button", { name: RETRY_REPLY_NAME, exact: true })).toHaveCount(0);
    await expect(page.locator(TOAST)).toHaveCount(0);
  });
}

test("a Generate reply refused by the provider names the action, the provider's reason and the Connections door, and raises no toast", async ({
  mount,
  page,
}) => {
  const provider = failingProvider(REJECTED_KEY_STATUS);
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
  const { host, chatId } = await failingRoom(root);
  const reason = await generateReason(host, chatId);
  await openRoom(page, root, { viewer: host, chatId, provider, bus: false });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  await generateReply(page);

  const line = page.locator(LINE);
  await expect(line).toBeVisible();
  await expect(line).toHaveAttribute("data-reason", REJECTED_KEY);
  await expect(line).toContainText(`${REPLY_NOT_WRITTEN_LEAD} ${reason}`);
  await expect(line.getByRole("button", { name: OPEN_CONNECTIONS_NAME, exact: true })).toBeVisible();
  await expect(page.locator(TOAST)).toHaveCount(0);
});

test("a Generate reply the provider rejects as a bad request says why and offers no settings door, because no setting fixes it", async ({ mount, page }) => {
  const provider = providerAnswering(() => Response.json({ error: { message: "malformed request" } }, { status: 400 }));
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
  const { host, chatId } = await failingRoom(root);
  const reason = await generateReason(host, chatId);
  await openRoom(page, root, { viewer: host, chatId, provider, bus: false });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  await generateReply(page);

  const line = page.locator(LINE);
  await expect(line).toHaveAttribute("data-reason", new RegExp(`^${PROVIDER_FAILURE_REASON_PREFIX}`, "u"));
  await expect(line).toContainText(`${REPLY_NOT_WRITTEN_LEAD} ${reason}`);
  await expect(line.getByRole("button", { name: OPEN_CONNECTIONS_NAME, exact: true })).toHaveCount(0);
  await expect(line.getByRole("button", { name: OPEN_PARAMS_NAME, exact: true })).toHaveCount(0);
  await expect(page.locator(TOAST)).toHaveCount(0);
});

test("a member whose Generate reply ends on the host's output limit reads the cause and is not sent to the host's Params", async ({ corpus, mount, page }) => {
  const provider = emptyProvider("length");
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
  using shared = await memberRoom(root, corpus.memberIdentities?.sharedMember.viewer.userId);
  const chatId = shared.chatId;
  await openRoom(page, root, { viewer: shared.member, chatId, provider, bus: false });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  await generateReply(page);

  const line = page.locator(LINE);
  await expect(line).toHaveAttribute("data-cause", EMPTY_GENERATION_CAUSE.outputLimit);
  await expect(line).toContainText(REPLY_NOT_WRITTEN_LEAD);
  await expect(line.getByRole("button", { name: OPEN_PARAMS_NAME, exact: true })).toHaveCount(0);
});

test("a swipe that ends on the output limit says so on the composer line, where the room's other turn failures say theirs, with the Params door", async ({
  mount,
  page,
}) => {
  const provider = emptyProvider("length");
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
  const { host, chatId } = await failingRoom(root);
  const reason = await generateReason(host, chatId);
  await openRoom(page, root, { viewer: host, chatId, provider, bus: false });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  await page.getByRole("button", { name: VARIANT_GENERATE_NAME, exact: true }).click();

  const line = page.locator(LINE);
  await expect(line).toBeVisible();
  await expect(line).toHaveAttribute("data-cause", EMPTY_GENERATION_CAUSE.outputLimit);
  await expect(line).toContainText(`${SWIPE_FAILED_LEAD} ${reason}`);
  await expect(line.getByRole("button", { name: OPEN_PARAMS_NAME, exact: true })).toBeVisible();
  await expect(page.locator(TOAST)).toHaveCount(0);
});

// A turn no route composes, refused by the server before it dials. The host's chat connection is the user's own server,
// whose model thinks by default, pinned to Responses on a route that states the OpenRouter reasoning block, a channel the
// Responses body has no field for; its Chat Completions route carries the thinking as an effort word. The single-route
// control offers only that Responses route, which leaves no protocol to switch to.
const PINNED_API = "responses" satisfies ChatApi;
const AUTO_API = "chat-completions" satisfies ChatApi;
const MISFIT_CHANNEL = "openrouter-block" satisfies ReasoningChannel;
const WIDTHS = [
  { label: "phone", viewport: { width: 390, height: 844 }, touch: true },
  { label: "desktop", viewport: { width: 1280, height: 900 }, touch: false },
] as const;

/** Bind the host's chat to its own server pinned to a route whose reasoning channel the pinned protocol cannot carry;
 *  `pinned` keeps the Chat Completions route beside it, else the misfit route is the server's only one. */
async function uncomposableChat(root: Harness, pinned: boolean): Promise<UserConnectionId> {
  const host = await root.internalCallerFor(root.ownerId);
  const misfit = { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: [PINNED_API] } as const;
  const carrier = { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: [AUTO_API] } as const;
  const connection = await host.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    api: PINNED_API,
    label: pinned ? "Pinned" : "Own server",
    declared: {
      kind: "generation",
      server: { detectServer: false },
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"], defaultEffort: "medium" },
      },
      ownRoutes: pinned ? [carrier, misfit] : [misfit],
      routes: [{ route: { wire: WIRE.openaiCompat, api: PINNED_API, path: null }, features: { reasoningChannel: MISFIT_CHANNEL } }],
    },
  });
  await host.connection.setBinding({ task: "chat", connectionId: connection.id });
  return connection.id;
}

for (const { label, viewport, touch } of WIDTHS) {
  test.describe(`a turn no route composes at ${label} width`, () => {
    test.use({ viewport, isMobile: touch, hasTouch: touch });

    test("the host reads the protocols in the picker's words, switches to Auto, and then reads Retry", async ({ mount, page }) => {
      const provider = failingProvider(REJECTED_KEY_STATUS);
      await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
      const { chatId } = await failingRoom(root);
      const connectionId = await uncomposableChat(root, true);
      const host = await root.internalCallerFor(root.ownerId);
      // A send: its message lands, so the line offers Retry, the step the switch must come before.
      const rpc = await openRoom(page, root, { viewer: host, chatId, provider, bus: true, viewport });
      await mount<typeof ChatRoomShellStory>(STORY, { chatId, socket: true });
      await send(page);

      const line = page.locator(LINE);
      await expect(line).toHaveAttribute("data-reason", UNCOMPOSABLE_FAILURE_REASON);
      // The protocols read as the picker names them, and no wire id of a protocol reaches the line.
      await expect(line).toContainText(CHAT_API_LABELS[PINNED_API]);
      await expect(line).toContainText(CHAT_API_LABELS[AUTO_API]);
      for (const api of CHAT_APIS) {
        await expect(line).not.toContainText(api);
      }
      // Retry can only fail the same way before the switch, so the switch is the one step offered.
      await expect(line.getByRole("button", { name: RETRY_REPLY_NAME, exact: true })).toHaveCount(0);
      const box = await line.boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);

      await line.getByRole("button", { name: SWITCH_TO_AUTO_NAME, exact: true }).click();
      await expect.poll(() => rpc.inputs("connection.update")).toEqual([{ connectionId, patch: { api: "auto" } }]);
      // Done: the switch gives way to the line that says so, and Retry is the next step, with focus on it.
      await expect(line.getByRole("button", { name: SWITCH_TO_AUTO_NAME, exact: true })).toHaveCount(0);
      await expect(line.locator('[data-slot="composer-reply-failure-switched"]')).toBeVisible();
      await expect(line.getByRole("button", { name: RETRY_REPLY_NAME, exact: true })).toBeFocused();
    });
  });
}

for (const { label, viewport, touch } of WIDTHS) {
  test.describe(`a turn no protocol of the connection carries at ${label} width`, () => {
    test.use({ viewport, isMobile: touch, hasTouch: touch });

    // The real refusal: the server's planner refuses the turn before it dials, so no provider status stands in for it.
    test("offers no switch, keeps Retry, and sends the host to Connections, the only place the fix is", async ({ mount, page }) => {
      const provider = failingProvider(REJECTED_KEY_STATUS);
      await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
      const { chatId } = await failingRoom(root);
      await uncomposableChat(root, false);
      const host = await root.internalCallerFor(root.ownerId);
      await openRoom(page, root, { viewer: host, chatId, provider, bus: true, viewport });
      await mount<typeof ChatRoomShellStory>(STORY, { chatId, socket: true });
      await send(page);

      const line = page.locator(LINE);
      // The line stated the failure before the switch's absence is read.
      await expect(line).toHaveAttribute("data-reason", UNCOMPOSABLE_FAILURE_REASON);
      await expect(line.getByRole("button", { name: RETRY_REPLY_NAME, exact: true })).toBeVisible();
      await expect(line.getByRole("button", { name: SWITCH_TO_AUTO_NAME, exact: true })).toHaveCount(0);
      await expect(line.getByRole("button", { name: OPEN_CONNECTIONS_NAME, exact: true })).toBeVisible();
      const box = await line.boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
    });
  });
}

test("a member reads no switch to Auto: the connection is the host's", async ({ corpus, mount, page }) => {
  const provider = failingProvider(REJECTED_KEY_STATUS);
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
  using shared = await memberRoom(root, corpus.memberIdentities?.sharedMember.viewer.userId);
  await uncomposableChat(root, true);
  const chatId = shared.chatId;
  await openRoom(page, root, { viewer: shared.member, chatId, provider, bus: false });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  await generateReply(page);

  const line = page.locator(LINE);
  await expect(line).toHaveAttribute("data-reason", UNCOMPOSABLE_FAILURE_REASON);
  await expect(line).toContainText(HOST_CONNECTION_FAILED_COPY);
  await expect(line.getByRole("button", { name: SWITCH_TO_AUTO_NAME, exact: true })).toHaveCount(0);
  await expect(line.getByRole("button", { name: OPEN_CONNECTIONS_NAME, exact: true })).toHaveCount(0);
});

/** The first sampler a request body carries, under the wire names a stock server reads. */
function firstSentKnob(body: object): SamplerKnob | undefined {
  return SAMPLER_KNOBS.find((knob) => Object.hasOwn(body, DEFAULT_SAMPLER_KEYS[knob]));
}

/** A server that takes every sampler but refuses the first one a turn sends, naming it as OpenAI names a refused field. */
function samplerRefusingProvider(bodies: object[]): FailingProvider {
  const embeddings = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
  });
  let gate: Promise<void> = Promise.resolve();
  return {
    fetch: async (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (request.method !== "POST" || !new URL(request.url).pathname.endsWith("/chat/completions")) {
        return await embeddings.execute(request);
      }
      await gate;
      const body: unknown = await request.json();
      if (typeof body !== "object" || body === null) {
        throw new Error("The chat request carried no JSON body");
      }
      bodies.push(body);
      const knob = firstSentKnob(body);
      const param = knob === undefined ? {} : { param: DEFAULT_SAMPLER_KEYS[knob] };
      return Response.json({ error: { message: "Unrecognized request argument supplied", ...param } }, { status: 400 });
    },
    holdUntil: (open): void => {
      gate = open;
    },
  };
}

test("a reply the server refused for a sampler offers the fix that stops sending it, saved on the connection", async ({ mount, page }) => {
  const bodies: object[] = [];
  const provider = samplerRefusingProvider(bodies);
  await using root = await createCorpusHarness(undefined, { providerFetch: provider.fetch });
  const sampling = { temperature: { min: 0, max: 2 }, topP: { min: 0, max: 1 }, topK: { min: 0, max: 200 }, minP: { min: 0, max: 1 } };
  const { host, chatId, connectionId } = await failingRoom(root, { ...PLAIN_SERVER, sampling });
  // The host's preset sets Top K alone, so Top K is the sampler the turn sends and the server refuses.
  const preset = await host.preset.create({ name: "Top K", kind: "generation" });
  await host.preset.update({ id: preset.id, config: { ...DEFAULT_PROMPT_CONFIG, params: { topK: 40 } } });
  await host.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
  await serverReason(host, chatId);
  const knob: SamplerKnob = "topK";
  const refusedKey = DEFAULT_SAMPLER_KEYS[knob];
  expect(bodies[0]).toHaveProperty(refusedKey, 40);
  const label = ADJUSTED_KNOB_NAMES[knob].label;
  const rpc = await openRoom(page, root, { viewer: host, chatId, provider, bus: false });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  await generateReply(page);

  const line = page.locator(LINE);
  await expect(line.locator('[data-slot="composer-reply-failure-fact"]')).toHaveText(samplerRefusedLine(label));
  await line.getByRole("button", { name: stopSendingSamplerName(label), exact: true }).click();
  await expect(line.locator('[data-slot="composer-reply-failure-fix-saved"]')).toBeVisible();
  // The fix is the connection's, never the preset's: the server verb saved the knob off the connection's sampler set.
  expect(rpc.inputs("connection.applyServerFix")).toEqual([{ connectionId, fix: { kind: "sampler", knob } }]);
  const saved = await host.connection.get({ connectionId });
  expect(present(present(saved.declared?.generation).sampling)).not.toHaveProperty(knob);

  // A Generate reply is started again by its own control, so the line offers no Retry of its own.
  await expect(line.getByRole("button", { name: RETRY_REPLY_NAME, exact: true })).toHaveCount(0);
  const before = bodies.length;
  await generateReply(page);
  await expect.poll(() => bodies.length).toBeGreaterThan(before);
  // The next turn's body no longer carries the refused sampler.
  expect(nonEmpty(bodies.slice(before))[0]).not.toHaveProperty(refusedKey);
});

// llama.cpp started without `--jinja` refuses `tools[]` with this sentence while its own `/props` still reports the template's tool support.
const JINJA_REFUSAL = "tools param requires --jinja flag";

test("a reply the server refused for carrying tools says so and offers the fix that stops sending them, saved on the connection", async ({ mount, page }) => {
  const provider = providerAnswering(() => Response.json({ error: { message: JINJA_REFUSAL } }, { status: 400 }));
  const sent: unknown[] = [];
  const recording: FailingProvider = {
    ...provider,
    fetch: async (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")) {
        sent.push(await request.clone().json());
      }
      return await provider.fetch(request);
    },
  };
  await using root = await createCorpusHarness(undefined, { providerFetch: recording.fetch });
  const { chatId } = await failingRoom(root);
  const host = await root.internalCallerFor(root.ownerId);
  // The server type that states the jinja refusal among its error spellings, so no spelling is typed here.
  const llamaCpp = SERVER_TYPE_ROWS.find((row) => row.features?.errorSpellings?.includes("llama-cpp-jinja"));
  if (llamaCpp === undefined) {
    throw new Error("No server type states the llama-cpp-jinja error spelling");
  }
  const connection = await host.connection.create({
    providerId: llamaCpp.id,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: "Llama server",
    declared: { kind: "generation", generation: { ...PLAIN_SERVER, tools: { parallel: true } }, server: { detectServer: false } },
  });
  await host.connection.setBinding({ task: "chat", connectionId: connection.id });
  // The room offers its characters the reaction tool, so the turn carries tools.
  await host.settings.updateUserSettingsSection({ section: "chat", patch: { charactersCanReact: true } });
  const rpc = await openRoom(page, root, { viewer: host, chatId, provider, bus: true });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId, socket: true });
  await send(page);

  const line = page.locator(LINE);
  // Positive control: the refused request did carry tools, which is the turn the refusal answers.
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  expect(sent[0]).toHaveProperty("tools");
  await expect(line.locator('[data-slot="composer-reply-failure-fact"]')).toHaveText(TOOLS_REFUSED_LINE);
  await line.getByRole("button", { name: STOP_SENDING_TOOLS_NAME, exact: true }).click();
  await expect(line.locator('[data-slot="composer-reply-failure-fix-saved"]')).toBeVisible();
  expect(rpc.inputs("connection.applyServerFix")).toEqual([{ connectionId: connection.id, fix: { kind: "tools-off" } }]);
});
