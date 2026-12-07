// @subject packages/inference/src/roles/document-upload.ts
// @subject packages/server/src/domain/credentials/persistence/document-uploads.ts
// A PDF on a DeepSeek turn reaches the model as the id of a parsed upload, never as its bytes. The upload runs once per
// key and document: the next turn and a restarted root on the same database reuse the stored id, and the parse's
// per-page charge lands on the owner's spend once. A stopped turn still keeps the upload the vendor bills, a replaced key
// and a file the vendor no longer holds upload again, and each route spells the id its own way. Only the vendor's HTTP
// edge is scripted; the root, its database and the stats read are production.

import { PDF_MIME } from "@orb/contracts/assets";
import type { ChatApi } from "@orb/contracts/inference";
import { builtinProvider, VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatEvent, ChatHistoryMessage, Resolved } from "@orb/inference";
import { mediaPart } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { freshHeldDb } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, openAiResponsesServer, openAiServer, recordRequest } from "@orb/testkit/node/helpers";
import { UPLOAD_DEADLINE_MS } from "#inference/roles/document-upload.ts";
import { createRuntimeRoot, generationCapability, observeRuntimeTimers, wireConnection } from "./runtime.fixtures.ts";

const MODEL = "deepseek-flash";
// The three protocols DeepSeek serves a document on.
type UploadApi = Extract<ChatApi, "chat-completions" | "responses" | "anthropic-messages">;
const ASK = "What does the attached report say?";
const FILE_ID = "file-api-0a1b2c3d4e5f60718293a4b5c6d7e8f9";
const FRESH_FILE_ID = "file-api-ffeeddccbbaa99887766554433221100";
const THIRD_FILE_ID = "file-api-00112233445566778899aabbccddeeff";
// A server's own spelling of an id, which no path segment holds as it is.
const ODD_FILE_ID = "file.odd/id 1";
// A URL parser reads these as steps in the directory, so they name no file the vendor can be asked about.
const DOT_FILE_ID = "..";
const DEEPSEEK = present(builtinProvider("deepseek"));
const UPLOAD = present(DEEPSEEK.features?.documentUpload);
const UPLOAD_PATH = UPLOAD.path;
const UPLOAD_URL = `${present(DEEPSEEK.baseUrl)}${UPLOAD_PATH}`;
// Three page objects beside the page tree's own `/Pages` node, which is not a page.
const PDF_TEXT =
  "%PDF-1.4\n1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R 4 0 R] /Count 3 >> endobj\n" +
  "2 0 obj << /Type /Page >> endobj\n3 0 obj << /Type /Page >> endobj\n4 0 obj << /Type /Page >> endobj\n%%EOF";
const PDF_BASE64 = Buffer.from(PDF_TEXT).toString("base64");
const PDF_PAGES = 3;
const PARSE_USD = PDF_PAGES * UPLOAD.usdPerPage;
const HISTORY: readonly ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: ASK }, mediaPart({ kind: "file", url: `data:${PDF_MIME};base64,${PDF_BASE64}`, mediaType: PDF_MIME })] },
];
// The same three pages in other bytes: a second document.
const OTHER_PDF_BASE64 = Buffer.from(`${PDF_TEXT}\n% another document`).toString("base64");
const OTHER_HISTORY: readonly ChatHistoryMessage[] = [
  {
    role: "user",
    content: [{ type: "text", text: ASK }, mediaPart({ kind: "file", url: `data:${PDF_MIME};base64,${OTHER_PDF_BASE64}`, mediaType: PDF_MIME })],
  },
];
// A vendor's own words for a prompt past the model's window, which blame no file.
const OVERFLOW_MESSAGE = "This model's maximum context length is 1000 tokens";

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

const noLookup = (): Promise<Response> => Promise.reject(new Error("the turn asked the vendor about a stored file"));

/** One edge for the root: the upload endpoint, the file lookup under it, else the route's own chat server. */
function deepseekEdge(
  upload: (request: Request) => Promise<Response>,
  chat: typeof fetch,
  lookup: (request: Request) => Promise<Response> = noLookup,
): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    if (pathname === UPLOAD_PATH) {
      return await upload(request);
    }
    return pathname.startsWith(`${UPLOAD_PATH}/`) ? await lookup(request) : await chat(request);
  };
}

