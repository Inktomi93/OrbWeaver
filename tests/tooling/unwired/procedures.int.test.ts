// `pnpm unwired all --lenses=procedures` reports each tRPC procedure and HTTP route no production code calls, as a query over the
// graph session. Every planted case has a twin the query must keep reporting: a same-named method, a name in a string
// table and a type read reach no procedure; a cache key built by tRPC's own verb calls nothing while a same-named local
// method does; a route's other method, a lookalike path, an uncalled URL builder, a builder value that ends in text, a
// lookalike response and a non-Hono `get` reach or register no route. Snap drives the product, so its call is a product
// call (D357); a tool's call is a test call though its world, as in the real tree, loads no DOM.
import { join } from "node:path";
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import type { ProceduresReport } from "../../../tooling/src/unwired/index.ts";
import { allGraph } from "../../../tooling/src/unwired/index.ts";
import type { Ledger, LedgerEntry } from "../../../tooling/src/unwired/ledger/ledger.ts";
import { readLedger } from "../../../tooling/src/unwired/ledger/ledger.ts";
import { outsideCallers } from "../../../tooling/src/unwired/scans/procedures/procedures.ts";
import { graphTree, itemRow, LIB, lensReport, plantedKnip, WORLD } from "./_planted.ts";

// Planted source spells its own template literals; the placeholder sign is interpolated so this file has none in a string.
const DOLLAR = "$";
// The callers outside the product: tooling the knip population walks, and snap, whose calls are the product's. Neither
// world loads the DOM, as in the real tree.
const TOOLING = "tooling/src/probe";
const SNAP = "tooling/src/snap";

// The tRPC packages, typed the way the real ones are: a router record and both proxies are homomorphic mapped types,
// so a proxy member's symbol is the record's own property.
const TRPC = {
  "node_modules/@trpc/server/package.json": '{ "name": "@trpc/server", "types": "index.d.ts" }',
  "node_modules/@trpc/server/index.d.ts": [
    "export interface ProcedureDef<T extends string> { readonly type: T }",
    "export interface Procedure<T extends string> { readonly _def: ProcedureDef<T> }",
    "export interface Router<R> { readonly _def: { readonly record: R } }",
    "export type RouterRecord<T> = { [K in keyof T]: T[K] extends Router<infer R> ? R : T[K] };",
    "export declare function router<T>(record: T): Router<RouterRecord<T>>;",
    "export declare const procedure: { query(run: () => unknown): Procedure<'query'>; mutation(run: () => unknown): Procedure<'mutation'> };",
    "export type Caller<R> = { [K in keyof R]: R[K] extends Procedure<string> ? () => Promise<unknown> : Caller<R[K]> };",
    "export declare function createCaller<R>(router: Router<R>): Caller<R>;",
  ].join("\n"),
  // the client's proxy sends; its TanStack options proxy declares the options and the key verbs, as the real ones do
  "node_modules/@trpc/tanstack-react-query/package.json": '{ "name": "@trpc/tanstack-react-query", "types": "index.d.ts" }',
  "node_modules/@trpc/tanstack-react-query/index.d.ts": [
    "export type QueryOptions = { queryOptions(): unknown; queryKey(): unknown; queryFilter(): unknown };",
    "export type MutationOptions = { mutationOptions(): unknown; mutationKey(): unknown };",
  ].join("\n"),
  "node_modules/@trpc/client/package.json": '{ "name": "@trpc/client", "types": "index.d.ts" }',
  "node_modules/@trpc/client/index.d.ts": [
    'import type { Procedure, Router } from "@trpc/server";',
    'import type { MutationOptions, QueryOptions } from "@trpc/tanstack-react-query";',
    "type Query = { query(): Promise<unknown> } & QueryOptions;",
    "type Mutation = { mutate(input?: unknown): Promise<unknown> } & MutationOptions;",
    "export type Decorated<R> = { [K in keyof R]: R[K] extends Procedure<'query'> ? Query : R[K] extends Procedure<'mutation'> ? Mutation : Decorated<R[K]> };",
    "export declare function createClient<T extends Router<unknown>>(): Decorated<T['_def']['record']>;",
  ].join("\n"),
};

