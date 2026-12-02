// @subject packages/server/src/domain/buddy/substrate/context.ts
// @subject packages/server/src/domain/buddy/verbs/loop.ts
// A chat turn and a build step on ONE Anthropic connection, captured at the vendor edge. Each body must pin the
// history breakpoint the shared counter names for the very rows it submitted, at the last row the next turn will
// resend unchanged: chat's own row is volatile, so chat pins the row above it; a build's record ends on the tool
// result, so the step pins that row. The two numbers differ because the histories differ, never because the rule
// does — one helper, one pin rule.

import { createCharacterSchema } from "@orb/contracts/character";
import { BUDDY_TASK, builtinProvider, modelIdSchema } from "@orb/contracts/inference";
import { cacheDepthCovering, rowIndexAtCacheDepth } from "@orb/inference";
import type { JsonValue } from "@orb/kit/json";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { anthropicSse, messageEnd, messageStart, textBlock, toolUseBlock } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { inputMessages } from "../../chat/persona-cache-physical.ts";
import { MESSAGES_PATH, wireOf } from "../../chat/scenario-physical.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild } from "./build-run.ts";

const CLAUDE = modelIdSchema.parse("claude-opus-5-5");
// A card big enough that the chat room's own prefix clears the model's cache floor without leaning on the buddy's
// system prompt: the two bodies must prove history markers on their own.
const CARD = `aria the archivist\n${"A patient archivist catalogs the observatory's numbered books.\n".repeat(512)}`;

const partSchema = z.looseObject({ type: z.string(), ["cache_control"]: z.unknown().optional() });
const bodySchema = z.object({
  messages: z.array(z.object({ role: z.string(), content: z.union([z.string(), z.array(partSchema)]) })),
});
type VendorBody = z.infer<typeof bodySchema>;

interface ScriptedStep {
  readonly text?: string;
  readonly call?: { readonly name: string; readonly args: Readonly<Record<string, unknown>> };
}

/** The Messages API at its edge: each request consumes the next scripted step, whatever the caller's intent. */
function scriptedVendor(steps: readonly ScriptedStep[]): { readonly fetch: typeof fetch; readonly bodies: VendorBody[] } {
  const bodies: VendorBody[] = [];
  const fetchMessages: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (!new URL(request.url).pathname.endsWith(MESSAGES_PATH)) {
      throw new Error(`unscripted provider request: ${request.url}`);
    }
    bodies.push(bodySchema.parse(await request.json()));
    const step = steps[bodies.length - 1];
    if (step === undefined) {
      throw new Error(`the vendor has no reply for request ${String(bodies.length)}`);
    }
    return anthropicSse([
      messageStart(CLAUDE, { input: 100 }),
      ...(step.call === undefined
        ? textBlock(0, step.text ?? "")
        : toolUseBlock(0, { id: `toolu_${String(bodies.length)}`, name: step.call.name, inputJson: JSON.stringify(step.call.args) })),
      ...messageEnd({ stopReason: step.call === undefined ? "end_turn" : "tool_use" }),
    ]);
  };
  return { fetch: fetchMessages, bodies };
}

