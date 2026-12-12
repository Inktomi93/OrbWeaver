// The inference HTTP door's three rules through the repository's resolved config (tooling/src/eslint/inference-http.ts):
// `orb/no-unbounded-reply-read` refuses a whole-body read of a fetch Response, by its type; `orb/no-raw-injected-fetch`
// refuses a backend's direct call of an injected fetch, by its type, outside a fetch decorator; `orb/no-hand-built-scrub`
// refuses the scrub and cause shapes the sanitize helpers replace. The send and scrub rules resolve off in their home.
// The read rule also refuses a raw stream reader in inference, server, kit and client code outside the reader homes the
// config names, and in kit a reader shape declared outside the shared reader's home.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const TSCONFIG = "packages/inference/tsconfig.json";
const SERVER_TSCONFIG = "packages/server/tsconfig.json";
const KIT_TSCONFIG = "packages/kit/tsconfig.json";
const CLIENT_TSCONFIG = "packages/client/tsconfig.json";
const OWNING_TSCONFIGS = [
  ["packages/server/", SERVER_TSCONFIG],
  ["packages/kit/", KIT_TSCONFIG],
  ["packages/client/", CLIENT_TSCONFIG],
] as const;
const BACKEND = "packages/inference/src/backends/openai-compat/inference-http-probe.ts";
const CATALOG = "packages/inference/src/catalog/inference-http-probe.ts";
const HTTP_DOOR = "packages/inference/src/backends/http/inference-http-probe.ts";
const CAPPED_BODY = "packages/inference/src/backends/http/capped-body.ts";
const SANITIZE = "packages/inference/src/backends/http/sanitize.ts";
const STREAM_READ = "packages/kit/src/stream-read/index.ts";
const KIT_FILE = "packages/kit/src/png-card-chunk/inference-http-probe.ts";
const SERVER_FILE = "packages/server/src/infra/storage/inference-http-probe.ts";
const CLIENT_FILE = "packages/client/src/data/bus/inference-http-probe.ts";
const POST_EVENT_SOURCE = "packages/client/src/data/bus/post-event-source.ts";
const EGRESS = "packages/server/src/infra/network/egress.ts";
const RESPONSE_BODY = "packages/server/src/infra/network/response-body.ts";
const READ_RULE = "orb/no-unbounded-reply-read";
const SEND_RULE = "orb/no-raw-injected-fetch";
const SCRUB_RULE = "orb/no-hand-built-scrub";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

// The first config calculation loads the whole repo config; it must not bill to a test's timeout.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, BACKEND));
}, 120_000);

const DECLARATIONS = [
  "declare const res: Response;",
  "declare const maybe: Response | undefined;",
  "declare const blob: Blob;",
  "declare const request: Request;",
  "declare const sdkReply: { json(): Promise<unknown>; text(): Promise<string> };",
  "declare const deps: { readonly fetch: typeof fetch };",
  "declare const translate: (reply: Response) => Promise<Response>;",
  "declare function createSdk(options: { readonly fetch: typeof fetch }): void;",
  "declare function sanitizeApiError(raw: string): string;",
  "declare function redactSecretsFromText(raw: string, secrets: readonly string[]): string;",
  "declare function scrubbedText(raw: string, secrets: readonly string[]): string;",
  "declare function scrubbedCause(error: unknown, secrets: readonly string[]): unknown;",
  "declare const lease: { safeErrorMessage(error: unknown): string };",
  "declare const secrets: readonly string[];",
  "declare const thrown: unknown;",
  "export const keep = [res, maybe, blob, request, sdkReply, deps, translate, createSdk, sanitizeApiError, redactSecretsFromText, scrubbedText, scrubbedCause, lease, secrets, thrown] as const;",
].join("\n");

async function findings(path: string, rule: string, body: string): Promise<number> {
  const fileName = join(ROOT, path);
  const source = `${DECLARATIONS}\n${body}\n`;
  const config = await resolvedConfig(eslint, fileName);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: {
          project: false,
          projectService: false,
          programs: [programForSource(ROOT, OWNING_TSCONFIGS.find(([prefix]) => path.startsWith(prefix))?.[1] ?? TSCONFIG, fileName, source)],
        },
      },
      rules: { [rule]: config.rules[rule] ?? "off" },
    },
    { filename: fileName },
  );
  expect(
    found.filter(({ fatal }) => fatal === true),
    body,
  ).toEqual([]);
  return found.filter(({ ruleId }) => ruleId === rule).length;
}