// The outside-caller rows, planted from the tree's own review ledger so a row change cannot drift from the cases.
const OUTSIDE_LEDGER: Ledger = readLedger(join(import.meta.dirname, "../../..")).filter(
  (entry) => entry.scan === "procedures" && entry.verdict === "deliberate",
);
const OUTSIDE_CALLERS = outsideCallers(OUTSIDE_LEDGER);
const PROCEDURE_KEY = /^procedure (?<procedure>\S+)$/u;
const ROUTE_KEY = /^route (?<method>\S+) (?<path>.+)$/u;
const PROCEDURE_ROWS = OUTSIDE_CALLERS.filter((row) => PROCEDURE_KEY.test(row.key));
const ROUTE_ROWS = OUTSIDE_CALLERS.filter((row) => ROUTE_KEY.test(row.key));
const [UNPLANTED_ROUTE_ROW, ...PLANTED_ROUTE_ROWS] = ROUTE_ROWS;
const routeOf = (key: string): { readonly method: string; readonly path: string } => {
  const { method = "", path = "" } = ROUTE_KEY.exec(key)?.groups ?? {};
  return { method, path };
};
const ROOT_PROCEDURES = PROCEDURE_ROWS.map((row) => `${PROCEDURE_KEY.exec(row.key)?.groups?.["procedure"] ?? ""}: procedure.query(() => true), `).join("");

// The routers between the deep router's root and its leaf, innermost first.
const DEEP_LEVELS = [7, 6, 5, 4, 3, 2];
const DEEP_HOME = `appRouter.deep.${[...DEEP_LEVELS, 1]
  .toReversed()
  .map((level) => `l${String(level + 1)}`)
  .join(".")}`;

const PROCEDURE_TREE = {
  ...TRPC,
  "packages/server/src/transport/trpc/routers/tag.ts": [
    'import { procedure, router } from "@trpc/server";',
    "export const tagRouter = router({",
    "  list: procedure.query(() => []),",
    "  rename: procedure.mutation(() => null),",
    "  prune: procedure.mutation(() => null),",
    "  stale: procedure.query(() => []),",
    "  relay: procedure.mutation(() => null),",
    "  named: procedure.mutation(() => null),",
    "  typed: procedure.query(() => []),",
    "  served: procedure.query(() => []),",
    "  probed: procedure.query(() => []),",
    "  lookalike: procedure.query(() => []),",
    "  snapped: procedure.query(() => []),",
    "});",
  ].join("\n"),
  "packages/server/src/transport/trpc/router.ts": [
    'import { procedure, router } from "@trpc/server";',
    'import { level1 } from "./routers/deep.ts";',
    'import { tagRouter } from "./routers/tag.ts";',
    `export const appRouter = router({ ${ROOT_PROCEDURES}ping: procedure.query(() => true), tag: tagRouter, deep: level1 });`,
    "export type AppRouter = typeof appRouter;",
  ].join("\n"),
  // The server calling its own procedure through the caller factory.
  "packages/server/src/entry/caller.ts": [
    'import { createCaller } from "@trpc/server";',
    'import { appRouter } from "../transport/trpc/router.ts";',
    "export const served = (): Promise<unknown> => createCaller(appRouter).tag.served();",
  ].join("\n"),
  "packages/client/src/trpc.ts": [
    'import { createClient } from "@trpc/client";',
    'import type { AppRouter } from "../../server/src/transport/trpc/router.ts";',
    "export const trpc = createClient<AppRouter>();",
  ].join("\n"),
  "packages/client/src/uses.ts": [
    'import { trpc } from "./trpc.ts";',
    "export const listed = trpc.tag.list.queryOptions();",
    // A cache key sends no request.
    "export const keyed = trpc.tag.stale.queryKey();",
    // The plugin host's one typed relay: the relayed function's name is data, never a procedure.
    'export const relayed = (): Promise<unknown> => trpc.tag.relay.mutate({ fn: "named" });',
    'export const HOST_FUNCTIONS = ["named", "rename", "typed"] as const;',
    "const other = { rename: (): number => 1 };",
    "export const renamed = other.rename();",
    "export type Typed = ReturnType<typeof trpc.tag.typed.query>;",
  ].join("\n"),
  // An in-tree proxy over the same record whose own method is named like tRPC's key verb: its call is a call.
  "packages/client/src/local.ts": [
    'import type { Procedure } from "@trpc/server";',
    'import type { AppRouter } from "../../server/src/transport/trpc/router.ts";',
    "type Local<R> = { [K in keyof R]: R[K] extends Procedure<string> ? { queryKey(): Promise<unknown> } : Local<R[K]> };",
    "declare const local: Local<AppRouter['_def']['record']>;",
    "export const fetched = local.tag.lookalike.queryKey();",
  ].join("\n"),
  [`${TOOLING}/probe.ts`]: ['import { trpc } from "../../../packages/client/src/trpc.ts";', "export const probed = trpc.tag.probed.queryOptions();"].join("\n"),
  [`${TOOLING}/prune.ts`]: [
    'import { trpc } from "../../../packages/client/src/trpc.ts";',
    "export const pruned = (): Promise<unknown> => trpc.tag.prune.mutate();",
  ].join("\n"),
  [`${SNAP}/drive.ts`]: ['import { trpc } from "../../../packages/client/src/trpc.ts";', "export const snapped = trpc.tag.snapped.queryOptions();"].join("\n"),
  // Routers mounted deeper than any fixed walk limit: the mount path is followed to the root however long it is.
  "packages/server/src/transport/trpc/routers/deep.ts": [
    'import { procedure, router } from "@trpc/server";',
    "const level8 = router({ deepest: procedure.query(() => []) });",
    ...DEEP_LEVELS.map((level) => `const level${String(level)} = router({ l${String(level + 1)}: level${String(level + 1)} });`),
    "export const level1 = router({ l2: level2 });",
  ].join("\n"),
};