/** A chat server that refuses any request naming one of `refusing`, recording the id it refused. The refusal is a 400
 *  that blames the file unless `message` says otherwise. */
function refusingFiles(refusing: ReadonlySet<string>, chat: typeof fetch, refused: string[], message?: string): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const body = await request.clone().text();
    const named = [...refusing].find((id) => body.includes(id));
    if (named !== undefined) {
      refused.push(named);
      return Response.json({ error: { message: message ?? `file ${named} not found`, type: "invalid_request_error" } }, { status: 400 });
    }
    return await chat(request);
  };
}

/** The vendor's file lookup: the file's object while it holds it, a 404 once it is in `deleted`. Its route takes exactly
 *  one path segment, so an id whose slash went up unencoded reaches no route and is refused as a malformed request. */
function fileLookup(deleted: ReadonlySet<string>, looked: string[]): (request: Request) => Promise<Response> {
  return (request) => {
    const segment = new URL(request.url).pathname.slice(UPLOAD_PATH.length + 1);
    if (segment.includes("/")) {
      return Promise.resolve(Response.json({ error: { message: "no route takes this path" } }, { status: HTTP_STATUS.badRequest }));
    }
    const id = decodeURIComponent(segment);
    looked.push(`${request.method} ${id}`);
    return Promise.resolve(deleted.has(id) ? Response.json({ error: { message: "file not found" } }, { status: 404 }) : Response.json({ id, object: "file" }));
  };
}

interface TurnOptions {
  readonly signal?: AbortSignal;
  readonly history?: readonly ChatHistoryMessage[];
  readonly onEvent?: (event: ChatEvent) => void;
}

function turn(
  root: ServerTestHarness,
  api: UploadApi,
  connection: Resolved<"chat">,
  options: TurnOptions = {},
): ReturnType<ServerTestHarness["app"]["runtime"]["executor"]["runChatTurn"]> {
  return root.app.runtime.executor.runChatTurn({
    signal: options.signal ?? new AbortController().signal,
    api,
    connection,
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: options.history ?? HISTORY,
    ...(options.onEvent === undefined ? {} : { onEvent: options.onEvent }),
  });
}

async function reresolve(root: ServerTestHarness, connectionId: Resolved["connectionId"]): Promise<Resolved<"chat">> {
  const principal = await root.principalFor(root.ownerId);
  const { resolved } = await root.app.runtime.resolve({ signal: new AbortController().signal, principal, task: "chat", connectionId, reach: "held" });
  return { ...resolved, task: "chat" };
}

function warningCodes(events: readonly ChatEvent[]): string[] {
  return events.flatMap((event) => (event.kind === "warning" ? [event.code] : []));
}

/** The file ids each recorded chat completion's user rows named, in order. */
function sentFileIds(recorded: readonly RecordedRequest[]): unknown[][] {
  return recorded.map((request) => {
    const rows = request.body["messages"];
    return (Array.isArray(rows) ? rows : []).flatMap((row: unknown) =>
      isPlainObject(row) && row["role"] === "user" && Array.isArray(row["content"])
        ? row["content"].flatMap((part: unknown) => (isPlainObject(part) && part["type"] === "file" ? [part["file_id"]] : []))
        : [],
    );
  });
}

const compareIds = (left: unknown, right: unknown): number => String(left).localeCompare(String(right));

