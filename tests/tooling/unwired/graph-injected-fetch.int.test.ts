// The backends make their provider requests through an injected fetch (`args.fetch: typeof fetch`), not the global
// one: its body is a request carrier like the global's, so a value it sends is a provider send, and a body the chase
// follows into the fetch init's `body` (a wire send) is the provider's where the request reach holds it. A wire send the
// reach does not hold stays wire, and the same injected fetch outside the provider backends credits no provider.
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { graphScan, LIB, WORLD } from "./_planted.ts";

const DOM_LIB = [...LIB, "DOM"];

// One fetch helper and its two callers: a body literal handed in (the rerank shape) and a body handed on through a
// local post helper (the embed shape), plus a platform postMessage the request never takes.
const backend = (dir: string): string =>
  [
    "interface Post { readonly fetch: typeof fetch; readonly body?: unknown }",
    "export const fetchJson = async (args: Post): Promise<number> => {",
    '  const res = await args.fetch("https://x.invalid", { method: "POST", ...(args.body !== undefined ? { body: JSON.stringify(args.body) } : {}) });',
    "  return res.status;",
    "};",
    `interface ${dir}Part { readonly kind: string }`,
    `interface ${dir}Turn { readonly role: string }`,
    `interface ${dir}Note { readonly said: string }`,
    `const part: ${dir}Part = { kind: "text" };`,
    `const turn: ${dir}Turn = { role: "user" };`,
    `const note: ${dir}Note = { said: "s" };`,
    "export const rank = (fetch: typeof globalThis.fetch): Promise<number> => fetchJson({ fetch, body: { parts: [part] } });",
    "export const embed = (fetch: typeof globalThis.fetch): Promise<number> => {",
    "  const post = (body: Record<string, unknown>): Promise<number> => fetchJson({ fetch, body });",
    "  return post({ turns: [turn] });",
    "};",
    "const relay = (port: MessagePort, value: unknown): void => { port.postMessage(value); };",
    "export const tell = (port: MessagePort): void => { relay(port, { note }); };",
  ].join("\n");

const IN = "packages/inference/src/backends/http.ts";
const OUT = "packages/a/src/http.ts";

test("an injected fetch's body in the backends is a provider send, and every other wire send stays where it goes", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(plantedTree, {
    "tsconfig.world-browser.json": plantedTsconfig({ lib: DOM_LIB, include: [] }),
    [WORLD]: plantedTsconfig({ lib: DOM_LIB, include: ["../*/src"] }),
    [IN]: backend("In"),
    [OUT]: backend("Out"),
  });
  const sends = Object.fromEntries(scan.members.unwired.map(({ home, member, sent }) => [`${home}.${member}`, sent.map((line) => line.split(" ")[0])]));
  expect(sends).toEqual({
    "InPart.kind": ["provider"],
    "InTurn.role": ["provider"],
    "InNote.said": ["wire"],
    "OutPart.kind": ["unclassified"],
    "OutTurn.role": ["wire"],
    "OutNote.said": ["wire"],
  });
});

// The OpenRouter shape: a typed table of transports whose arrows are called through the table's member,
// `TRANSPORTS[dialect].language(call)`, and the call's `extraBody` spread into the body the wrapped fetch sends.
const table = (dir: string): string =>
  [
    "interface Wrap { readonly fetch: typeof fetch; readonly shapeBody?: (body: Record<string, unknown>) => Record<string, unknown> }",
    "const outbound = (args: Wrap, init: RequestInit | undefined): { readonly init: RequestInit } => {",
    "  const parsed = JSON.parse(String(init?.body)) as Record<string, unknown>;",
    "  const shaped = args.shapeBody === undefined ? parsed : args.shapeBody(parsed);",
    "  return { init: { ...init, body: JSON.stringify(shaped) } };",
    "};",
    "const wrapFetch = (args: Wrap): typeof fetch => async (input, init) => {",
    "  const prepared = outbound(args, init);",
    "  return await args.fetch(input, prepared.init);",
    "};",
    "interface Call { readonly fetch: typeof fetch; readonly extraBody?: Readonly<Record<string, unknown>> }",
    "interface Transport { readonly language: (call: Call) => typeof fetch }",
    "const provider = (call: Call): typeof fetch => {",
    "  const shapeBody = (body: Record<string, unknown>): Record<string, unknown> => ({ ...body, ...(call.extraBody ?? {}) });",
    "  return wrapFetch({ fetch: call.fetch, shapeBody });",
    "};",
    'const TRANSPORTS: Record<"a" | "b", Transport> = { a: { language: (call) => provider(call) }, b: { language: (call) => call.fetch } };',
    `interface ${dir}Routing { readonly order: string }`,
    `const routing: ${dir}Routing = { order: "x" };`,
    'export const send = (fetch: typeof globalThis.fetch, dialect: "a" | "b"): Promise<Response> => {',
    "  const call: Call = { fetch, extraBody: { provider: routing } };",
    '  return TRANSPORTS[dialect].language(call)("https://x.invalid", { body: "{}" });',
    "};",
  ].join("\n");

test("a transport a typed table's member calls takes the call whose body the wrapped fetch sends", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    "tsconfig.world-browser.json": plantedTsconfig({ lib: DOM_LIB, include: [] }),
    [WORLD]: plantedTsconfig({ lib: DOM_LIB, include: ["../*/src"] }),
    [IN]: table("In"),
    [OUT]: table("Out"),
  });
  const sends = Object.fromEntries(scan.members.unwired.map(({ home, member, sent }) => [`${home}.${member}`, sent.map((line) => line.split(" ")[0])]));
  expect(sends).toEqual({ "InRouting.order": ["provider"], "OutRouting.order": ["unclassified"] });
});