// A graph tree with the real tree's split: the client's world loads the DOM library, and the server's, the tooling
// callers' and snap's worlds do not. The merged program loads the DOM library for every file.
const SERVER_WORLD = "packages/server/tsconfig.json";
const TOOLING_WORLD = "tsconfig.tooling.json";
const SNAP_WORLD = "tsconfig.snap.json";
function surfaceTree(files: Readonly<Record<string, string>>): Record<string, string> {
  const jsx = { jsx: "preserve" } as const;
  const dom = [...LIB, "DOM"];
  return {
    ...graphTree(files, { jsx: true }),
    "tsconfig.json": JSON.stringify({ files: [], references: [{ path: WORLD }, { path: SERVER_WORLD }, { path: TOOLING_WORLD }, { path: SNAP_WORLD }] }),
    "tsconfig.world-browser.json": plantedTsconfig({ lib: dom, include: [], ...jsx }),
    [WORLD]: plantedTsconfig({ lib: dom, include: ["../a/src", "../client/src", "../contracts/src"], ...jsx }),
    [SERVER_WORLD]: plantedTsconfig({ lib: LIB, include: ["src"] }),
    [TOOLING_WORLD]: plantedTsconfig({ lib: LIB, include: [TOOLING] }),
    [SNAP_WORLD]: plantedTsconfig({ lib: LIB, include: [SNAP] }),
  };
}

const quiet = (): undefined => undefined;

const scan = async (root: string, judged: readonly LedgerEntry[] = []): Promise<ProceduresReport> =>
  await lensReport("procedures", root, [...OUTSIDE_LEDGER, ...judged]);

const found = (report: ProceduresReport): readonly string[] =>
  report.unwired.map(({ kind, home, member, tests, keys }) => `${kind} ${home} ${member} tests=${String(tests)} keys=${String(keys)}`).toSorted();

test("a procedure is called through the client proxy, the server's caller, a typed relay or snap, and nothing else", { timeout: 300_000 }, async ({
  plantedTree,
}) => {
  const report = await scan(await plantedTree(surfaceTree(PROCEDURE_TREE)));
  expect(report.procedures).toBe(14);
  expect(found(report)).toEqual([
    "test-only-procedure appRouter.tag probed tests=1 keys=0",
    "test-only-procedure appRouter.tag prune tests=1 keys=0",
    "uncalled-procedure appRouter ping tests=0 keys=0",
    `uncalled-procedure ${DEEP_HOME} deepest tests=0 keys=0`,
    "uncalled-procedure appRouter.tag named tests=0 keys=0",
    "uncalled-procedure appRouter.tag rename tests=0 keys=0",
    "uncalled-procedure appRouter.tag stale tests=0 keys=1",
    "uncalled-procedure appRouter.tag typed tests=0 keys=0",
  ]);
  // A procedure row is excused by its outside-caller row, never by a caller; its twin `ping` stays reported.
  expect(report.outside.map(({ row, at, calls }) => ({ row, at, calls }))).toEqual(
    PROCEDURE_ROWS.map((row) => ({ row, at: ["packages/server/src/transport/trpc/router.ts:4"], calls: 0 })),
  );
  expect(report.stale).toEqual(ROUTE_ROWS);
});