/** How a turn ended: `answered`, or the kind of the failure it ended with. */
async function outcomeOf(pending: Promise<unknown>): Promise<string> {
  return await pending.then(
    () => "answered",
    (err: unknown) => (err instanceof Error ? String(Reflect.get(err, "kind")) : String(err)),
  );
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

  const events: ChatEvent[] = [];
  const first = await (async (): Promise<Pick<ServerTestHarness, "ownerId" | "ids" | "clock"> & { readonly connectionId: Resolved["connectionId"] }> => {
    await using root = await createRuntimeRoot({ db: held.db, providerFetch });
    const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions" });
    await turn(root, "chat-completions", connection, { onEvent: (event) => events.push(event) });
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
  // The keyed row withheld nothing.
  expect(warningCodes(events)).not.toContain(WARNING_CODE.documentNeedsKey);
  expect(warningCodes(events)).not.toContain(WARNING_CODE.fileWithheld);
});

test("a server that parses documents by upload, on a row with no key, has the PDF withheld and named as needing a saved key rather than uploaded", async () => {
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({ content: "No report." }), 2);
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
  // The warning names the cause, not the generic left-out attachment: the row has no saved key to upload under.
  expect(warningCodes(events)).toContain(WARNING_CODE.documentNeedsKey);
  expect(warningCodes(events)).not.toContain(WARNING_CODE.fileWithheld);

  // A turn that carries no PDF on the same row has nothing withheld.
  const plain: ChatEvent[] = [];
  await turn(root, "chat-completions", connection, {
    history: [{ role: "user", content: [{ type: "text", text: ASK }] }],
    onEvent: (event) => plain.push(event),
  });
  expect(warningCodes(plain)).not.toContain(WARNING_CODE.documentNeedsKey);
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

test("one PDF on two rows of a turn uploads once, is charged once, and both rows name its id", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID]);
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({ content: "Both the same." }));
  await using root = await createRuntimeRoot({ providerFetch: deepseekEdge(uploadEndpoint(uploads, fileIds.take), chat.execute) });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions" });
  const [row] = HISTORY;
  if (row === undefined) {
    throw new Error("the fixture history is empty");
  }
  await turn(root, "chat-completions", connection, { history: [row, { role: "assistant", content: [{ type: "text", text: "Read it." }] }, row] });

  expect(uploads).toHaveLength(1);
  expect(sentFileIds(recorded)).toEqual([[FILE_ID, FILE_ID]]);
  expect((await root.services.stats.overview(root.ownerId))?.costUsd).toBeCloseTo(PARSE_USD, 12);
});

test("the same PDF on a second key uploads again under that key", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID, FRESH_FILE_ID]);
  const bearers: string[] = [];
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({ content: "A report." }), 2);
  const upload = uploadEndpoint(uploads, fileIds.take);
  const providerFetch = deepseekEdge(async (request) => {
    bearers.push(request.headers.get("authorization") ?? "");
    return await upload(request);
  }, chat.execute);
  await using root = await createRuntimeRoot({ providerFetch });
  const first = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions", key: "sk-first-account" });
  const second = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions", key: "sk-second-account" });
  await turn(root, "chat-completions", first);
  await turn(root, "chat-completions", second);

  expect(bearers).toEqual(["Bearer sk-first-account", "Bearer sk-second-account"]);
  expect(sentFileIds(recorded)).toEqual([[FILE_ID], [FRESH_FILE_ID]]);
});

test("a replaced key uploads the PDF again, because the new key may sign in to another account", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID, FRESH_FILE_ID]);
  const bearers: string[] = [];
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({ content: "A report." }), 2);
  const upload = uploadEndpoint(uploads, fileIds.take);
  const providerFetch = deepseekEdge(async (request) => {
    bearers.push(request.headers.get("authorization") ?? "");
    return await upload(request);
  }, chat.execute);
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions", key: "sk-first-account" });
  await turn(root, "chat-completions", connection);
  const { credentialId } = connection.credential;
  if (credentialId === null) {
    throw new Error("the DeepSeek row carries no key");
  }
  await root.services.credentials.replace({ principal: await root.principalFor(root.ownerId), credentialId, key: "sk-second-account" });
  await turn(root, "chat-completions", await reresolve(root, connection.connectionId));

  expect(bearers).toEqual(["Bearer sk-first-account", "Bearer sk-second-account"]);
  expect(sentFileIds(recorded)).toEqual([[FILE_ID], [FRESH_FILE_ID]]);
});

