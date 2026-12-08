// @subject packages/server/src/domain/chat/substrate/wire-history.ts
// @subject packages/server/src/domain/chat/verbs/resolve-media-ref.ts
// @subject packages/inference/src/backends/wire/chat-request-witness.ts
// A recording and a PDF attached to a sent message ride to the provider as their own typed parts where the route's
// capability states `audio` and `file`, and are withheld with one warning per kind where it does not. A kind the
// capability states but the route's wire cannot carry is withheld the same way. An attachment costs the history fit
// what the provider bills for it, and one no fit could keep is withheld by name rather than sent.
import { MP3_MIME, PDF_MIME, PLAIN_TEXT_MIME, WAV_MIME } from "@orb/contracts/assets";
import type { ChatBusEvent, PlainChatWarningCode } from "@orb/contracts/chat";
import { ATTACHMENT_FALLBACK_ALT } from "@orb/contracts/chat";
import type { DeclaredCapability } from "@orb/contracts/inference";
import { builtinProvider, CUSTOM_OPENAI_PROVIDER_ID, declaredCapabilitySchema, WARNING_CODE } from "@orb/contracts/inference";
import type { AssetId } from "@orb/kit/ids";
import { estimateTokens } from "@orb/kit/tokens";
import { finiteReplies, nonEmpty, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { anthropicSse, anthropicTextReply, magicBytes } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { MESSAGES_PATH } from "../scenario-physical.ts";
import { coreHttpRoom, coreProse } from "./core-physical.ts";

const WINDOW = 32_000;
const PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n%a one-page brief\n");
type DeclaredInput = NonNullable<NonNullable<DeclaredCapability["generation"]>["input"]>[number];

const ROUTES = [
  { name: "a route whose capability states audio and file carries both as typed parts", input: ["text", "audio", "file"], carried: true },
  { name: "a route whose capability states neither withholds both and warns once per kind", input: ["text", "image"], carried: false },
] as const satisfies readonly { readonly name: string; readonly input: readonly DeclaredInput[]; readonly carried: boolean }[];

/** The slice of a chat-completions body the cases read: each message's role and content. */
const SENT_BODY = z.object({ messages: z.array(z.object({ role: z.string(), content: z.unknown() })) });
// biome-ignore lint/style/useNamingConvention: the provider's own wire field.
const FILE_PART = z.object({ file_data: z.string() });

const DROP_CODES = ["audio_dropped", "file_dropped"] as const satisfies readonly PlainChatWarningCode[];

async function bind(h: ChatRoot, input: readonly DeclaredInput[]): Promise<void> {
  const declared: DeclaredCapability = { kind: "generation", generation: { context: { window: WINDOW }, input: [...input] }, server: { detectServer: false } };
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
}

/** The user message's content parts in the one chat-completions body the turn sent. */
async function sentUserParts(h: ChatRoot): Promise<readonly Readonly<Record<string, unknown>>[]> {
  const requests = h.requests.filter((request) => request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions"));
  expect(requests).toHaveLength(1);
  const body = SENT_BODY.parse(JSON.parse((await requests[0]?.clone().text()) ?? "{}"));
  const user = body.messages.findLast((message) => message.role === "user");
  const parts = z.array(z.record(z.string(), z.unknown())).safeParse(user?.content);
  return parts.success ? parts.data : [];
}

for (const route of ROUTES) {
  test(`a sent recording and PDF: ${route.name}`, async () => {
    await using h = await coreHttpRoom([(): Response => coreProse("heard and read")]);
    await bind(h, route.input);
    const store = async (mime: string, bytes: Uint8Array): Promise<AssetId> =>
      (await h.root.app.assets.store({ automationDepth: 0, principal: h.owner, kind: "attachment", mime, bytes, enforceMagic: true })).assetId;
    const recording = await store(WAV_MIME, magicBytes("wav"));
    const brief = await store(PDF_MIME, PDF_BYTES);
    const events: ChatBusEvent[] = [];
    using subscription = new DisposableStack();
    subscription.defer(
      h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
        if (event.chatId === h.chatId) {
          events.push(event);
        }
      }),
    );

    const outcome = await h.root.services.chat.send({
      principal: h.owner,
      chatId: h.chatId,
      content: "Listen, then read.",
      attachmentAssetIds: [recording, brief],
    });
    expect(outcome.aborted).toBe(false);

    const parts = await sentUserParts(h);
    const audio = parts.find((part) => part["type"] === "input_audio");
    const file = parts.find((part) => part["type"] === "file");
    const drops = DROP_CODES.map((code) => events.filter((event) => event.type === "warning" && event.code === code).length);
    // Each side asserts its presence and its absence, so a carried part and a fired warning are never both the answer.
    expect({
      audio: audio === undefined ? null : audio["input_audio"],
      file: FILE_PART.safeParse(file?.["file"]).data?.file_data ?? null,
      drops,
    }).toEqual(
      route.carried
        ? {
            audio: { format: "wav", data: Buffer.from(magicBytes("wav")).toString("base64") },
            file: `data:${PDF_MIME};base64,${Buffer.from(PDF_BYTES).toString("base64")}`,
            drops: [0, 0],
          }
        : { audio: null, file: null, drops: [1, 1] },
    );
  });
}