const WHOLE_BODY_READ = "export const f = (): Promise<string> => res.text();";

test.for([
  ["text", WHOLE_BODY_READ],
  ["json", "export const f = (): Promise<unknown> => res.json();"],
  ["arrayBuffer", "export const f = (): Promise<ArrayBuffer> => res.arrayBuffer();"],
  ["blob", "export const f = (): Promise<Blob> => res.blob();"],
  ["bytes", "export const f = (): Promise<Uint8Array> => res.bytes();"],
  ["formData", "export const f = (): Promise<FormData> => res.formData();"],
  ["a computed name", 'export const f = (): Promise<unknown> => res["json"]();'],
  ["an optional Response", "export const f = (): Promise<unknown> | undefined => maybe?.json();"],
  ["a Response a translation returns", "export const f = async (): Promise<string> => (await translate(res)).text();"],
  ["a body drained by its reader", "export const f = (): ReadableStreamDefaultReader<Uint8Array> | undefined => res.body?.getReader();"],
  [
    "a body drained by for await",
    "export async function f(): Promise<number> {\n  let n = 0;\n  if (res.body !== null) {\n    for await (const chunk of res.body) {\n      n += chunk.byteLength;\n    }\n  }\n  return n;\n}",
  ],
  ["a body collected by Array.fromAsync", "export const f = async (): Promise<number> => (res.body === null ? 0 : (await Array.fromAsync(res.body)).length);"],
  [
    "a body drained through a pipe held in a constant",
    "export const f = (): ReadableStreamDefaultReader<string> | undefined => {\n  const text = res.body?.pipeThrough(new TextDecoderStream());\n  return text?.getReader();\n};",
  ],
  [
    "a body drained through one side of a tee",
    "export const f = (): ReadableStreamDefaultReader<Uint8Array> | undefined => {\n  const pair = res.body?.tee();\n  return pair?.[0].getReader();\n};",
  ],
  [
    "a body drained through a destructured side of a tee",
    "export const f = (): ReadableStreamDefaultReader<Uint8Array> | undefined => {\n  if (res.body === null) {\n    return undefined;\n  }\n  const [, theirs] = res.body.tee();\n  return theirs.getReader();\n};",
  ],
  [
    "a body destructured from the reply and drained",
    "export const f = (): ReadableStreamDefaultReader<Uint8Array> | undefined => {\n  const { body } = res;\n  return body?.getReader();\n};",
  ],
  ["a body piped into a sink", "export const f = (sink: WritableStream<Uint8Array>): Promise<void> | undefined => res.body?.pipeTo(sink);"],
  [
    "a body destructured from the reply with a default and drained",
    "export const f = (): ReadableStreamDefaultReader<Uint8Array> | undefined => {\n  const { body = null } = res;\n  return body?.getReader();\n};",
  ],
  [
    "a body destructured under another name with a default and drained",
    "export const f = (): ReadableStreamDefaultReader<Uint8Array> | undefined => {\n  const { body: stream = null } = res;\n  return stream?.getReader();\n};",
  ],
] as const)("%s on a fetch Response is refused", async ([, body]) => {
  expect(await findings(BACKEND, READ_RULE, body)).toBe(1);
  expect(await findings(CATALOG, READ_RULE, body)).toBe(1);
});

test.for([
  ["a Blob's text", "export const f = (): Promise<string> => blob.text();"],
  ["a vendor SDK reply's json", "export const f = (): Promise<unknown> => sdkReply.json();"],
  ["a Request's own body", "export const f = (): Promise<unknown> => request.json();"],
  [
    "a Request's own body stream",
    "export async function f(): Promise<number> {\n  let n = 0;\n  for await (const chunk of request.body ?? []) {\n    n += chunk.byteLength;\n  }\n  return n;\n}",
  ],
  ["a reply body handed on, not drained", "export const f = (): Response => new Response(res.body?.pipeThrough(new TextDecoderStream()), res);"],
  ["a reply body cancelled", "export const f = (): Promise<void> | undefined => res.body?.cancel();"],
  [
    "a Request's body destructured and drained",
    "export async function f(): Promise<number> {\n  const { body } = request;\n  let n = 0;\n  for await (const chunk of body ?? []) {\n    n += chunk.byteLength;\n  }\n  return n;\n}",
  ],
] as const)("%s is no fetch reply read and passes", async ([, body]) => {
  expect(await findings(BACKEND, READ_RULE, body)).toBe(0);
});