test("a stored file the vendor no longer holds is forgotten and uploaded again within the same turn, once", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID, FRESH_FILE_ID, THIRD_FILE_ID]);
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  const refused: string[] = [];
  const looked: string[] = [];
  const deleted = new Set<string>();
  using chat = openAiServer(recorded, () => ({ content: "A report." }), 2);
  await using root = await createRuntimeRoot({
    providerFetch: deepseekEdge(uploadEndpoint(uploads, fileIds.take), refusingFiles(deleted, chat.execute, refused), fileLookup(deleted, looked)),
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions" });
  await turn(root, "chat-completions", connection);
  // The user deletes the file at the vendor.
  deleted.add(FILE_ID);
  await turn(root, "chat-completions", connection);

  expect(uploads).toHaveLength(2);
  expect(refused).toEqual([FILE_ID]);
  expect(looked).toEqual([`GET ${FILE_ID}`]);
  expect(sentFileIds(recorded)).toEqual([[FILE_ID], [FRESH_FILE_ID]]);
  // The vendor parsed the document twice and billed both.
  expect((await root.services.stats.overview(root.ownerId))?.costUsd).toBeCloseTo(2 * PARSE_USD, 12);

  // A vendor that refuses the fresh upload too fails the turn after one more upload, never a loop.
  deleted.add(FRESH_FILE_ID);
  deleted.add(THIRD_FILE_ID);
  expect(await outcomeOf(turn(root, "chat-completions", connection))).toBe("invalid");
  expect(refused).toEqual([FILE_ID, FRESH_FILE_ID, THIRD_FILE_ID]);
  expect(uploads).toHaveLength(3);
});

test("a stored file the vendor still holds is not uploaded again when the vendor refuses the request", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID]);
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  const refused: string[] = [];
  const looked: string[] = [];
  const refusing = new Set<string>();
  let lookupBusy = false;
  using chat = openAiServer(recorded, () => ({ content: "A report." }), 1);
  const held = fileLookup(new Set(), looked);
  const lookup = async (request: Request): Promise<Response> =>
    lookupBusy ? Response.json({ error: { message: "busy" } }, { status: 503 }) : await held(request);
  await using root = await createRuntimeRoot({
    providerFetch: deepseekEdge(uploadEndpoint(uploads, fileIds.take), refusingFiles(refusing, chat.execute, refused), lookup),
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions" });
  await turn(root, "chat-completions", connection);
  refusing.add(FILE_ID);

  expect(await outcomeOf(turn(root, "chat-completions", connection))).toBe("invalid");
  expect(looked).toEqual([`GET ${FILE_ID}`]);
  expect(uploads).toHaveLength(1);
  // The vendor still holds the file, so the request is sent once and the refusal is the turn's own.
  expect(refused).toEqual([FILE_ID]);

  // A lookup that fails says nothing about the file, so the stored id is kept and the turn fails on the lookup.
  lookupBusy = true;
  expect(await outcomeOf(turn(root, "chat-completions", connection))).toBe("server");
  expect(uploads).toHaveLength(1);
});

test("a turn stopped during the parse stops at once, the upload still lands, and the resend reuses it", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID]);
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({ content: "A report." }), 1);
  const received = Promise.withResolvers<void>();
  const parsed = Promise.withResolvers<void>();
  const answer = uploadEndpoint(uploads, fileIds.take);
  let arrived = 0;
  const upload = async (request: Request): Promise<Response> => {
    arrived += 1;
    received.resolve();
    await parsed.promise;
    // A client that left gets no answer, though the vendor stored and billed the parse.
    request.signal.throwIfAborted();
    return await answer(request);
  };
  await using root = await createRuntimeRoot({ providerFetch: deepseekEdge(upload, chat.execute) });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions" });
  const stop = new AbortController();
  const stopped = outcomeOf(turn(root, "chat-completions", connection, { signal: stop.signal }));
  await received.promise;
  stop.abort();
  // The turn ends while the vendor is still parsing.
  expect(await stopped).toBe("aborted");
  parsed.resolve();
  await root.settleBackground();
  // The runtime's supervisor held the upload to its end: its charge is on the spend before any later turn joins it.
  expect((await root.services.stats.overview(root.ownerId))?.costUsd).toBeCloseTo(PARSE_USD, 12);
  await turn(root, "chat-completions", connection);

  // The vendor received, parsed and billed one upload.
  expect(arrived).toBe(1);
  expect(uploads).toHaveLength(1);
  expect(sentFileIds(recorded)).toEqual([[FILE_ID]]);
  expect((await root.services.stats.overview(root.ownerId))?.costUsd).toBeCloseTo(PARSE_USD, 12);
});

