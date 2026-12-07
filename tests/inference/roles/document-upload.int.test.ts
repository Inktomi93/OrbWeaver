// @subject packages/inference/src/roles/document-upload.ts
// @subject packages/server/src/domain/connection/persistence/document-uploads.ts
// A PDF on a DeepSeek turn reaches the model as the id of a parsed upload, never as its bytes. The upload runs once per
// key and document: the next turn and a restarted root on the same database reuse the stored id, and the parse's
// per-page charge lands on the owner's spend once. Each route spells the id its own way. Only the vendor's HTTP edge is
// scripted; the root, its database and the stats read are production.
import { PDF_MIME } from "@orb/contracts/assets";
import type { ChatApi } from "@orb/contracts/inference";
import { VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatEvent, ChatHistoryMessage, Resolved } from "@orb/inference";
import { mediaPart } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { freshHeldDb } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, openAiResponsesServer, openAiServer, recordRequest } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, wireConnection } from "./runtime.fixtures.ts";

const MODEL = "deepseek-flash";
// The three protocols DeepSeek serves a document on.
type UploadApi = Extract<ChatApi, "chat-completions" | "responses" | "anthropic-messages">;
const ASK = "What does the attached report say?";
const FILE_ID = "file-api-0a1b2c3d4e5f60718293a4b5c6d7e8f9";
const UPLOAD_PATH = "/files";
const UPLOAD_URL = `https://api.deepseek.com${UPLOAD_PATH}`;
// Three page objects beside the page tree's own `/Pages` node, which is not a page.
const PDF_TEXT =
  "%PDF-1.4\n1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R 4 0 R] /Count 3 >> endobj\n" +
  "2 0 obj << /Type /Page >> endobj\n3 0 obj << /Type /Page >> endobj\n4 0 obj << /Type /Page >> endobj\n%%EOF";
const PDF_BASE64 = Buffer.from(PDF_TEXT).toString("base64");
// Three pages at DeepSeek's $0.225 per 1,000 parsed pages.
const PARSE_USD = 0.000_675;
const HISTORY: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: ASK }, mediaPart({ kind: "file", url: `data:${PDF_MIME};base64,${PDF_BASE64}`, mediaType: PDF_MIME })] },
];

interface Upload {
  readonly url: string;
  /** The form's field names in the order the body sends them. */
  readonly fields: readonly string[];
  readonly purpose: string | undefined;
  readonly file: string | undefined;
}

const FIELD_NAME_RE = /; name="([^"]+)"/g;
const PURPOSE_VALUE_RE = /name="purpose"\r\n\r\n([^\r]*)\r\n/;
const FILE_VALUE_RE = /name="file"[^\r]*\r\n[^\r]*\r\n\r\n([\s\S]*?)\r\n--/;

/** The vendor's upload endpoint, answering the plan's file ids in order and recording what each upload's multipart
 *  bytes held. The document is ASCII, so the body reads as text. */
function uploadEndpoint(uploads: Upload[], nextId: () => string): (request: Request) => Promise<Response> {
  return async (request) => {
    const body = await request.text();
    const purpose = PURPOSE_VALUE_RE.exec(body)?.[1];
    uploads.push({
      url: request.url,
      fields: [...body.matchAll(FIELD_NAME_RE)].map((match) => match[1] ?? ""),
      purpose,
      file: FILE_VALUE_RE.exec(body)?.[1],
    });
    return Response.json({ id: nextId(), object: "file", bytes: 1, ["created_at"]: 1, filename: "document.pdf", purpose });
  };
}

/** One edge for the root: the upload endpoint, else the route's own chat server. */
function deepseekEdge(upload: (request: Request) => Promise<Response>, chat: typeof fetch): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    return new URL(request.url).pathname === UPLOAD_PATH ? await upload(request) : await chat(request);
  };
}

function turn(
  root: ServerTestHarness,
  api: UploadApi,
  connection: Resolved<"chat">,
): ReturnType<ServerTestHarness["app"]["runtime"]["executor"]["runChatTurn"]> {
  return root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    api,
    connection,
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: HISTORY,
  });
}

/** The user row's content parts on the route's own body. */
function userParts(api: ChatApi, body: RecordedRequest["body"]): unknown {
  const rows = body[api === "responses" ? "input" : "messages"];
  const row = Array.isArray(rows) ? rows.find((candidate) => isPlainObject(candidate) && candidate["role"] === "user") : undefined;
  return isPlainObject(row) ? row["content"] : undefined;
}