const HONO = {
  "node_modules/hono/package.json": '{ "name": "hono", "types": "index.d.ts" }',
  "node_modules/hono/index.d.ts": [
    "export interface Context { json(value: unknown): Response; redirect(url: string): Response }",
    "export declare class Hono {",
    "  get(path: string, ...handlers: unknown[]): Hono;",
    "  post(path: string, ...handlers: unknown[]): Hono;",
    "  delete(path: string, ...handlers: unknown[]): Hono;",
    "  all(path: string, ...handlers: unknown[]): Hono;",
    "  on(method: string, path: string, ...handlers: unknown[]): Hono;",
    "  use(...handlers: unknown[]): Hono;",
    "}",
  ].join("\n"),
  // A tRPC link's options, declared in the tRPC client package, and a link library of another name with the same option.
  "node_modules/@trpc/client/package.json": '{ "name": "@trpc/client", "types": "index.d.ts" }',
  "node_modules/@trpc/client/index.d.ts":
    "export interface HTTPLinkOptions { url: string }\nexport declare function httpBatchLink(options: HTTPLinkOptions): unknown;",
  "node_modules/other-link/package.json": '{ "name": "other-link", "types": "index.d.ts" }',
  "node_modules/other-link/index.d.ts": "export declare function link(options: { url: string }): unknown;",
  // A router's navigation options, declared in the router package as TanStack Router's are.
  "node_modules/@tanstack/react-router/package.json": '{ "name": "@tanstack/react-router", "types": "index.d.ts" }',
  "node_modules/@tanstack/react-router/index.d.ts": "export type Navigate = (options: { readonly to: string }) => Promise<void>;",
  // A file-system open and a server adapter's fetch member share the platform's names and request nothing.
  "node_modules/fs-lib/package.json": '{ "name": "fs-lib", "types": "index.d.ts" }',
  "node_modules/fs-lib/index.d.ts": "export declare function open(path: string): Promise<unknown>;",
  "node_modules/server-lib/package.json": '{ "name": "server-lib", "types": "index.d.ts" }',
  "node_modules/server-lib/index.d.ts": "export interface ServeOptions { fetch(request: Request, bindings: unknown): Promise<Response>; port?: number }",
  // The element attributes the platform declares, in a package the program loads as a library, as React's are.
  "node_modules/planted-jsx/package.json": '{ "name": "planted-jsx", "types": "index.d.ts" }',
  "node_modules/planted-jsx/index.d.ts": [
    "declare global {",
    "  namespace JSX {",
    "    interface Element {}",
    "    interface IntrinsicElements { img: { src?: string; alt?: string }; a: { href?: string } }",
    "  }",
    "}",
    "export {};",
  ].join("\n"),
};

// The functions a fold follows from `fetch` to its constant, past the old fixed depth of six.
const FOLD_CHAIN = [1, 2, 3, 4, 5, 6, 7, 8];