test("an upload with no answer fails the turn at its own deadline and charges nothing", async () => {
  const timer = observeRuntimeTimers();
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({ content: "never" }), 0);
  const silent = (request: Request): Promise<Response> =>
    new Promise((_resolve, reject) => {
      request.signal.addEventListener("abort", () => reject(new Error("the client left the upload", { cause: request.signal.reason })), { once: true });
    });
  await using root = await createRuntimeRoot({ providerFetch: deepseekEdge(silent, chat.execute), timers: timer.timers });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions" });
  const pending = outcomeOf(turn(root, "chat-completions", connection));
  const window = await timer.next((candidate) => candidate.ms === UPLOAD_DEADLINE_MS, new AbortController().signal);
  window.fire();

  expect(await pending).toBe("server");
  expect((await root.services.stats.overview(root.ownerId))?.costUsd).toBeUndefined();
});

test("a turn already stopped sends no upload", async () => {
  let arrived = 0;
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({ content: "never" }), 0);
  const neverUploaded = (): Promise<Response> => {
    arrived += 1;
    return Promise.reject(new Error("a stopped turn uploaded a document"));
  };
  await using root = await createRuntimeRoot({ providerFetch: deepseekEdge(neverUploaded, chat.execute) });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions" });
  const stop = new AbortController();
  stop.abort();

  expect(await outcomeOf(turn(root, "chat-completions", connection, { signal: stop.signal }))).toBe("aborted");
  expect(arrived).toBe(0);
  expect(recorded).toEqual([]);
});

test("turns that send the same PDF on two keys, or two PDFs on one key, while uploads run each pay for their own", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID, FRESH_FILE_ID, THIRD_FILE_ID]);
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({ content: "A report." }), 3);
  const answer = uploadEndpoint(uploads, fileIds.take);
  const allArrived = Promise.withResolvers<void>();
  let arrived = 0;
  // No upload is answered until all three are in flight, so a turn that joined another's upload would never see its own.
  const upload = async (request: Request): Promise<Response> => {
    arrived += 1;
    if (arrived === 3) {
      allArrived.resolve();
    }
    const response = answer(request);
    await allArrived.promise;
    return await response;
  };
  await using root = await createRuntimeRoot({ providerFetch: deepseekEdge(upload, chat.execute) });
  const first = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions", key: "sk-first-account" });
  const second = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions", key: "sk-second-account" });
  await Promise.all([
    turn(root, "chat-completions", first),
    turn(root, "chat-completions", second),
    turn(root, "chat-completions", first, { history: OTHER_HISTORY }),
  ]);

  expect(uploads).toHaveLength(3);
  expect(sentFileIds(recorded).flat().toSorted(compareIds)).toEqual([FILE_ID, FRESH_FILE_ID, THIRD_FILE_ID].toSorted(compareIds));
  expect((await root.services.stats.overview(root.ownerId))?.costUsd).toBeCloseTo(3 * PARSE_USD, 12);
});

test("a refusal that blames no file leaves the stored id alone and is sent once", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID]);
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  const refused: string[] = [];
  const looked: string[] = [];
  const refusing = new Set<string>();
  using chat = openAiServer(recorded, () => ({ content: "A report." }), 1);
  await using root = await createRuntimeRoot({
    providerFetch: deepseekEdge(
      uploadEndpoint(uploads, fileIds.take),
      refusingFiles(refusing, chat.execute, refused, OVERFLOW_MESSAGE),
      fileLookup(new Set(), looked),
    ),
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions" });
  await turn(root, "chat-completions", connection);
  refusing.add(FILE_ID);

  expect(await outcomeOf(turn(root, "chat-completions", connection))).toBe("context_overflow");
  // The failure is not one a missing file answers with, so the vendor is not asked about the file.
  expect(looked).toEqual([]);
  expect(refused).toEqual([FILE_ID]);
  expect(uploads).toHaveLength(1);
});