test("a DeepSeek PDF uploads once, is reused on the next turn and after a restart, and its parse is on the owner's spend", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID]);
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({ content: "A report." }), 3);
  const providerFetch = deepseekEdge(uploadEndpoint(uploads, fileIds.take), chat.execute);
  using held = await freshHeldDb();

  const first = await (async (): Promise<Pick<ServerTestHarness, "ownerId" | "ids" | "clock"> & { readonly connectionId: Resolved["connectionId"] }> => {
    await using root = await createRuntimeRoot({ db: held.db, providerFetch });
    const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions" });
    await turn(root, "chat-completions", connection);
    await turn(root, "chat-completions", connection);
    return { ownerId: root.ownerId, ids: root.ids, clock: root.clock, connectionId: connection.connectionId };
  })();

  await using restarted = await createRuntimeRoot({ db: held.db, providerFetch, ownerId: first.ownerId, ids: first.ids, clock: first.clock });
  const principal = await restarted.principalFor(restarted.ownerId);
  const { resolved } = await restarted.app.runtime.resolve({
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: first.connectionId,
    reach: "held",
  });
  await turn(restarted, "chat-completions", { ...resolved, task: "chat" });

  expect(uploads).toEqual([{ url: UPLOAD_URL, fields: ["purpose", "file"], purpose: "text_recognition", file: PDF_TEXT }]);
  expect(recorded.map((request) => userParts("chat-completions", request.body))).toEqual(
    Array.from({ length: 3 }, () => [
      { type: "text", text: ASK },
      { type: "file", ["file_id"]: FILE_ID },
    ]),
  );
  const overview = await restarted.services.stats.overview(restarted.ownerId);
  expect(overview?.costUsd).toBeCloseTo(PARSE_USD, 12);
  // No reply reported a cost, and the parse's charge is counted from the bytes, so all of it is an estimate.
  expect(overview?.estimatedCostUsd).toBe(overview?.costUsd);
});

test("a server that parses documents by upload, on a row with no key, has the PDF withheld and named rather than uploaded", async () => {
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({ content: "No report." }));
  const neverUploaded = (): Promise<Response> => Promise.reject(new Error("a keyless row uploaded a document"));
  await using root = await createRuntimeRoot({ providerFetch: deepseekEdge(neverUploaded, chat.execute) });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: VLLM_PROVIDER_ID,
    model: "served-model",
    api: "chat-completions",
    capability: generationCapability({ input: ["text", "file"] }),
    declaredFeatures: { documentUpload: { path: UPLOAD_PATH, purpose: "text_recognition", usdPerPage: 0 } },
  });
  const events: ChatEvent[] = [];
  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    api: "chat-completions",
    connection,
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: HISTORY,
    onEvent: (event) => events.push(event),
  });

  // The row keeps its text, which the converter sends as a plain string once no part beside it remains.
  expect(recorded.map((request) => userParts("chat-completions", request.body))).toEqual([ASK]);
  expect(events.flatMap((event) => (event.kind === "warning" ? [event.code] : []))).toContain(WARNING_CODE.fileWithheld);
});

test("a DeepSeek PDF rides Responses as an input_file naming the uploaded id", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID]);
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  using server = openAiResponsesServer(recorded, () => ({ kind: "text", text: "A report." }));
  await using root = await createRuntimeRoot({ providerFetch: deepseekEdge(uploadEndpoint(uploads, fileIds.take), server.execute) });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "responses" });
  await turn(root, "responses", connection);

  expect(uploads).toHaveLength(1);
  expect(recorded.map((request) => userParts("responses", request.body))).toEqual([
    [
      { type: "input_text", text: ASK },
      { type: "input_file", ["file_id"]: FILE_ID },
    ],
  ]);
});

test("a DeepSeek PDF rides Messages as a document with a file source, under the files beta", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID]);
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  const messages: typeof fetch = async (input, init) => {
    recorded.push(await recordRequest(input, init));
    return anthropicSse(anthropicTextReply(MODEL, "A report."));
  };
  await using root = await createRuntimeRoot({ providerFetch: deepseekEdge(uploadEndpoint(uploads, fileIds.take), messages) });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "anthropic-messages" });
  await turn(root, "anthropic-messages", connection);

  expect(uploads).toHaveLength(1);
  const [sent] = recorded;
  expect(sent?.headers["anthropic-beta"]).toContain("files-api-2025-04-14");
  expect(userParts("anthropic-messages", sent?.body ?? {})).toEqual([
    expect.objectContaining({ type: "text", text: ASK }),
    expect.objectContaining({ type: "document", source: { type: "file", ["file_id"]: FILE_ID } }),
  ]);
});