// A reader released on a failing exit: the body is never cancelled, so its request outlives the read.
const RELEASE_ONLY_READER =
  "export async function f(stream: ReadableStream<Uint8Array>): Promise<number> {\n  const reader = stream.getReader();\n  let n = 0;\n  try {\n    for (let next = await reader.read(); !next.done; next = await reader.read()) {\n      n += next.value.byteLength;\n    }\n  } finally {\n    reader.releaseLock();\n  }\n  return n;\n}";

test.for([
  ["a planted reader released on every exit", RELEASE_ONLY_READER, 2],
  ["a stream's reader", "export const f = (stream: ReadableStream<string>): ReadableStreamDefaultReader<string> => stream.getReader();", 1],
  ["a held reader released", "export const f = (reader: ReadableStreamDefaultReader<Uint8Array>): void => reader.releaseLock();", 1],
  ["a byte reader released", "export const f = (reader: ReadableStreamBYOBReader): void => reader.releaseLock();", 1],
  ["a byte stream's byte reader", 'export const f = (stream: ReadableStream<Uint8Array>): ReadableStreamBYOBReader => stream.getReader({ mode: "byob" });', 1],
  [
    "a stream's reader by a computed name",
    'export const f = (stream: ReadableStream<string>): ReadableStreamDefaultReader<string> => stream["getReader"]();',
    1,
  ],
  [
    "a reader method destructured and called",
    "export const f = (stream: ReadableStream<string>): ReadableStreamDefaultReader<string> => {\n  const { getReader } = stream;\n  return getReader.call(stream);\n};",
    1,
  ],
  ["a reader method bound", "export const f = (stream: ReadableStream<string>): ReadableStreamDefaultReader<string> => stream.getReader.bind(stream)();", 1],
  [
    "a reader method reflected",
    "export const f = (stream: ReadableStream<string>): ReadableStreamDefaultReader<string> => Reflect.apply(stream.getReader, stream, []);",
    1,
  ],
  [
    "a release destructured and called",
    "export const f = (reader: ReadableStreamDefaultReader<string>): void => {\n  const { releaseLock } = reader;\n  releaseLock.call(reader);\n};",
    1,
  ],
  [
    "a reader constructed",
    "export const f = (stream: ReadableStream<string>): ReadableStreamDefaultReader<string> => new ReadableStreamDefaultReader(stream);",
    1,
  ],
  ["a byte reader constructed", "export const f = (stream: ReadableStream<Uint8Array>): ReadableStreamBYOBReader => new ReadableStreamBYOBReader(stream);", 1],
  [
    "a reader constructed off the global object",
    "export const f = (stream: ReadableStream<string>): ReadableStreamDefaultReader<string> => new globalThis.ReadableStreamDefaultReader(stream);",
    1,
  ],
  ["a reader constructor held", "export const Reader = ReadableStreamDefaultReader;", 1],
] as const)("%s outside the reader homes is refused", async ([, body, count]) => {
  expect(await findings(BACKEND, READ_RULE, body)).toBe(count);
  expect(await findings(SERVER_FILE, READ_RULE, body)).toBe(count);
  expect(await findings(CLIENT_FILE, READ_RULE, body)).toBe(count);
});

test.for([
  ["the egress door", EGRESS],
  ["the egress body owner", RESPONSE_BODY],
  ["the client's POST event source", POST_EVENT_SOURCE],
] as const)("a raw reader in %s is allowed", async ([, path]) => {
  expect(await findings(path, READ_RULE, RELEASE_ONLY_READER)).toBe(0);
});

// kit has no stream lib: its reader methods are the shared reader's shapes, and a shape declared anywhere else is refused.
// The reader type is not exported; a caller reaches it as the source's `getReader` return, as the rule does.
const KIT_SHAPES =
  'import type { ItemSource } from "#stream-read";\ntype ItemReader<T> = ReturnType<ItemSource<T>["getReader"]>;\nexport type Shapes = [ItemReader<Uint8Array>, ItemSource<Uint8Array>];';
const KIT_RELEASE_ONLY_READER =
  "export async function f(stream: ItemSource<Uint8Array>): Promise<number> {\n  const reader = stream.getReader();\n  let n = 0;\n  try {\n    for (let next = await reader.read(); !next.done; next = await reader.read()) {\n      n += next.value.byteLength;\n    }\n  } finally {\n    reader.releaseLock();\n  }\n  return n;\n}";

