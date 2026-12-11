// The inference HTTP door's three rules through the repository's resolved config (tooling/src/eslint/inference-http.ts):
// `orb/no-unbounded-reply-read` refuses a whole-body read of a fetch Response, by its type; `orb/no-raw-injected-fetch`
// refuses a backend's direct call of an injected fetch, by its type, outside a fetch decorator; `orb/no-hand-built-scrub`
// refuses the scrub and cause shapes the sanitize helpers replace. Each rule's home file resolves the rule off.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const TSCONFIG = "packages/inference/tsconfig.json";
const BACKEND = "packages/inference/src/backends/openai-compat/inference-http-probe.ts";
const CATALOG = "packages/inference/src/catalog/inference-http-probe.ts";
const HTTP_DOOR = "packages/inference/src/backends/http/inference-http-probe.ts";
const CAPPED_BODY = "packages/inference/src/backends/http/capped-body.ts";
const SANITIZE = "packages/inference/src/backends/http/sanitize.ts";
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
        parserOptions: { project: false, projectService: false, programs: [programForSource(ROOT, TSCONFIG, fileName, source)] },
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
] as const)("%s on a fetch Response is refused", async ([, body]) => {
  expect(await findings(BACKEND, READ_RULE, body)).toBe(1);
  expect(await findings(CATALOG, READ_RULE, body)).toBe(1);
});

test.for([
  ["a Blob's text", "export const f = (): Promise<string> => blob.text();"],
  ["a vendor SDK reply's json", "export const f = (): Promise<unknown> => sdkReply.json();"],
  ["a Request's own body", "export const f = (): Promise<unknown> => request.json();"],
] as const)("%s is no fetch reply read and passes", async ([, body]) => {
  expect(await findings(BACKEND, READ_RULE, body)).toBe(0);
});

test("the capped reader's own file holds the whole-body read", async () => {
  expect(await findings(CAPPED_BODY, READ_RULE, WHOLE_BODY_READ)).toBe(0);
});

const DEPS_SEND = 'export const f = (): Promise<Response> => deps.fetch("http://box.local/v1/models");';

test.for([
  ["an injected fetch on the deps", DEPS_SEND],
  ["an injected fetch under another name", 'export const f = (post: typeof fetch): Promise<Response> => post("http://box.local/wake", { method: "POST" });'],
  ["a thunk that sends", 'const send = (): Promise<Response> => deps.fetch("http://box.local");\nexport const f = (): Promise<Response> => send();'],
] as const)("%s called in a backend is refused", async ([, body]) => {
  expect(await findings(BACKEND, SEND_RULE, body)).toBe(1);
});

test.for([
  ["a fetch decorator calling the fetch it wraps", "export const wrap = (inner: typeof fetch): typeof fetch => (input, init) => inner(input, init);"],
  ["a fetch handed to a vendor SDK", "createSdk({ fetch: deps.fetch });"],
  ["a reply translation", "export const f = (): Promise<Response> => translate(res);"],
] as const)("%s passes", async ([, body]) => {
  expect(await findings(BACKEND, SEND_RULE, body)).toBe(0);
});

test("the HTTP door's own folder sends, and an area outside the backends is out of the rule's scope", async () => {
  expect(await findings(HTTP_DOOR, SEND_RULE, DEPS_SEND)).toBe(0);
  expect(await findings(CATALOG, SEND_RULE, DEPS_SEND)).toBe(0);
});

const HAND_BUILT_PAIR = "export const f = (raw: string): string => sanitizeApiError(redactSecretsFromText(raw, secrets));";

test.for([
  ["the hand-built scrub pair", HAND_BUILT_PAIR],
  ["a cause built from scrubbed text", "export const f = (text: string): object => ({ cause: new Error(text) });"],
  ["a cause rebuilt as a built-in class", "export const f = (text: string): object => ({ cause: new TypeError(text) });"],
  ["a cause that is scrubbed text", "export const f = (text: string): object => ({ cause: scrubbedText(text, secrets) });"],
  ["an error rebuilt from scrubbed text", "export const f = (text: string): Error => new Error(scrubbedText(text, secrets));"],
  ["an error rebuilt from a lease's safe message", "export const f = (): Error => new Error(lease.safeErrorMessage(thrown));"],
] as const)("%s is refused", async ([, body]) => {
  expect(await findings(BACKEND, SCRUB_RULE, body)).toBe(1);
  expect(await findings(CATALOG, SCRUB_RULE, body)).toBe(1);
});

test.for([
  ["the shared text scrub", "export const f = (raw: string): string => scrubbedText(raw, secrets);"],
  ["the shared cause", "export const f = (): object => ({ cause: scrubbedCause(thrown, secrets) });"],
  ["the thrown value kept as the cause", "export const f = (): object => ({ cause: thrown });"],
  ["an error from a fixed message", 'export const f = (): Error => new Error("the worker exited");'],
] as const)("%s passes", async ([, body]) => {
  expect(await findings(BACKEND, SCRUB_RULE, body)).toBe(0);
});

test("the sanitize helpers' own file composes the pair", async () => {
  expect(await findings(SANITIZE, SCRUB_RULE, HAND_BUILT_PAIR)).toBe(0);
});
