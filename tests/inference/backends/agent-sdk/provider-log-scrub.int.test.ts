// @subject packages/inference/src/backends/agent-sdk/turn-stream.ts
// @subject packages/inference/src/backends/agent-sdk/log.ts
// The agent-sdk runtime's own words reach the `provider.*` log lines, and a runtime that echoes the connection's key in
// any of them must not put the key in a line. Each case drives a composed turn on the scripted child, which writes the
// key inside every word the runner logs, and reads the line back from the root's log ring: the field holds the runtime's
// word with the key scrubbed out of it.
import { toChatRequest } from "@orb/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { physicalSdkScenario, SDK_ROOM_CREDENTIAL, SDK_ROOM_MODEL, sdkRoom, seedRecallRoom } from "@orb/testkit/node/composed";
import { z } from "zod";
import {
  PROVIDER_COMPACTION_EVENT,
  PROVIDER_DRIFT_EVENT,
  PROVIDER_ERROR_EVENT,
  PROVIDER_LEAK_EVENT,
  PROVIDER_RATE_LIMIT_EVENT,
  PROVIDER_REFUSAL_EVENT,
  PROVIDER_TURN_EVENT,
} from "#inference/backends/http/provider-log.ts";
import { conformanceRoot } from "../../conformance/runtime.fixtures.ts";
import { wireConnection } from "../../roles/runtime.fixtures.ts";
import { assistantFrame, INIT, MODEL, REPLY, resultFrame } from "./turn.fixtures.ts";

const LINE_SCAN_LIMIT = 500;
const SESSION_RESETS_AT = 1_900_000_000;

const logRecordSchema = z.looseObject({ event: z.string() });

/** The runtime's word `word`, spoken with `key` inside it. */
const echoing = (key: string, word: string): string => `${word} ${key} tail`;

/** Each logged line of `event`, newest first, whole and parsed. */
function linesOf(logLines: readonly string[], event: string): { readonly line: string; readonly fields: Record<string, unknown> }[] {
  return logLines.flatMap((line) => {
    const record = logRecordSchema.safeParse(JSON.parse(line));
    return record.success && record.data.event === event ? [{ line, fields: record.data }] : [];
  });
}

/** The one line of `event`, which must not hold the key whole or in part. */
function scrubbedLine(logLines: readonly string[], event: string, key: string): Record<string, unknown> {
  const found = linesOf(logLines, event);
  expect(found, `${event} lines`).toHaveLength(1);
  const only = nonEmpty(found)[0];
  expect(only.line).not.toContain(key);
  return only.fields;
}

const wordsOf = (value: unknown): string => JSON.stringify(value);