test("a PDF uploaded on this turn, whose request the vendor refuses, is not looked up or uploaded again", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID]);
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  const refused: string[] = [];
  const looked: string[] = [];
  using chat = openAiServer(recorded, () => ({ content: "never" }), 0);
  await using root = await createRuntimeRoot({
    providerFetch: deepseekEdge(uploadEndpoint(uploads, fileIds.take), refusingFiles(new Set([FILE_ID]), chat.execute, refused), fileLookup(new Set(), looked)),
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions" });

  expect(await outcomeOf(turn(root, "chat-completions", connection))).toBe("invalid");
  expect(looked).toEqual([]);
  expect(refused).toEqual([FILE_ID]);
  expect(uploads).toHaveLength(1);
});

test("a stored id in the server's own spelling is asked about as it stands: kept while the vendor holds it, forgotten once it does not", async () => {
  using fileIds = finiteReplies("deepseek file ids", [ODD_FILE_ID, FRESH_FILE_ID]);
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  const refused: string[] = [];
  const looked: string[] = [];
  const deleted = new Set<string>();
  const refusing = new Set<string>();
  using chat = openAiServer(recorded, () => ({ content: "A report." }), 2);
  await using root = await createRuntimeRoot({
    providerFetch: deepseekEdge(uploadEndpoint(uploads, fileIds.take), refusingFiles(refusing, chat.execute, refused), fileLookup(deleted, looked)),
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions" });
  await turn(root, "chat-completions", connection);
  refusing.add(ODD_FILE_ID);

  // The vendor still holds the file and refuses the request for its own reason: the id stays.
  expect(await outcomeOf(turn(root, "chat-completions", connection))).toBe("invalid");
  expect(looked).toEqual([`GET ${ODD_FILE_ID}`]);
  expect(uploads).toHaveLength(1);

  // Once the vendor answers 404 for it, the id goes and the document uploads again.
  deleted.add(ODD_FILE_ID);
  await turn(root, "chat-completions", connection);
  expect(looked).toEqual([`GET ${ODD_FILE_ID}`, `GET ${ODD_FILE_ID}`]);
  expect(uploads).toHaveLength(2);
  expect(sentFileIds(recorded)).toEqual([[ODD_FILE_ID], [FRESH_FILE_ID]]);
});

test("an upload that finishes after its key was replaced charges the parse and keeps no id, so the next turn uploads under the new key", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID, FRESH_FILE_ID]);
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({ content: "A report." }), 1);
  const received = Promise.withResolvers<void>();
  const parsed = Promise.withResolvers<void>();
  const answer = uploadEndpoint(uploads, fileIds.take);
  let arrived = 0;
  const upload = async (request: Request): Promise<Response> => {
    // Only the first upload waits for the parse the test releases.
    arrived += 1;
    if (arrived === 1) {
      received.resolve();
      await parsed.promise;
    }
    return await answer(request);
  };
  await using root = await createRuntimeRoot({ providerFetch: deepseekEdge(upload, chat.execute) });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions", key: "sk-first-account" });
  const stop = new AbortController();
  const stopped = outcomeOf(turn(root, "chat-completions", connection, { signal: stop.signal }));
  await received.promise;
  stop.abort();
  expect(await stopped).toBe("aborted");
  const { credentialId } = connection.credential;
  if (credentialId === null) {
    throw new Error("the DeepSeek row carries no key");
  }
  // The key is replaced while the vendor is still parsing under the old one.
  await root.services.credentials.replace({ principal: await root.principalFor(root.ownerId), credentialId, key: "sk-second-account" });
  parsed.resolve();
  await root.settleBackground();
  // The vendor billed the parse, so its charge stays on the spend.
  expect((await root.services.stats.overview(root.ownerId))?.costUsd).toBeCloseTo(PARSE_USD, 12);

  await turn(root, "chat-completions", await reresolve(root, connection.connectionId));
  expect(uploads).toHaveLength(2);
  expect(sentFileIds(recorded)).toEqual([[FRESH_FILE_ID]]);
  expect((await root.services.stats.overview(root.ownerId))?.costUsd).toBeCloseTo(2 * PARSE_USD, 12);
});