/** A real room and its real graph; the vendor answers both the room's turn and the buddy's build on one root. */
async function roomOn(vendor: { readonly fetch: typeof fetch }): Promise<ChatRoot> {
  const endpoint = builtinProvider("anthropic")?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("the canonical Anthropic provider has no endpoint");
  }
  const hostname = new URL(endpoint).hostname;
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused cache-depth corpus reply",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  return await createChatRoot({
    memoryEnabled: false,
    characters: [createCharacterSchema.parse({ handle: "aria", name: "aria", description: CARD })],
    transcript: [
      { role: "user", content: "First question." },
      { role: "assistant", speakerHandle: "aria", content: "First answer." },
      { role: "user", content: "Second question." },
      { role: "assistant", speakerHandle: "aria", content: "Second answer." },
    ],
    server: {
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: {
        resolver: (host): Promise<readonly string[]> =>
          host === hostname ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted provider address: ${host}`)),
      },
    },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      return request.method === "POST" && new URL(request.url).pathname.endsWith(MESSAGES_PATH) ? await vendor.fetch(request) : await corpus.execute(request);
    },
  });
}

/** One Anthropic connection serving both tasks, and a hatched buddy whose builds run on it. */
async function buddyOn(h: ChatRoot): Promise<{ readonly sessionId: Awaited<ReturnType<ChatRoot["caller"]["buddy"]["startSession"]>>["id"] }> {
  const caller = await h.root.internalCallerFor(h.owner.userId);
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: "anthropic", key: "controlled-cache-depth-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model: CLAUDE,
    allowBackground: true,
  });
  await caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  await caller.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
  const sessionId = (await caller.buddy.startSession({ name: "cache depth" })).id;
  // The buddy's own task binding, over the SAME connection row the chat task uses.
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  return { sessionId };
}

function markedRows(rows: readonly JsonValue[]): number[] {
  return rows.flatMap((row, index) => (rowHasMarker(row) ? [index] : []));
}

function rowHasMarker(row: JsonValue): boolean {
  return (
    row !== null &&
    typeof row === "object" &&
    !Array.isArray(row) &&
    Array.isArray(row["content"]) &&
    row["content"].some((part) => part !== null && typeof part === "object" && !Array.isArray(part) && part["cache_control"] !== undefined)
  );
}

/** The role axis the shared counter reads; the native wire files a stored `tool` row as a `user` message. */
function rolesOf(rows: readonly JsonValue[]): { readonly role: "user" | "assistant" | "tool" }[] {
  return rows.map((row) => {
    if (row === null || typeof row !== "object" || Array.isArray(row)) {
      throw new Error("a captured vendor message is not an object");
    }
    const content = row["content"];
    if (Array.isArray(content) && content.some((part) => part !== null && typeof part === "object" && !Array.isArray(part) && part["type"] === "tool_result")) {
      return { role: "tool" };
    }
    const role = row["role"];
    if (role === "assistant" || role === "user") {
      return { role };
    }
    throw new Error(`unexpected vendor role ${JSON.stringify(role)}`);
  });
}

/** The two breakpoints the placer writes for `pin`, per the shared counter: the pin itself and its lookback leg. */
function expectedMarkers(rows: readonly JsonValue[], pin: number): number[] {
  const roles = rolesOf(rows);
  const depth = cacheDepthCovering(roles, pin);
  if (depth === undefined) {
    throw new Error("the captured history has no covering depth");
  }
  return [rowIndexAtCacheDepth(roles, depth), rowIndexAtCacheDepth(roles, depth + 2)]
    .filter((index): index is number => index !== undefined)
    .toSorted((left, right) => left - right);
}

function hasToolResult(rows: readonly JsonValue[], index: number): boolean {
  const row = rows[index];
  return (
    row !== null &&
    typeof row === "object" &&
    !Array.isArray(row) &&
    Array.isArray(row["content"]) &&
    row["content"].some((part) => part !== null && typeof part === "object" && !Array.isArray(part) && part["type"] === "tool_result")
  );
}

test("a build step pins the cache depth the shared counter names, exactly as a chat turn on the same connection does", {
  tags: ["slow"],
  timeout: 180_000,
}, async () => {
  const vendor = scriptedVendor([{ text: "A third answer." }, { call: { name: "bash", args: { script: "echo hi" } } }, { text: "Done." }]);
  await using h = await roomOn(vendor);
  const { sessionId } = await buddyOn(h);

  const chat = await wireOf(h, () => h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Third question." }), MESSAGES_PATH);
  const chatRows = inputMessages(chat.newest);
  // Chat's own new row is volatile; the pin sits on the reply above it (the vendor's second-to-last message).
  const chatPin = chatRows.length - 2;
  expect(markedRows(chatRows), "the chat turn marks exactly the pair the shared counter names").toStrictEqual(expectedMarkers(chatRows, chatPin));
  expect(markedRows(chatRows)).toHaveLength(2);
  expect(markedRows(chatRows).at(-1), "the newer chat marker is on the last completed reply").toBe(chatPin);

  const build = await wireOf(h, () => runBuild(h.root, h.owner, { sessionId, text: "Say hi." }), MESSAGES_PATH);
  expect(builtResult(build.outcome)).toMatchObject({ end: "replied", reply: "Done." });
  expect(build.bodies).toHaveLength(2);

  // The first step's copy is the session's one user entry: a depth of 0 pins that row and nothing above it.
  const firstRows = inputMessages(build.bodies[0]);
  expect(markedRows(firstRows), "a one-row history marks its pin, which a dropped depth would not mark at all").toStrictEqual(
    expectedMarkers(firstRows, firstRows.length - 1),
  );

  // The second step's record ends on the tool result: the pin is that row, and the lookback leg is two groups above.
  const stepRows = inputMessages(build.newest);
  const stepPin = stepRows.length - 1;
  expect(hasToolResult(stepRows, stepPin), "the build's last stored row is the tool result").toBe(true);
  expect(markedRows(stepRows), "the build step marks exactly the pair the shared counter names").toStrictEqual(expectedMarkers(stepRows, stepPin));
  expect(markedRows(stepRows)).toHaveLength(2);
  expect(markedRows(stepRows).at(-1), "the newer build marker is on the last stored row, above its synthetic tail").toBe(stepPin);

  // The comparison the two captures exist for: both bodies mark the last completed exchange with the same pair rule.
  expect(markedRows(stepRows)[0], "the lookback leg sits two role groups above the pin").toBe(0);
  expect(markedRows(chatRows)[0]).toBeLessThan(markedRows(chatRows)[1] ?? -1);
});
