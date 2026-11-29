// A library method whose key parameter is a type parameter bounded by `keyof` a type argument of ours reads the member
// the literal key names when it returns `V[K]`, and writes it when another parameter takes `V[K]`: Hono's
// `c.get("principal")` reads and `c.set("principal", p)` writes the env's `Variables.principal`. A key the library only
// takes, and our own generic of the same shape, stay key uses.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, hono, labelsIn, libraryModule } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/env.ts`;

test("a key a library's keyof-bounded access takes reads or writes the member it names", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...hono(),
    ...libraryModule(
      ["export declare class Store<V> { constructor(values: V); has<K extends keyof V>(key: K): boolean; get<K extends keyof V>(key: K): V[K] }"],
      "keyed",
    ),
    [FILE]: [
      'import { Hono } from "hono";',
      'import type { Context } from "hono";',
      'import { Store } from "keyed";',
      "export interface AppEnv { Variables: { principal: string | null; session: string | null; unread: string | null } }",
      "export const app = new Hono<AppEnv>();",
      "declare function take(c: object): void;",
      'app.use("*", async (c: Context<AppEnv>, next) => {',
      '  c.set("principal", "p");',
      '  c.set("session", "s");',
      '  c.set("unread", "x");',
      "  take(c);",
      "  await next();",
      "});",
      'app.get("/", (c) => c.text(String(c.get("principal")) + String(c.get("session"))));',
      // our own keyed access of the same shape reads nothing for the key: its body would
      "export interface Bag { readonly held: string; readonly kept: string }",
      "declare function pick<K extends keyof Bag>(key: K): Bag[K];",
      'export const bag: Bag = { held: "h", kept: "k" };',
      'export const picked = pick("held") + bag.kept;',
      // a library call that takes the key and answers no `V[K]` hands back no member value
      "export interface Slots { readonly probed: string; readonly fetched: string }",
      'export const slots = new Store<Slots>({ probed: "p", fetched: "f" });',
      'export const seen = slots.has("probed") ? slots.get("fetched") : "";',
    ].join("\n"),
  });
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, FILE).map((label) => `${bucket} ${label}`))).toEqual([
    "member-write-only AppEnv.Variables.unread",
    "member-write-only Bag.held",
    "member-write-only Slots.probed",
  ]);
});