const ROUTE_TREE = {
  ...HONO,
  "packages/contracts/src/routes.ts": [
    'export const BLOB_ROUTE = "/api/blob";',
    'export const UPLOAD_ROUTE = "/api/upload";',
    'export const EXPORT_ROUTES = { character: "/api/export/character/:id" } as const;',
    "export function blobUrl(hash: string): string {",
    `  return \`${DOLLAR}{BLOB_ROUTE}/${DOLLAR}{hash}\`;`,
    "}",
    "export function exportPath(id: string): string {",
    '  return EXPORT_ROUTES.character.replace(":id", id);',
    "}",
    // A URL builder nothing calls reaches no route.
    "export function orphanUrl(): string {",
    '  return "/api/orphan";',
    "}",
    // A builder that calls another credits nothing until something calls it.
    "export function orphanThumb(): string {",
    '  return orphanUrl() + "?w=1";',
    "}",
    // A string that starts with "/" is a URL only where it reaches a URL slot: this one is handed to plain text.
    "export function orphanHint(): string {",
    '  return "/api/orphan";',
    "}",
    "export function describe(text: string): string {",
    "  return text;",
    "}",
    // Builders whose calls reach a router's navigation, the URL constructor, and another builder's parameter.
    "export function routedPath(): string {",
    '  return "/api/routed";',
    "}",
    "export function constructedUrl(): string {",
    '  return "/api/constructed";',
    "}",
    "export function builtUrl(id: string): string {",
    `  return \`/api/built/${DOLLAR}{id}\`;`,
    "}",
    "export function versioned(url: string): string {",
    `  return \`/v1${DOLLAR}{url}\`;`,
    "}",
    // Builders whose values travel before they reach a slot, and one whose value only labels an image.
    ...["templated", "param", "picked", "stored", "prop", "labelled"].map((name) => `export function ${name}Url(): string {\n  return "/api/${name}";\n}`),
    // The server mints these into a response, or into a lookalike object.
    "export function mintedUrl(id: string): string {",
    `  return \`/api/minted/${DOLLAR}{id}\`;`,
    "}",
    "export function unmintedUrl(id: string): string {",
    `  return \`/api/unminted/${DOLLAR}{id}\`;`,
    "}",
  ].join("\n"),
  "packages/server/src/entry/http/routes.ts": [
    'import type { Hono } from "hono";',
    'import { BLOB_ROUTE, EXPORT_ROUTES, UPLOAD_ROUTE } from "../../../../contracts/src/routes.ts";',
    'const POLICY = { doc: { prefix: "/api/frame/", suffix: "" }, asset: { prefix: "/api/widget/", suffix: "/asset" } } as const;',
    "export function register(app: Hono, route: keyof typeof POLICY): void {",
    "  const pattern = POLICY[route];",
    `  app.get(\`${DOLLAR}{BLOB_ROUTE}/:hash\`, () => null);`,
    "  app.post(UPLOAD_ROUTE, () => null);",
    "  app.get(UPLOAD_ROUTE, () => null);",
    "  app.get(EXPORT_ROUTES.character, () => null);",
    '  app.get("/api/debug/dump", () => null);',
    '  app.get("/api/orphan", () => null);',
    '  app.get("/api/debug/probe", () => null);',
    '  app.get("/api/opened", () => null);',
    '  app.get("/api/snapped", () => null);',
    '  app.get("/api/routed", () => null);',
    '  app.get("/api/constructed", () => null);',
    '  app.get("/api/built/:id", () => null);',
    ...["templated", "param", "picked", "stored", "prop", "labelled", "deep", "many/babab", "many/zzzzz"].map(
      (path) => `  app.get("/api/${path}", () => null);`,
    ),
    // A Map's get shares Hono's verb name and registers nothing.
    "  const cache = new Map<string, string>();",
    '  cache.get("/api/cached");',
    `  app.get(\`${DOLLAR}{pattern.prefix}:id${DOLLAR}{pattern.suffix}\`, () => null);`,
    ...PLANTED_ROUTE_ROWS.map((row) => `  app.on(${JSON.stringify(routeOf(row.key).method)}, ${JSON.stringify(routeOf(row.key).path)}, () => null);`),
    "  app.use(() => null);",
    "}",
  ].join("\n"),
  // A registrar in any production file registers its routes, the debug registrar's among them: a route only tooling calls
  // is test-only, and one nothing calls is uncalled.
  "packages/server/src/foundation/observability/debug/routes.ts": [
    'import type { Hono } from "hono";',
    "export function registerDebug(app: Hono): void {",
    '  app.get("/api/_debug/info", () => null);',
    '  app.get("/api/_debug/unread", () => null);',
    "}",
  ].join("\n"),
  // A registrar outside the server's entry and debug homes, whose wildcard routes a tRPC link's URL and another
  // library's `url` option name; a local class's `get` registers nothing.
  "packages/server/src/features/moved/routes.ts": [
    'import type { Hono } from "hono";',
    "class Board { get(path: string): string { return path; } }",
    "export function registerMoved(app: Hono): void {",
    '  app.all("/api/trpc/*", () => null);',
    '  app.all("/api/linked/*", () => null);',
    '  new Board().get("/api/board");',
    "}",
  ].join("\n"),
  "packages/client/src/trpc.ts": [
    'import { httpBatchLink } from "@trpc/client";',
    'import { link } from "other-link";',
    'const TRPC_URL = "/api/trpc";',
    "export const trpcLink = (url: string = TRPC_URL): unknown => httpBatchLink({ url });",
    'export const otherLink = (): unknown => link({ url: "/api/linked" });',
  ].join("\n"),
  [`${TOOLING}/debug-info.ts`]: 'export const info = (): Promise<Response> => fetch("/api/_debug/info");\n',
  "packages/client/src/requests.tsx": [
    'import type {} from "planted-jsx";',
    'import { blobUrl, exportPath, UPLOAD_ROUTE } from "../../contracts/src/routes.ts";',
    "function Avatar(props: { readonly src: string }): JSX.Element {",
    "  return <img src={props.src} />;",
    "}",
    'export const face = <Avatar src={blobUrl("h")} />;',
    'export const link = <a href={exportPath("c")} />;',
    'export const upload = (body: string): Promise<Response> => fetch(UPLOAD_ROUTE, { method: "POST", body });',
    'export const frame = (): Promise<Response> => fetch("/api/frame/f1");',
    'export const lookalike = (): Promise<Response> => fetch("/api/orphans");',
    'export const elsewhere = (): Promise<Response> => fetch("https://example.com/api/orphan");',
    "export const unknown = (url: string): Promise<Response> => fetch(url);",
    // A method written as a shorthand or a quoted key is read through the checker, so neither request is a GET.
    'export const shortUpload = (body: string): Promise<Response> => { const method = "POST"; return fetch(UPLOAD_ROUTE, { method, body }); };',
    'export const quoted = (body: string): Promise<Response> => fetch("/api/orphan", { "method": "POST", body });',
    // A URL that starts with a substitution is no path on our origin the query can read, so it is listed.
    `export const based = (base: string): Promise<Response> => fetch(\`${DOLLAR}{base}/api/debug/dump\`);`,
    // The window's open is one sink however it is reached: a window member, a global, or both at once.
    'export const opened = (): Window | null => window.open("/api/opened", "_blank");',
    'export const openedLink = (url: URL): Window | null => window.open(url.href, "_blank");',
    "export const fetchedLink = (url: URL): Promise<Response> => window.fetch(url.href);",
    "export const assignedLink = (url: URL): void => window.location.assign(url.href);",
    'import { builtUrl, constructedUrl, describe, orphanHint, routedPath, versioned } from "../../contracts/src/routes.ts";',
    'import type { Navigate } from "@tanstack/react-router";',
    "export const hint = describe(orphanHint());",
    "export const routed = (navigate: Navigate): Promise<void> => navigate({ to: routedPath() });",
    'export const constructed = (): URL => new URL(constructedUrl(), "https://app.example");',
    'export const sized = (): Promise<Response> => fetch(versioned(builtUrl("x")));',
  ].join("\n"),
  // The server answers a mint with a URL the browser then loads; a local object's json method sends nothing.
  "packages/server/src/entry/http/mint.ts": [
    'import type { Context, Hono } from "hono";',
    'import { mintedUrl, unmintedUrl } from "../../../../contracts/src/routes.ts";',
    "const reply = { json: (value: unknown): unknown => value };",
    "export function registerMint(app: Hono): void {",
    '  app.post("/api/mint", (c: Context) => c.json({ url: mintedUrl("m1") }));',
    '  app.get("/api/minted/:id", () => null);',
    '  app.delete("/api/minted/:id", () => null);',
    '  app.get("/api/unminted/:id", () => reply.json({ url: unmintedUrl("u1") }));',
    "}",
  ].join("\n"),
  // Builder values that reach a URL slot through a template, a parameter, a return, a variable or a component prop, and
  // one whose prop only labels an image.
  "packages/client/src/flows.tsx": [
    'import type {} from "planted-jsx";',
    'import { labelledUrl, paramUrl, pickedUrl, propUrl, storedUrl, templatedUrl } from "../../contracts/src/routes.ts";',
    "function MenuLink(props: { readonly href: string }): JSX.Element {",
    "  return <a href={props.href} />;",
    "}",
    "export function downloadUrl(url: string): void {",
    '  const anchor = document.createElement("a");',
    "  anchor.href = url;",
    "}",
    `export const templated = <MenuLink href={\`${DOLLAR}{templatedUrl()}?format=orb\`} />;`,
    "export const passed = (): void => downloadUrl(paramUrl());",
    "function picked(): string {",
    "  return pickedUrl();",
    "}",
    "export const returned = (): void => downloadUrl(picked());",
    "export const viaVariable = (): void => {",
    "  const stored = storedUrl();",
    "  downloadUrl(stored);",
    "};",
    "function Thumb(props: { readonly thumbUrl: string }): JSX.Element {",
    "  return <img src={props.thumbUrl} />;",
    "}",
    "export const thumb = <Thumb thumbUrl={propUrl()} />;",
    "function Label(props: { readonly hint: string }): JSX.Element {",
    "  return <img alt={props.hint} />;",
    "}",
    "export const label = <Label hint={labelledUrl()} />;",
    'export const mint = (): Promise<Response> => fetch("/api/mint", { method: "POST" });',
  ].join("\n"),
  // Folds past any fixed limit: a chain of functions longer than a depth cap, a cross of more alternatives than a
  // pattern cap, and a cycle, which ends in a wildcard.
  "packages/client/src/folds.ts": [
    'const DEEP = "/api/deep";',
    "function d0(): string {",
    "  return DEEP;",
    "}",
    ...FOLD_CHAIN.map((at) => `function d${String(at)}(): string {\n  return d${String(at - 1)}();\n}`),
    `export const deep = (): Promise<Response> => fetch(d${String(FOLD_CHAIN.length)}());`,
    'type Part = "a" | "b";',
    `export const many = (p1: Part, p2: Part, p3: Part, p4: Part, p5: Part): Promise<Response> => fetch(\`/api/many/${DOLLAR}{p1}${DOLLAR}{p2}${DOLLAR}{p3}${DOLLAR}{p4}${DOLLAR}{p5}\`);`,
    "function loopA(): string {",
    "  return loopB();",
    "}",
    "function loopB(): string {",
    "  return loopA();",
    "}",
    "export const looped = (): Promise<Response> => fetch(loopA());",
  ].join("\n"),
  // A server's outbound fetch runs in a world with no DOM library, so it is no browser's request to our routes.
  "packages/server/src/infra/egress.ts": 'export const egress = (): Promise<Response> => fetch("/api/orphan");\n',
  "packages/client/src/serve.ts": [
    'import { open } from "fs-lib";',
    'import type { ServeOptions } from "server-lib";',
    'export const read = (): Promise<unknown> => open("/api/orphan");',
    'export const relay = (options: Pick<ServeOptions, "fetch">, request: Request): Promise<Response> => options.fetch(request, {});',
  ].join("\n"),
  [`${TOOLING}/route-probe.ts`]: 'export const probe = (): Promise<Response> => fetch("/api/debug/probe");\n',
  [`${TOOLING}/dump.ts`]: 'export const dumped = (): Promise<Response> => fetch("/api/debug/dump");\n',
  [`${SNAP}/open.ts`]: 'export const snapped = (): Promise<Response> => fetch("/api/snapped");\n',
};