test.for([
  ["a planted reader released on every exit", KIT_RELEASE_ONLY_READER, 2],
  ["a shared source's reader", "export const f = (stream: ItemSource<string>): ItemReader<string> => stream.getReader();", 1],
  ["a shared reader released", "export const f = (reader: ItemReader<string>): void => reader.releaseLock();", 1],
  [
    "a source shape declared as an interface",
    "interface Readable {\n  readonly getReader: () => unknown;\n}\nexport const f = (stream: Readable): unknown => stream;",
    1,
  ],
  ["a source shape declared as a type literal", "export const f = (stream: { getReader(): unknown }): unknown => stream;", 1],
  [
    "a reader shape declared beside its read",
    "interface Reader {\n  read(): Promise<unknown>;\n  releaseLock(): void;\n}\nexport const f = (reader: Reader): unknown => reader;",
    1,
  ],
  [
    "a shared source's reader destructured",
    "export const f = (stream: ItemSource<string>): ItemReader<string> => {\n  const { getReader } = stream;\n  return getReader();\n};",
    1,
  ],
  ["a source shape declared as a class", "export class Source {\n  getReader(): unknown {\n    return undefined;\n  }\n}", 1],
  ["a source shape declared as an object", "export const source = { getReader: (): unknown => undefined };", 1],
  [
    "a reader shape split across an intersection",
    "type Reader = { read(): Promise<unknown> } & { releaseLock(): void };\nexport const f = (reader: Reader): void => reader.releaseLock();",
    1,
  ],
  [
    "a reader shape that inherits its read",
    "interface Reads {\n  read(): Promise<unknown>;\n}\ninterface Reader extends Reads {\n  releaseLock(): void;\n}\nexport const f = (reader: Reader): unknown => reader;",
    1,
  ],
] as const)("in kit, %s outside the shared reader's home is refused", async ([, body, count]) => {
  expect(await findings(KIT_FILE, READ_RULE, `${KIT_SHAPES}\n${body}`)).toBe(count);
});

test("in kit, the shared reader's home reads raw and declares the shapes", async () => {
  const shapes =
    "export interface ItemReader<T> {\n  read(): Promise<{ done: boolean; value?: T }>;\n  releaseLock(): void;\n}\nexport interface ItemSource<T> {\n  getReader(): ItemReader<T>;\n}";
  expect(await findings(STREAM_READ, READ_RULE, `${shapes}\n${KIT_RELEASE_ONLY_READER}`)).toBe(0);
});

test.for([
  [
    "the shared iteration",
    'import { itemsOf } from "#stream-read";\nexport async function f(stream: ItemSource<string>): Promise<number> {\n  let n = 0;\n  for await (const item of itemsOf(stream)) {\n    n += item.length;\n  }\n  return n;\n}',
  ],
  ["a lock shape with no read", "interface Lock {\n  releaseLock(): void;\n}\nexport const f = (lock: Lock): void => lock.releaseLock();"],
  [
    "an interface that extends the shared source",
    "interface Named<T> extends ItemSource<T> {\n  readonly name: string;\n}\nexport const f = (stream: Named<string>): string => stream.name;",
  ],
] as const)("in kit, %s is no raw stream reader and passes", async ([, body]) => {
  expect(await findings(KIT_FILE, READ_RULE, `${KIT_SHAPES}\n${body}`)).toBe(0);
});

test.for([
  [
    "a stream read by for await",
    "export async function f(stream: ReadableStream<Uint8Array>): Promise<number> {\n  let n = 0;\n  for await (const chunk of stream) {\n    n += chunk.byteLength;\n  }\n  return n;\n}",
  ],
  ["a stream cancelled", "export const f = (stream: ReadableStream<Uint8Array>): Promise<void> => stream.cancel();"],
  ["a lock function that is no stream's", 'declare function releaseLock(key: string): void;\nexport const f = (): void => releaseLock("turn");'],
  ["a reader named only as a type", "export const f = (reader: ReadableStreamDefaultReader<string>): Promise<unknown> => reader.read();"],
  [
    "a lock object's own releaseLock",
    "declare const lock: { getReader(): number; releaseLock(): void };\nexport const f = (): number => {\n  lock.releaseLock();\n  return lock.getReader();\n};",
  ],
] as const)("%s is no raw stream reader and passes", async ([, body]) => {
  expect(await findings(BACKEND, READ_RULE, body)).toBe(0);
  expect(await findings(SERVER_FILE, READ_RULE, body)).toBe(0);
  expect(await findings(CLIENT_FILE, READ_RULE, body)).toBe(0);
});