test("a stored id that is a dot segment is never asked about, is forgotten, and the document uploads again", async () => {
  using fileIds = finiteReplies("deepseek file ids", [DOT_FILE_ID, FRESH_FILE_ID]);
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  const refused: string[] = [];
  const looked: string[] = [];
  const refusing = new Set<string>();
  using chat = openAiServer(recorded, () => ({ content: "A report." }), 2);
  await using root = await createRuntimeRoot({
    providerFetch: deepseekEdge(uploadEndpoint(uploads, fileIds.take), refusingFiles(refusing, chat.execute, refused), fileLookup(new Set(), looked)),
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions" });
  await turn(root, "chat-completions", connection);
  refusing.add(DOT_FILE_ID);
  await turn(root, "chat-completions", connection);

  // The vendor refused the stored id, and a lookup of `..` would have read the server's root as a file.
  expect(refused).toEqual([DOT_FILE_ID]);
  expect(looked).toEqual([]);
  expect(uploads).toHaveLength(2);
  expect(sentFileIds(recorded)).toEqual([[DOT_FILE_ID], [FRESH_FILE_ID]]);
});

test("a turn on a replaced key uploads on its own instead of joining the old key's upload still in flight", async () => {
  using fileIds = finiteReplies("deepseek file ids", [FILE_ID, FRESH_FILE_ID]);
  const bearers: string[] = [];
  const uploads: Upload[] = [];
  const recorded: RecordedRequest[] = [];
  using chat = openAiServer(recorded, () => ({ content: "A report." }), 1);
  const received = Promise.withResolvers<void>();
  const parsed = Promise.withResolvers<void>();
  const answer = uploadEndpoint(uploads, fileIds.take);
  const upload = async (request: Request): Promise<Response> => {
    bearers.push(request.headers.get("authorization") ?? "");
    // Each upload takes its id on arrival; only the first then waits for the parse the test releases.
    const response = answer(request);
    if (bearers.length === 1) {
      received.resolve();
      await parsed.promise;
    }
    return await response;
  };
  await using root = await createRuntimeRoot({ providerFetch: deepseekEdge(upload, chat.execute) });
  const connection = await wireConnection(root, { task: "chat", providerId: "deepseek", model: MODEL, api: "chat-completions", key: "sk-first-account" });
  const stop = new AbortController();
  const stopped = outcomeOf(turn(root, "chat-completions", connection, { signal: stop.signal }));
  await received.promise;
  stop.abort();
  expect(await stopped).toBe("aborted");
  const { credentialId } = connection.credential;
  if (credentialId === null) {
    throw new Error("the DeepSeek row carries no key");
  }
  await root.services.credentials.replace({ principal: await root.principalFor(root.ownerId), credentialId, key: "sk-second-account" });
  // The new key's turn starts while the old key's parse is still running.
  const replaced = outcomeOf(turn(root, "chat-completions", await reresolve(root, connection.connectionId)));
  try {
    await expect.poll(() => bearers.length, { timeout: 2000 }).toBe(2);
  } finally {
    parsed.resolve();
  }
  expect(await replaced).toBe("answered");
  await root.settleBackground();

  expect(bearers).toEqual(["Bearer sk-first-account", "Bearer sk-second-account"]);
  expect(sentFileIds(recorded)).toEqual([[FRESH_FILE_ID]]);
  // The vendor billed both parses.
  expect((await root.services.stats.overview(root.ownerId))?.costUsd).toBeCloseTo(2 * PARSE_USD, 12);
});