test("a recording stored as MP3 rides as an MP3 input", async () => {
  await using h = await coreHttpRoom([(): Response => coreProse("heard")]);
  await bind(h, ["text", "audio"]);
  const { assetId } = await h.root.app.assets.store({
    automationDepth: 0,
    principal: h.owner,
    kind: "attachment",
    mime: MP3_MIME,
    bytes: magicBytes("mp3"),
    enforceMagic: true,
  });

  await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Listen.", attachmentAssetIds: [assetId] });

  expect((await sentUserParts(h)).find((part) => part["type"] === "input_audio")?.["input_audio"]).toEqual({
    format: "mp3",
    data: Buffer.from(magicBytes("mp3")).toString("base64"),
  });
});

const CLAUDE_MODEL = "claude-opus-5-5";
const NOTES = "# Field notes\nThe lantern burns blue.";
/** An Anthropic document block's source, as the Messages body carries it. */
// biome-ignore lint/style/useNamingConvention: the provider's own wire field.
const DOCUMENT_SOURCE = z.object({ type: z.literal("document"), source: z.object({ media_type: z.string(), data: z.string() }) });

test("on a route whose wire takes no recording, a stated audio input is withheld by name, and a text file rides as plain text", async () => {
  const hostname = new URL(builtinProvider("anthropic")?.baseUrl ?? "").hostname;
  const sent: Request[] = [];
  using plan = finiteReplies("anthropic attachments", [anthropicSse(anthropicTextReply(CLAUDE_MODEL, "read"))]);
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused corpus reply",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using h = await createChatRoot({
    memoryEnabled: false,
    server: {
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: {
        resolver: (host): Promise<readonly string[]> =>
          host === hostname ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted provider address: ${host}`)),
      },
    },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname.endsWith(MESSAGES_PATH)) {
        sent.push(request.clone());
        return plan.take();
      }
      return await corpus.execute(request);
    },
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: "anthropic", key: "attachment-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model: CLAUDE_MODEL,
    declared: { kind: "generation", generation: { context: { window: WINDOW }, input: ["text", "audio", "file"] }, server: { detectServer: false } },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const store = async (mime: string, bytes: Uint8Array): Promise<AssetId> =>
    (await h.root.app.assets.store({ automationDepth: 0, principal: h.owner, kind: "attachment", mime, bytes, enforceMagic: true })).assetId;
  const recording = await store(WAV_MIME, magicBytes("wav"));
  const notes = await store("text/markdown", new TextEncoder().encode(NOTES));
  const codes: string[] = [];
  using subscription = new DisposableStack();
  subscription.defer(
    h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.type === "warning" && event.chatId === h.chatId) {
        codes.push(event.code);
      }
    }),
  );

  await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Read these.", attachmentAssetIds: [recording, notes] });

  expect(sent).toHaveLength(1);
  const body = SENT_BODY.parse(JSON.parse((await sent[0]?.text()) ?? "{}"));
  const blocks = z.array(z.unknown()).safeParse(body.messages.findLast((message) => message.role === "user")?.content).data ?? [];
  const documents = blocks.flatMap((block) => {
    const parsed = DOCUMENT_SOURCE.safeParse(block);
    return parsed.success ? [parsed.data.source] : [];
  });
  expect({
    documents,
    recordingSent: JSON.stringify(blocks).includes(Buffer.from(magicBytes("wav")).toString("base64")),
    audioDropped: codes.filter((code) => code === "audio_dropped").length,
  }).toEqual({ documents: [{ ["media_type"]: "text/plain", data: NOTES }], recordingSent: false, audioDropped: 1 });
});

// A text file's tokens are what the fit prices it at; a line of this costs a few tokens however it is counted.
const FILE_LINE = "The lantern burns blue over the harbour wall.\n";
const OLDEST_MARK = "oldest-line-mark";
const TOO_LARGE_CODE = "attachment_too_large" satisfies PlainChatWarningCode;
const FILE_DROPPED_CODE = "file_dropped" satisfies PlainChatWarningCode;
const DOCUMENT_NEEDS_KEY_CODE = WARNING_CODE.documentNeedsKey satisfies PlainChatWarningCode;
// A picked name with a bracket pair and a macro brace: each would end the ref or open a macro in the stored body.
const PICKED_NAME = "field [v2] {{user}}.txt";
const SAFE_PICKED_NAME = "field v2 user .txt";

function textOfTokens(tokens: number): string {
  return FILE_LINE.repeat(Math.ceil(tokens / estimateTokens(FILE_LINE)));
}

async function storeText(h: ChatRoot, text: string): Promise<AssetId> {
  const { assetId } = await h.root.app.assets.store({
    automationDepth: 0,
    principal: h.owner,
    kind: "attachment",
    mime: PLAIN_TEXT_MIME,
    bytes: new TextEncoder().encode(text),
    enforceMagic: true,
  });
  return assetId;
}

async function sentBodies(h: ChatRoot): Promise<readonly string[]> {
  const requests = h.requests.filter((request) => request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions"));
  return await Promise.all(requests.map(async (request) => await request.clone().text()));
}

test("a text file larger than the window is withheld by name, and the turn still runs", async () => {
  await using h = await coreHttpRoom([(): Response => coreProse("noted")]);
  await bind(h, ["text", "file"]);
  const codes: string[] = [];
  using subscription = new DisposableStack();
  subscription.defer(
    h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.type === "warning" && event.chatId === h.chatId) {
        codes.push(event.code);
      }
    }),
  );
  const huge = await storeText(h, `${OLDEST_MARK}\n${textOfTokens(WINDOW * 2)}`);

  const outcome = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Read this.", attachmentAssetIds: [huge] });

  const bodies = await sentBodies(h);
  expect({
    aborted: outcome.aborted,
    sent: bodies.length,
    fileSent: bodies.some((body) => body.includes(OLDEST_MARK)),
    // The notice names the size, not the model: the model reads files, the file is too long.
    dropped: [TOO_LARGE_CODE, FILE_DROPPED_CODE].map((code) => codes.filter((raised) => raised === code).length),
  }).toEqual({ aborted: false, sent: 1, fileSent: false, dropped: [1, 0] });
});

test("a text file rides as text on a model that states no file input, and a named attachment keeps its name", async () => {
  await using h = await coreHttpRoom([(): Response => coreProse("read")]);
  await bind(h, ["text"]);
  const codes: string[] = [];
  using subscription = new DisposableStack();
  subscription.defer(
    h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.type === "warning" && event.chatId === h.chatId) {
        codes.push(event.code);
      }
    }),
  );
  const notes = await storeText(h, NOTES);

  await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Read this.", attachmentAssetIds: [notes], attachmentNames: [PICKED_NAME] });

  const stored = (await h.root.services.chat.listMessages({ principal: h.owner, chatId: h.chatId })).messages.find((row) => row.role === "user");
  expect({
    textSent: (await sentBodies(h)).some((body) => body.includes(JSON.stringify(NOTES).slice(1, -1))),
    fileDropped: codes.filter((code) => code === FILE_DROPPED_CODE).length,
    // The picked name rides as the attachment's alt, with the characters that would end or escape the ref taken out.
    named: stored?.content.includes(`![${SAFE_PICKED_NAME}](asset:${notes})`),
  }).toEqual({ textSent: true, fileDropped: 0, named: true });
});

test("a PDF on a keyless row of a server that reads documents only by upload is withheld with the notice that says a saved key is needed", async () => {
  await using h = await coreHttpRoom([(): Response => coreProse("read nothing")]);
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: declaredCapabilitySchema.parse({
      kind: "generation",
      generation: { context: { window: WINDOW }, input: ["text", "file"] },
      server: { detectServer: false, documentUpload: { path: "/files", purpose: "text_recognition", usdPerPage: 0 } },
    }),
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const brief = (
    await h.root.app.assets.store({ automationDepth: 0, principal: h.owner, kind: "attachment", mime: PDF_MIME, bytes: PDF_BYTES, enforceMagic: true })
  ).assetId;
  const codes: string[] = [];
  using subscription = new DisposableStack();
  subscription.defer(
    h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.type === "warning" && event.chatId === h.chatId) {
        codes.push(event.code);
      }
    }),
  );

  const outcome = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Read this.", attachmentAssetIds: [brief] });

  expect(outcome.aborted).toBe(false);
  // The notice names the key, not the model: the model reads files, the row has nothing to keep an upload under.
  expect(codes.filter((code) => code === DOCUMENT_NEEDS_KEY_CODE)).toHaveLength(1);
  expect(codes).not.toContain(FILE_DROPPED_CODE);
  // The chat request went out (the control for the empty list), and nothing was uploaded.
  expect(nonEmpty(h.requests).some((request) => new URL(request.url).pathname.endsWith("/files"))).toBe(false);
});

test("an attachment sent without a name is named by the fallback", async () => {
  await using h = await coreHttpRoom([]);
  await bind(h, ["text"]);
  const notes = await storeText(h, NOTES);

  await h.root.services.chat.commitMessage({ principal: h.owner, chatId: h.chatId, content: "Here.", attachmentAssetIds: [notes] });

  const stored = (await h.root.services.chat.listMessages({ principal: h.owner, chatId: h.chatId })).messages.find((row) => row.role === "user");
  expect(stored?.content.includes(`![${ATTACHMENT_FALLBACK_ALT}](asset:${notes})`)).toBe(true);
});

test("a text file costs the fit its text, so an older line the window can no longer hold beside it is trimmed", async () => {
  await using h = await coreHttpRoom([(): Response => coreProse("first"), (): Response => coreProse("second"), (): Response => coreProse("third")]);
  await bind(h, ["text", "file"]);
  await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: `${OLDEST_MARK}\n${textOfTokens(WINDOW * 0.4)}` });
  // Positive control: the older line rides beside a small file.
  const small = await storeText(h, "A short note.");
  await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Read this.", attachmentAssetIds: [small] });
  const large = await storeText(h, textOfTokens(WINDOW * 0.5));
  await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Now this.", attachmentAssetIds: [large] });

  const bodies = await sentBodies(h);
  expect(bodies.map((body) => body.includes(OLDEST_MARK))).toEqual([true, true, false]);
});