// The drain lives in kit, so the capped reader's file has no home of its own: a whole-body read there is refused too.
test("the capped reader's own file is held to the read rule", async () => {
  expect(await findings(CAPPED_BODY, READ_RULE, WHOLE_BODY_READ)).toBe(1);
});

const DEPS_SEND = 'export const f = (): Promise<Response> => deps.fetch("http://box.local/v1/models");';

test.for([
  ["an injected fetch on the deps", DEPS_SEND],
  ["an injected fetch under another name", 'export const f = (post: typeof fetch): Promise<Response> => post("http://box.local/wake", { method: "POST" });'],
  ["a thunk that sends", 'const send = (): Promise<Response> => deps.fetch("http://box.local");\nexport const f = (): Promise<Response> => send();'],
  [
    "an injected fetch typed narrower than fetch",
    'declare const narrow: { readonly post: (url: string, init: RequestInit) => Promise<Response> };\nexport const f = (): Promise<Response> => narrow.post("http://box.local/wake", { method: "POST" });',
  ],
  ["an injected fetch run through call", 'export const f = (): Promise<Response> => deps.fetch.call(undefined, "http://box.local/v1/models");'],
  ["an injected fetch run through apply", 'export const f = (): Promise<Response> => deps.fetch.apply(undefined, ["http://box.local/v1/models"]);'],
  [
    "an injected fetch run through Reflect.apply",
    'export const f = (): Promise<Response> => Reflect.apply(deps.fetch, undefined, ["http://box.local/v1/models"]);',
  ],
  [
    "an injected fetch narrowed to a URL",
    'declare const narrow: { readonly post: (url: URL, init: RequestInit) => Promise<Response> };\nexport const f = (): Promise<Response> => narrow.post(new URL("http://box.local/wake"), { method: "POST" });',
  ],
  [
    "an injected fetch narrowed to a Request",
    'declare const narrow: { readonly post: (request: Request) => Promise<Response> };\nexport const f = (): Promise<Response> => narrow.post(new Request("http://box.local/wake"));',
  ],
] as const)("%s called in a backend is refused", async ([, body]) => {
  expect(await findings(BACKEND, SEND_RULE, body)).toBe(1);
  expect(await findings(CATALOG, SEND_RULE, body)).toBe(1);
});

test.for([
  ["a fetch decorator calling the fetch it wraps", "export const wrap = (inner: typeof fetch): typeof fetch => (input, init) => inner(input, init);"],
  ["a fetch handed to a vendor SDK", "createSdk({ fetch: deps.fetch });"],
  ["a reply translation", "export const f = (): Promise<Response> => translate(res);"],
  [
    "a call of a function that only reads a reply",
    "declare function readReply(reply: Response): Promise<string>;\nexport const f = (): Promise<string> => readReply(res);",
  ],
] as const)("%s passes", async ([, body]) => {
  expect(await findings(BACKEND, SEND_RULE, body)).toBe(0);
});

test("the HTTP door's own folder sends", async () => {
  expect(await findings(HTTP_DOOR, SEND_RULE, DEPS_SEND)).toBe(0);
});

// A template substitution spelled into a probe source.
const substitution = (expression: string): string => `\${${expression}}`;

const HAND_BUILT_PAIR = "export const f = (raw: string): string => sanitizeApiError(redactSecretsFromText(raw, secrets));";

