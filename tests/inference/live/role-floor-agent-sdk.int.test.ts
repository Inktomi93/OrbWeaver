// @subject packages/inference/src/backends/agent-sdk/turn-input.ts
// The same-role run on the Agent SDK, which has no HTTP body: the transcript the real bundled Claude Code process is
// resumed from. Two players' adjacent user rows must seed as one user frame with a block per row, so the seed
// alternates; the user's turn rides as the prompt and a note a preset injected above it rides the prompt hook. The
// seed is read from the resume directory the query materialized for the spawn, because the process, not a request
// body, is where the Agent SDK reads it. The process answering does not prove the shape: it also answers from a seed
// that does not alternate, so the frames are what the case holds. Tagged `live`, so only `E2E_LIVE=1` runs it; it
// skips naming the key it looked for when none is set, and skips as "key unusable" when the runtime rejects it. It
// spends a fraction of a cent on the runtime's cheapest model.
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WIRE_CAPTURES_ROUTE, wireCapturesResponseSchema } from "@orb/contracts/debug";
import { declaredCapabilitySchema } from "@orb/contracts/inference";
import type { ChatHistoryMessage, ProviderErrorKind } from "@orb/inference";
import { toChatRequest } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";
import { inlineSpeaker } from "@orb/kit/speaker-label";
import { builtinAgentSdkRow } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { seedRecallRoom } from "@orb/testkit/node/composed";
import { ownedTempDir, resolvedFor, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { conformanceRoot } from "../conformance/runtime.fixtures.ts";
import { keyFromNames, keyNamesOf, noKeyReason } from "./live-key.fixtures.ts";
import { ALICE, BOB, KNOCK, NOTE, WAIT, WAVE } from "./role-floor.fixtures.ts";

const KEY_NAMES = keyNamesOf("anthropic");
const KEY = keyFromNames(KEY_NAMES);
// The runtime's alias for its cheapest model.
const MODEL = "haiku";
const AUTH_FAILED: ProviderErrorKind = "auth_failed";
const LIVE_TIMEOUT_MS = 180_000;
const KEEPER = "The keeper lifts the lantern.";
const RESUME_DIR_PREFIX = "claude-resume-";

/** Two players' adjacent rows, the keeper's reply, a preset's note at depth 1, and the user's turn. */
const HISTORY: readonly ChatHistoryMessage[] = [
  { role: "user", name: ALICE, content: [{ type: "text", text: KNOCK }] },
  { role: "user", name: BOB, content: [{ type: "text", text: WAVE }] },
  { role: "assistant", content: [{ type: "text", text: KEEPER }] },
  { role: "system", content: NOTE },
  { role: "user", name: ALICE, content: [{ type: "text", text: WAIT }] },
];

interface SeedFrame {
  readonly role: unknown;
  readonly texts: readonly unknown[];
}

// Every transcript file under the resume directories the query materialized, as its parsed lines.
function transcriptEntries(): readonly unknown[] {
  const projects = readdirSync(tmpdir())
    .filter((name) => name.startsWith(RESUME_DIR_PREFIX))
    .flatMap((directory) => readdirSync(join(tmpdir(), directory, "projects")).map((project) => join(tmpdir(), directory, "projects", project)));
  return projects
    .flatMap((project) =>
      readdirSync(project)
        .filter((name) => name.endsWith(".jsonl"))
        .map((file) => join(project, file)),
    )
    .flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line.length > 0),
    )
    .map((line): unknown => JSON.parse(line));
}

function frameOf(entry: unknown): readonly SeedFrame[] {
  const message = isPlainObject(entry) ? entry["message"] : undefined;
  const content = isPlainObject(message) ? message["content"] : undefined;
  if (isPlainObject(message) && Array.isArray(content)) {
    return [{ role: message["role"], texts: content.map((block: unknown) => (isPlainObject(block) ? block["text"] : undefined)) }];
  }
  return [];
}

// The transcript the query materialized for the spawn, read the instant the child exists: the query deletes its
// resume directory when the turn ends.
function seedFramesOf(): readonly SeedFrame[] {
  return transcriptEntries().flatMap(frameOf);
}

test("a same-role run seeds a real Claude Code process as alternating frames, and the process answers", { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async ({
  skip,
}) => {
  if (KEY === null) {
    return skip(noKeyReason("Anthropic", KEY_NAMES));
  }
  await using lifetime = new AsyncDisposableStack();
  const home = await ownedTempDir(lifetime, "orb-live-agent-sdk-home-");
  let seeded: readonly SeedFrame[] = [];
  await using root = await conformanceRoot({
    secretBoxKey: SECRET_BOX_TEST_KEY,
    sdkNative: {
      onNativeProcessCreated: (): void => {
        seeded = seedFramesOf();
      },
    },
    startJobs: false,
    hostEnv: { ["HOME"]: home },
  });
  const principal = await root.principalFor(root.ownerId);
  const row = builtinAgentSdkRow("apiKey");
  const credential = await root.services.credentials.add({ principal, provider: row.id, key: KEY });
  const connection = await root.services.connection.create({
    principal,
    providerId: row.id,
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    allowBackground: true,
    declared: declaredCapabilitySchema.parse({ kind: "generation", generation: { input: ["text"] } }),
  });
  const { resolved } = await root.app.runtime.resolve({
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: connection.id,
    reach: "held",
  });
  // A seeded room, so the turn is seeded and its session recorded: a chatless turn is never resumed.
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const turn = await root.app.runtime.executor
    .runChatTurn(
      toChatRequest({
        chatId,
        signal: new AbortController().signal,
        connection: resolvedFor(resolved, "chat"),
        params: {},
        systemPrompt: { static: "Answer in one short line.", dynamic: "" },
        history: [...HISTORY],
      }),
    )
    .catch((error: unknown) => {
      if (typeof error === "object" && error !== null && "kind" in error && error.kind === AUTH_FAILED) {
        return skip("Anthropic key unusable: the runtime rejected it");
      }
      throw error;
    });
  expect(turn.reply.trim().length).toBeGreaterThan(0);
  // Two user rows made one frame with a block per row, then the keeper: the seed alternates.
  expect(seeded).toEqual([
    { role: "user", texts: [inlineSpeaker(ALICE, KNOCK), inlineSpeaker(BOB, WAVE)] },
    { role: "assistant", texts: [KEEPER] },
  ]);
  // The user's turn is the prompt, and the preset's note rides beside it as the hook's context.
  const response = await root.http.request(`${WIRE_CAPTURES_ROUTE}?chatId=${chatId}`);
  const [captured] = wireCapturesResponseSchema.parse(await response.json()).captures;
  expect(captured?.body["prompt"]).toBe(inlineSpeaker(ALICE, WAIT));
  expect(String(captured?.body["hookContext"])).toContain(NOTE);
});