test("a runtime that echoes the connection's key in each word it reports leaves the key out of every provider line", { tags: ["slow"] }, async () => {
  const key = SDK_ROOM_CREDENTIAL;
  const billedModel = echoing(key, "claude-billed");
  const word = (name: string): string => echoing(key, name);
  await using fixture = await sdkRoom({
    // The harness logs nothing by default; the provider lines ride the ring at info and above.
    server: { logLevel: "info" },
    policy: {
      frames: [
        {
          slot: "frame-1",
          frame: {
            type: "system",
            subtype: "model_refusal_no_fallback",
            ["original_model"]: SDK_ROOM_MODEL,
            ["request_id"]: null,
            content: "",
            ["api_refusal_category"]: word("cyber"),
          },
        },
        {
          slot: "frame-2",
          frame: { type: "system", subtype: "status", status: "compacting", ["compact_result"]: "failed", ["compact_error"]: word("compaction failed") },
        },
        {
          slot: "frame-3",
          frame: {
            type: "rate_limit_event",
            ["rate_limit_info"]: {
              status: "allowed_warning",
              utilization: 0.9,
              isUsingOverage: false,
              resetsAt: SESSION_RESETS_AT,
              rateLimitType: word("five_hour"),
              overageStatus: "rejected",
              errorCode: word("quota_exhausted"),
              overageDisabledReason: word("out_of_credits"),
            },
          },
        },
      ],
      modelUsage: {
        [billedModel]: {
          inputTokens: 4,
          outputTokens: 1,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
          costUSD: 0,
          webSearchRequests: 0,
          contextWindow: 32_000,
          maxOutputTokens: 1024,
        },
      },
      permissionDenials: [{ ["tool_name"]: word("Bash"), ["tool_use_id"]: "toolu_1", ["tool_input"]: {} }],
    },
  });
  expect((await fixture.turn()).aborted).toBe(false);
  const lines = fixture.h.root.observability.logLines(LINE_SCAN_LIMIT);

  // Each line's field carries the runtime's own word, so a scrub that blanked the field outright would fail here.
  expect(wordsOf(scrubbedLine(lines, PROVIDER_REFUSAL_EVENT, key)["category"])).toContain("cyber");
  expect(wordsOf(scrubbedLine(lines, PROVIDER_COMPACTION_EVENT, key)["compactError"])).toContain("compaction failed");
  const rateLimit = scrubbedLine(lines, PROVIDER_RATE_LIMIT_EVENT, key);
  expect(wordsOf([rateLimit["rateLimitType"], rateLimit["overageDisabledReason"], rateLimit["errorCode"]])).toEqual(
    expect.stringMatching(/five_hour.*out_of_credits.*quota_exhausted/u),
  );
  expect(wordsOf(scrubbedLine(lines, PROVIDER_DRIFT_EVENT, key)["billed"])).toContain("claude-billed");
  expect(wordsOf(scrubbedLine(lines, PROVIDER_LEAK_EVENT, key)["toolNames"])).toContain("Bash");
  expect(wordsOf(scrubbedLine(lines, PROVIDER_TURN_EVENT, key)["servedModel"])).toContain("claude-billed");
});

test("a failed turn whose runtime echoes the connection's key in its words and on stderr leaves the key out of the error line", {
  tags: ["slow"],
}, async () => {
  // Not shaped like a vendor token, so only the connection's own literal scrub can find it.
  const key = "controlled-physical-turn-native-token";
  const failure = resultFrame({
    subtype: "error_during_execution",
    ["is_error"]: true,
    errors: [echoing(key, "the tool server fell over")],
    result: undefined,
  });
  // The scripted child reports each prompt it receives on stderr, so the words the user sent come back as the runtime's.
  await using edge = physicalSdkScenario({ frames: [INIT, assistantFrame([{ type: "text", text: "scripted reply" }]), failure], reportPrompt: true });
  await using root = await conformanceRoot({ sdkSpawn: edge.spawn });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const turn = root.app.runtime.executor.runChatTurn(
    toChatRequest({
      connection: await wireConnection(root, { task: "chat", providerId: "claude-sub", model: MODEL, api: "agent-sdk", key }),
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: echoing(key, "the user's own line") }] }],
      chatId,
      signal: new AbortController().signal,
    }),
  );
  await expect(turn).rejects.toMatchObject({ kind: "server" });
  const error = scrubbedLine(root.observability.logLines(LINE_SCAN_LIMIT), PROVIDER_ERROR_EVENT, key);
  expect(error["message"]).toContain("the tool server fell over");
  expect(error["stderrTail"]).toContain("the user's own line");
});

test("a runtime that echoes the connection's key in the model it reports leaves the key out of the turn's usage and stored facts", {
  tags: ["slow"],
}, async () => {
  // Not shaped like a vendor token, so only the connection's own literal scrub can find it.
  const key = "controlled-served-model-native-token";
  const frames = [{ ...INIT, model: echoing(key, MODEL) }, assistantFrame([{ type: "text", text: REPLY }]), resultFrame()];
  await using edge = physicalSdkScenario({ frames });
  await using root = await conformanceRoot({ sdkSpawn: edge.spawn });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const result = await root.app.runtime.executor.runChatTurn(
    toChatRequest({
      connection: await wireConnection(root, { task: "chat", providerId: "claude-sub", model: MODEL, api: "agent-sdk", key }),
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
      chatId,
      signal: new AbortController().signal,
    }),
  );
  // The served model keeps the runtime's word, so a scrub that blanked it would fail here.
  expect(result.usage.servedModel).toContain(MODEL);
  expect(result.usage.servedModel).not.toContain(key);
  expect(JSON.stringify(result)).not.toContain(key);
});