test("a route is called by a platform request, a URL attribute or a URL builder's call, matched by method and path", { timeout: 300_000 }, async ({
  plantedTree,
}) => {
  const report = await scan(await plantedTree(surfaceTree(ROUTE_TREE)));
  // The policy registrar folds once per member of its union, so it registers two routes and no cross of their parts.
  expect(report.routes).toBe(31 + PLANTED_ROUTE_ROWS.length);
  expect(found(report)).toEqual([
    "test-only-route GET /api/_debug/info tests=1 keys=0",
    "test-only-route GET /api/debug/dump tests=1 keys=0",
    "test-only-route GET /api/debug/probe tests=1 keys=0",
    "uncalled-route ALL /api/linked/* tests=0 keys=0",
    "uncalled-route GET /api/_debug/unread tests=0 keys=0",
    "uncalled-route GET /api/labelled tests=0 keys=0",
    "uncalled-route GET /api/many/zzzzz tests=0 keys=0",
    "uncalled-route GET /api/orphan tests=0 keys=0",
    "uncalled-route GET /api/unminted/:id tests=0 keys=0",
    "uncalled-route GET /api/upload tests=0 keys=0",
    "uncalled-route GET /api/widget/:id/asset tests=0 keys=0",
  ]);
  // A value read through a parameter or a prop, and a cycle, fold to a wildcard: the builder call is what credits those
  // routes, and the write itself is listed.
  expect(report.unplaced).toEqual([
    { file: "packages/client/src/flows.tsx", line: 4, sink: "href" },
    { file: "packages/client/src/flows.tsx", line: 8, sink: "href" },
    { file: "packages/client/src/flows.tsx", line: 21, sink: "src" },
    { file: "packages/client/src/folds.ts", line: 38, sink: "fetch" },
    { file: "packages/client/src/requests.tsx", line: 4, sink: "src" },
    { file: "packages/client/src/requests.tsx", line: 12, sink: "fetch" },
    { file: "packages/client/src/requests.tsx", line: 15, sink: "fetch" },
    { file: "packages/client/src/requests.tsx", line: 17, sink: "open" },
    { file: "packages/client/src/requests.tsx", line: 18, sink: "fetch" },
    { file: "packages/client/src/requests.tsx", line: 19, sink: "Location.assign" },
  ]);
  // Every route lists the product sites that request it: a platform request, a builder's call at a router's
  // navigation, none for an orphan, a test's call only as a count, and an outside-caller row's reason as received.
  const calls = (key: string): Pick<ProceduresReport["routeCalls"][number], "callers" | "tests" | "received"> | undefined =>
    report.routeCalls.filter((row) => row.key === key).map(({ callers, tests, received }) => ({ callers, tests, received }))[0];
  expect(report.routeCalls).toHaveLength(report.routes);
  expect(calls("route GET /api/opened")).toEqual({ callers: ["packages/client/src/requests.tsx:16"], tests: 0, received: null });
  expect(calls("route GET /api/routed")).toEqual({ callers: ["packages/client/src/requests.tsx:23"], tests: 0, received: null });
  expect(calls("route GET /api/orphan")).toEqual({ callers: [], tests: 0, received: null });
  expect(calls("route GET /api/debug/probe")).toEqual({ callers: [], tests: 1, received: null });
  for (const row of PLANTED_ROUTE_ROWS) {
    expect(calls(row.key)).toMatchObject({ received: row.reason });
  }
  // Every planted row is matched, and the one row left unplanted reports as stale beside the procedure rows.
  expect(report.outside.map(({ row }) => row)).toEqual(PLANTED_ROUTE_ROWS);
  expect(report.stale).toEqual(OUTSIDE_CALLERS.filter((row) => row === UNPLANTED_ROUTE_ROW || PROCEDURE_KEY.test(row.key)));
});

