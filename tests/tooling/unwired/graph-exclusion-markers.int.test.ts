// A union option closes itself against its siblings with members that carry no value: a schema key built on
// `z.never()`, and a member typed only `undefined` or `null` (tooling/src/unwired/engine/sites.ts `shapeOnlyOf`). Neither
// is judged. A member typed the literal `true` alone holds one value, so a key test that tells the options apart reads it
// (tooling/src/unwired/engine/keys.ts `#keyTestsOf`). A ban on an intersected type, and a flag of any other type a key test
// names, stay judged by their own roles.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn, ZOD_MODULE } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/options.ts`;

test("an option's never, undefined and null members are not judged, and a key test reads a true flag", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    [FILE]: [
      'import { z } from "zod";',
      'export const outcomeSchema = z.discriminatedUnion("kind", [',
      '  z.strictObject({ kind: z.literal("ok"), created: z.string().exactOptional(), error: z.never().exactOptional() }),',
      '  z.strictObject({ kind: z.literal("refused"), error: z.string(), created: z.never().exactOptional() }),',
      "]);",
      "export type Outcome = z.infer<typeof outcomeSchema>;",
      'export const made: readonly Outcome[] = [{ kind: "ok", created: "a" }, { kind: "refused", error: "b" }];',
      'export const createdOf = (outcome: Outcome): string | undefined => (outcome.kind === "ok" ? outcome.created : outcome.error);',
      "export type Render = { readonly text: string; readonly error?: undefined } | { readonly text?: undefined; readonly error: string };",
      'export const render = (ok: boolean): Render => (ok ? { text: "t" } : { error: "e" });',
      "export const shown = (r: Render): string => r.text ?? r.error;",
      "export type Window = { readonly end: null } | { readonly end: number };",
      "export const window = (gone: boolean): Window => (gone ? { end: null } : { end: 1 });",
      "export const endOf = (w: Window): number | null => w.end;",
      "export type Scope = { readonly all: true } | { readonly host: string };",
      'export const scopes: readonly Scope[] = [{ all: true }, { host: "h" }];',
      'export const hostOf = (scope: Scope): string => ("all" in scope ? "*" : scope.host);',
      // a flag of another type that a key test names stays only written, and a ban on an intersection stays judged
      "export type Probe = { readonly ready: boolean } | { readonly late: string };",
      'export const probes: readonly Probe[] = [{ ready: false }, { late: "l" }];',
      'export const lateOf = (probe: Probe): string => ("ready" in probe ? "" : probe.late);',
      "export interface Spec { readonly name: string }",
      "export type Banned = Spec & { readonly when?: undefined };",
      'export const banned: Banned = { name: "n" };',
      "export const sent = JSON.stringify(banned);",
    ].join("\n"),
  });
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, FILE).map((label) => `${bucket} ${label}`))).toEqual([
    "member-write-only Probe.ready",
    "member-sent-only Spec.name",
    "member-sent-only Banned.when",
  ]);
});
