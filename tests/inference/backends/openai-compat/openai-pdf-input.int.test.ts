// @subject packages/inference/src/capability/sources/curated/openai.ts
// A PDF attached to a turn on a direct OpenAI model the fact matrix marks as taking documents reaches the vendor as a
// file part on both routes: a `file` content part with its bytes on Chat Completions, an `input_file` on Responses.
// The model's facts come from the curated rows alone, so the case reads what a user's connection resolves.
import { PDF_MIME } from "@orb/contracts/assets";
import type { ChatApi } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { ChatHistoryMessage } from "@orb/inference";
import { mediaPart } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiResponsesServer, openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const MODEL = "gpt-6-luna";
const ASK = "What does the attached file say?";
const PDF_BASE64 = Buffer.from("%PDF-1.4 the quarterly report").toString("base64");
const PDF_DATA_URL = `data:${PDF_MIME};base64,${PDF_BASE64}`;
const HISTORY: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: ASK }, mediaPart({ kind: "file", url: PDF_DATA_URL, mediaType: PDF_MIME })] },
];

/** The user row's content parts on the route's own body: `messages` on Chat Completions, `input` on Responses. */
function userParts(api: ChatApi, body: RecordedRequest["body"]): unknown {
  const rows = body[api === "responses" ? "input" : "messages"];
  const row = Array.isArray(rows) ? rows.find((candidate) => isPlainObject(candidate) && candidate["role"] === "user") : undefined;
  return isPlainObject(row) ? row["content"] : undefined;
}

type OpenAiApi = "chat-completions" | "responses";

async function turnOn(api: OpenAiApi, providerFetch: typeof fetch): Promise<void> {
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: MODEL, api });
  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: HISTORY,
  });
}

async function pdfTurn(api: OpenAiApi): Promise<RecordedRequest["body"]> {
  const recorded: RecordedRequest[] = [];
  if (api === "responses") {
    using server = openAiResponsesServer(recorded, () => ({ kind: "text", text: "A report." }));
    await turnOn(api, server.execute);
  } else {
    using server = openAiServer(recorded, () => ({}));
    await turnOn(api, server.execute);
  }
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the chat turn reached no endpoint");
  }
  return first.body;
}

test("a PDF on a direct GPT chat turn rides Chat Completions as a file part carrying its bytes", async () => {
  expect(userParts("chat-completions", await pdfTurn("chat-completions"))).toEqual([
    { type: "text", text: ASK },
    { type: "file", file: { filename: expect.any(String), ["file_data"]: `data:application/pdf;base64,${PDF_BASE64}` } },
  ]);
});

test("a PDF on a direct GPT chat turn rides Responses as an input_file carrying its bytes", async () => {
  expect(userParts("responses", await pdfTurn("responses"))).toEqual([
    { type: "input_text", text: ASK },
    { type: "input_file", filename: expect.any(String), ["file_data"]: `data:application/pdf;base64,${PDF_BASE64}` },
  ]);
});