// A judged row reports apart with its item whatever the item's state; a verdict whose item landed (its file deleted) or
// is done while its row still reports is to judge again, and one whose row no longer reports is not.
const OPEN_ITEM = 4101;
const DONE_ITEM = 4102;
const LANDED_ITEM = 4103;
const workItem = (status: string): string => `---\nkind: work\nstatus: ${status}\nupdated: 2026-01-01\n---\n\n# A planted item\n`;
const JUDGED_TREE = {
  ...ROUTE_TREE,
  [`docs/work/${String(OPEN_ITEM)}-a-planted-open-item.md`]: workItem("open"),
  [`docs/work/${String(DONE_ITEM)}-a-planted-done-item.md`]: workItem("done"),
};
const ORPHAN = "route GET /api/orphan";
const UPLOAD = "route GET /api/upload";
const ASSET = "route GET /api/widget/:id/asset";
const GONE = "route GET /api/removed";

test("a judged row reports apart with its item, and a verdict whose item closed while its row reports is to judge again", { timeout: 300_000 }, async ({
  plantedTree,
}) => {
  const ledger = [
    itemRow("procedures", ORPHAN, OPEN_ITEM),
    itemRow("procedures", UPLOAD, DONE_ITEM),
    itemRow("procedures", ASSET, LANDED_ITEM),
    itemRow("procedures", GONE, OPEN_ITEM),
  ];
  const report = await scan(await plantedTree(surfaceTree(JUDGED_TREE)), ledger);
  expect(found(report)).toEqual([
    "test-only-route GET /api/_debug/info tests=1 keys=0",
    "test-only-route GET /api/debug/dump tests=1 keys=0",
    "test-only-route GET /api/debug/probe tests=1 keys=0",
    "uncalled-route ALL /api/linked/* tests=0 keys=0",
    "uncalled-route GET /api/_debug/unread tests=0 keys=0",
    "uncalled-route GET /api/labelled tests=0 keys=0",
    "uncalled-route GET /api/many/zzzzz tests=0 keys=0",
    "uncalled-route GET /api/unminted/:id tests=0 keys=0",
  ]);
  expect(report.judged.map(({ key, item }) => `${key} ${String(item)}`).toSorted()).toEqual(
    [`${ORPHAN} ${String(OPEN_ITEM)}`, `${UPLOAD} ${String(DONE_ITEM)}`, `${ASSET} ${String(LANDED_ITEM)}`].toSorted(),
  );
  expect(report.rejudge.map(({ key, item }) => `${key} ${String(item)}`).toSorted()).toEqual(
    [`${UPLOAD} ${String(DONE_ITEM)}`, `${ASSET} ${String(LANDED_ITEM)}`].toSorted(),
  );
});