test.for([
  ["the hand-built scrub pair", HAND_BUILT_PAIR],
  ["a cause built from scrubbed text", "export const f = (text: string): object => ({ cause: new Error(text) });"],
  ["a cause rebuilt as a built-in class", "export const f = (text: string): object => ({ cause: new TypeError(text) });"],
  ["a cause that is scrubbed text", "export const f = (text: string): object => ({ cause: scrubbedText(text, secrets) });"],
  ["an error rebuilt from scrubbed text", "export const f = (text: string): Error => new Error(scrubbedText(text, secrets));"],
  ["an error rebuilt from a lease's safe message", "export const f = (): Error => new Error(lease.safeErrorMessage(thrown));"],
  [
    "an error rebuilt from a template around scrubbed text",
    `export const f = (text: string): Error => new Error(\`probe: ${substitution("scrubbedText(text, secrets)")}\`);`,
  ],
  ["an error rebuilt from a concatenation with scrubbed text", 'export const f = (text: string): Error => new Error("probe: " + scrubbedText(text, secrets));'],
  ["a cause built from a template over text", `export const f = (text: string): object => ({ cause: new Error(\`failed: ${substitution("text")}\`) });`],
  [
    "an error rebuilt from a template around scrubbed text held in a constant",
    `export const f = (text: string): Error => {\n  const safe = scrubbedText(text, secrets);\n  return new Error(\`probe: ${substitution("safe")}\`);\n};`,
  ],
  [
    "an error rebuilt from a lease's safe message held in a constant",
    "export const f = (): Error => {\n  const safe = lease.safeErrorMessage(thrown);\n  return new Error(safe);\n};",
  ],
  [
    "a cause that is scrubbed text held in a constant",
    "export const f = (text: string): object => {\n  const safe = scrubbedText(text, secrets);\n  return { cause: safe };\n};",
  ],
  [
    "an error rebuilt from a template around scrubbed text, the template held in a constant",
    `export const f = (text: string): Error => {\n  const message = \`probe: ${substitution("scrubbedText(text, secrets)")}\`;\n  return new Error(message);\n};`,
  ],
  [
    "an error rebuilt from a concatenation with scrubbed text, held in a constant",
    'export const f = (text: string): Error => {\n  const message = "probe: " + scrubbedText(text, secrets);\n  return new Error(message);\n};',
  ],
  [
    "an error rebuilt from a scrubbed constant templated into a second constant",
    `export const f = (text: string): Error => {\n  const safe = scrubbedText(text, secrets);\n  const message = \`probe: ${substitution("safe")}\`;\n  return new Error(message);\n};`,
  ],
  [
    "an error rebuilt from scrubbed text picked by a ternary held in a constant",
    'export const f = (text: string, on: boolean): Error => {\n  const safe = on ? scrubbedText(text, secrets) : "none";\n  return new Error(safe);\n};',
  ],
  [
    "a cause that is scrubbed text picked by a ternary held in a constant",
    'export const f = (text: string, on: boolean): object => {\n  const safe = on ? "none" : scrubbedText(text, secrets);\n  return { cause: safe };\n};',
  ],
] as const)("%s is refused", async ([, body]) => {
  expect(await findings(BACKEND, SCRUB_RULE, body)).toBe(1);
  expect(await findings(CATALOG, SCRUB_RULE, body)).toBe(1);
});

test.for([
  ["the shared text scrub", "export const f = (raw: string): string => scrubbedText(raw, secrets);"],
  ["the shared cause", "export const f = (): object => ({ cause: scrubbedCause(thrown, secrets) });"],
  ["the thrown value kept as the cause", "export const f = (): object => ({ cause: thrown });"],
  ["an error from a fixed message", 'export const f = (): Error => new Error("the worker exited");'],
  ["a cause of fixed text where nothing was thrown", 'export const f = (): Error => new Error("probe failed", { cause: new Error("no reply arrived") });'],
  ["a cause of a fixed template", 'export const f = (): Error => new Error("probe failed", { cause: new Error(`no reply arrived`) });'],
  [
    "an error from a template around a constant that holds no scrubbed text",
    `export const f = (): Error => {\n  const where = "probe";\n  return new Error(\`${substitution("where")} failed\`);\n};`,
  ],
  [
    "an error from a template over a field that shares the scrubbed constant's name",
    `export const f = (reply: { readonly safe: string }): Error => {\n  const safe = scrubbedText("x", secrets);\n  return new Error(\`${substitution("reply.safe")} failed\`, { cause: safe === "" ? undefined : thrown });\n};`,
  ],
  [
    "an error from fixed text picked by a ternary held in a constant",
    `export const f = (on: boolean): Error => {\n  const message = on ? "the worker exited" : \`the worker ${substitution("String(on)")} failed\`;\n  return new Error(message);\n};`,
  ],
] as const)("%s passes", async ([, body]) => {
  expect(await findings(BACKEND, SCRUB_RULE, body)).toBe(0);
});

test("the sanitize helpers' own file composes the pair", async () => {
  expect(await findings(SANITIZE, SCRUB_RULE, HAND_BUILT_PAIR)).toBe(0);
});
