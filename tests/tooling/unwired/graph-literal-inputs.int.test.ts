// A `z.literal` key of a schema that validates input is read by the validator, which compares the value against it.
// Shaped from the admin restart procedure's input (packages/server/src/transport/trpc/routers/admin.ts), whose
// `confirm: z.literal(true)` the client writes and only tRPC's parse checks, and from the stored game config's stat
// resolution (packages/contracts/src/rpg/profile.ts), whose discriminant a parse-on-read of the stored row compares.
// A literal key of a schema only sent, and an input key that is no literal, keep the receiver-read rule.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn, libraryModule, ZOD_MODULE } from "./_planted.ts";

const SCHEMAS = `${GRAPH_SOURCE}/schemas.ts`;
const ROUTER = `${GRAPH_SOURCE}/router.ts`;
const CLIENT = `${GRAPH_SOURCE}/client.ts`;

test("a z.literal key of an input validator's schema is read by the parse, and an output literal is not", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    ...libraryModule(
      [
        'import type { Schema } from "zod";',
        "export interface Built<I> { mutation<R>(run: (options: { readonly input: I }) => R): R }",
        "export declare const procedure: { input<S extends Schema>(schema: S): Built<S['_output']> };",
      ],
      "@trpc/server",
    ),
    ...libraryModule(["export declare function send(value: unknown): void;"]),
    [SCHEMAS]: [
      'import { z } from "zod";',
      'export const restartInput = z.strictObject({ confirm: z.literal("yes"), id: z.string(), note: z.string() });',
      'export const storedSchema = z.object({ resolution: z.discriminatedUnion("kind", [z.object({ kind: z.literal("d20"), sides: z.number() })]) });',
      'export const ackSchema = z.strictObject({ restarting: z.literal("ok") });',
    ].join("\n"),
    [ROUTER]: [
      'import { procedure } from "@trpc/server";',
      'import type { z } from "zod";',
      'import { ackSchema, restartInput, storedSchema } from "./schemas.ts";',
      "export const restart = procedure.input(restartInput).mutation(({ input }) => input.id);",
      "export const decode = (raw: unknown): number => storedSchema.parse(raw).resolution.sides;",
      // our own typed value checked against an output schema: no input arrives
      "export const acked = (value: z.infer<typeof ackSchema>): boolean => ackSchema.safeParse(value).success;",
    ].join("\n"),
    [CLIENT]: [
      'import type { z } from "zod";',
      'import { send } from "lib";',
      'import type { ackSchema, restartInput, storedSchema } from "./schemas.ts";',
      'const request: z.infer<typeof restartInput> = { confirm: "yes", id: "a", note: "n" };',
      'const stored: z.infer<typeof storedSchema> = { resolution: { kind: "d20", sides: 20 } };',
      'const ack: z.infer<typeof ackSchema> = { restarting: "ok" };',
      "send(request);",
      "send(stored);",
      "send(ack);",
    ].join("\n"),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, SCHEMAS).map((label) => `${bucket} ${label}`));
  expect(rows).toEqual(["member-write-only restartInput.note", "member-write-only ackSchema.restarting"]);
});

// A parse whose answer the site discards compares the literal for no one, as the validator rule holds for a typed value.
test("a z.literal key of a schema whose only parse discards its answer stays a row", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    [SCHEMAS]: [
      'import { z } from "zod";',
      'export const pingSchema = z.strictObject({ kind: z.literal("ping"), note: z.string() });',
      'export const pongSchema = z.strictObject({ kind: z.literal("pong"), note: z.string() });',
    ].join("\n"),
    [CLIENT]: [
      'import type { z } from "zod";',
      'import { pingSchema, pongSchema } from "./schemas.ts";',
      "export const probe = (raw: unknown): void => { pingSchema.safeParse(raw); };",
      "export const kept = (raw: unknown): boolean => pongSchema.safeParse(raw).success;",
      'export const made: z.infer<typeof pingSchema> = { kind: "ping", note: "n" };',
      'export const other: z.infer<typeof pongSchema> = { kind: "pong", note: "n" };',
    ].join("\n"),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, SCHEMAS).map((label) => `${bucket} ${label}`));
  expect(rows).toEqual(["member-write-only pingSchema.kind", "member-write-only pingSchema.note", "member-write-only pongSchema.note"]);
});