// A shared walk enters every program file, and the scan's own walk only the graph's files. A route registered in a file
// the knip population leaves out is in neither inventory, so `all` and the verb give the same rows; the judged file's
// route is the control that each still reads.
const SERVER_WORKSPACE = "packages/server";
const UNJUDGED_TREE = {
  ...graphTree({
    ...HONO,
    "packages/server/src/app.ts": ['import { Hono } from "hono";', "export const app = new Hono();", 'app.get("/api/kept", () => 1);'].join("\n"),
    "packages/server/src/excluded/extra.ts": ['import { app } from "../app.ts";', 'app.get("/api/extra", () => 1);'].join("\n"),
  }),
  "tsconfig.json": JSON.stringify({ files: [], references: [{ path: SERVER_WORLD }] }),
  [SERVER_WORLD]: plantedTsconfig({ lib: LIB, include: ["src"] }),
  "knip.ts": plantedKnip({ workspaces: { [SERVER_WORKSPACE]: { entry: ["src/app.ts!"], project: ["src/**/*.ts!", "!src/excluded/**"] } } }),
};

test("a route in a file outside the knip population is in neither the lens's own inventory nor a walk shared with the member scan", {
  timeout: 300_000,
}, async ({ plantedTree }) => {
  const root = await plantedTree(UNJUDGED_TREE);
  const alone = await lensReport("procedures", root);
  const shared = (await allGraph({ root, ledger: [], log: quiet }, ["scan", "procedures"])).reports.procedures;
  expect(found(alone)).toEqual(["uncalled-route GET /api/kept tests=0 keys=0"]);
  expect(shared === undefined ? [] : found(shared)).toEqual(found(alone));
});
