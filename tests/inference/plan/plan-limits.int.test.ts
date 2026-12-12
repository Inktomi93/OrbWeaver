// @subject packages/inference/src/plan/structured.ts
// The structured plan refuses a request past a vendor's grammar ceilings before any byte goes out. Each ceiling is
// read off a real resolved connection: the curated Anthropic and OpenAI rows reach it through their
// `structuredLimitsFrom`, and a connection's own `structuredLimits` merges over it field by field.

import type { GenerationCapability, WireSchemaLimits, WireSchemaMode, WireSchemaViolation } from "@orb/contracts/inference";
import {
  CUSTOM_OPENAI_PROVIDER_ID,
  declaredCapabilitySchema,
  GENERATION_FLOOR,
  OPENAI_PROVIDER_ID,
  WARNING_CODE,
  WIRE_SUBSETS,
} from "@orb/contracts/inference";
import type { ChatTool } from "@orb/inference";
import { planStructuredFor } from "@orb/inference";
import { projectJsonSchema, toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";
import { planRoute } from "./plan.fixtures.ts";

type Ask = Parameters<typeof planStructuredFor>[1];
type CeilingKind = Extract<WireSchemaViolation, { readonly limit: number }>["kind"];

const ANTHROPIC_MODE = "anthropic-format" satisfies WireSchemaMode;
const OPENAI_MODE = "strict-compatible" satisfies WireSchemaMode;
const NATIVE_FORMAT_ORIGIN = { vehicle: "response-format" } as const;
/** A caller tool keeps the structured payload on the native carrier, so a schema over a ceiling has no tool to fall back to. */
const CALLER_TOOL: ChatTool = {
  type: "function",
  name: "lookup",
  description: "Look up a fact",
  inputSchema: present(toolInputOf({ type: "object", properties: {}, additionalProperties: false })),
};

function stated(mode: WireSchemaMode, key: keyof WireSchemaLimits): number {
  const value = WIRE_SUBSETS[mode].limits?.[key];
  if (value === undefined) {
    throw new Error(`${mode} states no ${key}`);
  }
  return value;
}

function fieldNames(count: number, width = 0): string[] {
  return Array.from({ length: count }, (_, index) => `p${String(index)}`.padEnd(width, "x"));
}

function flatObject(count: number, property: z.ZodType, options: { readonly required?: boolean; readonly width?: number } = {}): z.ZodType {
  const field = options.required === false ? property.optional() : property;
  return z.strictObject(Object.fromEntries(fieldNames(count, options.width).map((name) => [name, field])));
}

function nestedObject(levels: number): z.ZodType {
  let schema: z.ZodType = z.strictObject({ leaf: z.string() });
  for (let level = 1; level < levels; level += 1) {
    schema = z.strictObject({ child: schema });
  }
  return schema;
}

function enumOf(count: number, width: number): z.ZodType {
  return z.strictObject({ choice: z.enum(Array.from({ length: count }, (_, index) => `v${String(index)}`.padEnd(width, "x"))) });
}

function answerAsk(schema: z.ZodType, tools: Ask["tools"] = [CALLER_TOOL]): Ask {
  return { formats: [{ name: "answer", schema: projectJsonSchema(schema) }], tools };
}

function strictTools(count: number): Ask {
  const tools = Array.from(
    { length: count },
    (_, index): ChatTool => ({
      type: "function",
      name: `tool_${String(index)}`,
      description: "Strict tool",
      inputSchema: present(toolInputOf({ type: "object", properties: {}, additionalProperties: false })),
      strict: true,
    }),
  );
  return { tools };
}

interface Origin {
  readonly vehicle?: "response-format";
}

interface Route {
  readonly providerId: "anthropic" | typeof OPENAI_PROVIDER_ID;
  readonly model: string;
  readonly mode: WireSchemaMode;
}

/** One ceiling: the route that states it, a request at the limit and one past it, and the count the refusal names. */
interface CeilingCase extends Route {
  readonly limit: number;
  readonly atLimit: Ask;
  readonly pastLimit: Ask;
  readonly pastCount: number;
  readonly origin: Origin;
}

/** The request sizes a ceiling is probed at, in the unit its builder takes, and the count a request past it weighs. */
interface Sizing {
  readonly at: number;
  readonly past: number;
  readonly pastCount: number;
}

const ANTHROPIC: Route = { providerId: "anthropic", model: "claude-sonnet-5.5", mode: ANTHROPIC_MODE };
const OPENAI: Route = { providerId: OPENAI_PROVIDER_ID, model: "gpt-6-luna", mode: OPENAI_MODE };
const NAME_WIDTH = 1000;
const LONG_ENUM_VALUES = 251;

const byOne = (limit: number): Sizing => ({ at: limit, past: limit + 1, pastCount: limit + 1 });

function ceilingCase(
  route: Route,
  key: keyof WireSchemaLimits,
  build: (size: number) => Ask,
  options: { readonly sizing?: (limit: number) => Sizing; readonly origin?: Origin } = {},
): CeilingCase {
  const limit = stated(route.mode, key);
  const { at, past, pastCount } = (options.sizing ?? byOne)(limit);
  return { ...route, limit, atLimit: build(at), pastLimit: build(past), pastCount, origin: options.origin ?? NATIVE_FORMAT_ORIGIN };
}

const STRING = z.string();
const CEILINGS = {
  "optional-props": ceilingCase(ANTHROPIC, "maxOptionalProps", (size) => answerAsk(flatObject(size, STRING, { required: false }))),
  "union-props": ceilingCase(ANTHROPIC, "maxUnionProps", (size) => answerAsk(flatObject(size, z.union([STRING, z.number()])))),
  "strict-tools": ceilingCase(ANTHROPIC, "maxStrictTools", strictTools, { origin: {} }),
  "object-props": ceilingCase(OPENAI, "maxObjectProps", (size) => answerAsk(flatObject(size, STRING))),
  depth: ceilingCase(OPENAI, "maxDepth", (size) => answerAsk(nestedObject(size))),
  "enum-values": ceilingCase(OPENAI, "maxEnumValues", (size) => answerAsk(enumOf(size, 0))),
  "name-chars": ceilingCase(OPENAI, "maxNameChars", (size) => answerAsk(flatObject(size, STRING, { width: NAME_WIDTH })), {
    sizing: (limit) => ({ at: limit / NAME_WIDTH, past: limit / NAME_WIDTH + 1, pastCount: (limit / NAME_WIDTH + 1) * NAME_WIDTH }),
  }),
  "long-enum-chars": ceilingCase(OPENAI, "maxLongEnumChars", (width) => answerAsk(enumOf(LONG_ENUM_VALUES, width)), {
    sizing: (limit) => {
      const width = Math.ceil(limit / LONG_ENUM_VALUES);
      return { at: width - 1, past: width, pastCount: LONG_ENUM_VALUES * width };
    },
  }),
} satisfies Record<CeilingKind, CeilingCase>;

test.for(Object.entries(CEILINGS))(
  "%s: a request one past the ceiling is refused with its count and limit, and one at it is planned",
  async ([kind, ceiling]) => {
    await using root = await createRuntimeRoot();
    const connection = await wireConnection(root, { task: "chat", providerId: ceiling.providerId, model: ceiling.model, baseUrl: null });
    expect(planStructuredFor(connection, ceiling.atLimit)).toMatchObject({ ok: true });
    expect(planStructuredFor(connection, ceiling.pastLimit)).toEqual({
      ok: false,
      violations: [{ kind, mode: ceiling.mode, count: ceiling.pastCount, limit: ceiling.limit, ...ceiling.origin }],
    });
  },
);

test("an over-ceiling payload with no caller tool rides a forced tool instead of being refused", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: OPENAI.providerId, model: OPENAI.model, baseUrl: null });
  const { pastLimit } = CEILINGS.depth;
  const asked = { ...pastLimit, tools: undefined };
  expect(planStructuredFor(connection, asked)).toMatchObject({ ok: true, responseFormat: { vehicle: "forced-tool", strict: false } });
  expect(planStructuredFor(connection, pastLimit)).toMatchObject({ ok: false });
});

test("a connection that states no ceiling plans the schema every vendor refuses", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "no-ceiling-model",
    capability: generationCapability(),
    declaredFeatures: { structuredMode: OPENAI_MODE },
  });
  expect(planStructuredFor(connection, CEILINGS["object-props"].pastLimit)).toMatchObject({ ok: true, shape: 0 });
});

test("a connection's own ceilings merge over its vendor's table field by field", async () => {
  await using root = await createRuntimeRoot();
  const declared = declaredCapabilitySchema.parse({
    kind: "generation",
    generation: { output: { structuredLimits: { maxDepth: 3, maxLongEnumChars: 100 } } },
    server: { detectServer: false },
  });
  const connection = await wireConnection(root, { task: "chat", providerId: OPENAI.providerId, model: OPENAI.model, baseUrl: null, declared });
  expect(planStructuredFor(connection, answerAsk(nestedObject(4)))).toMatchObject({
    ok: false,
    violations: [{ kind: "depth", count: 4, limit: 3, ...NATIVE_FORMAT_ORIGIN }],
  });
  expect(planStructuredFor(connection, answerAsk(nestedObject(3)))).toMatchObject({ ok: true });
  expect(planStructuredFor(connection, answerAsk(enumOf(251, 1)))).toMatchObject({
    ok: false,
    violations: [{ kind: "long-enum-chars", limit: 100, ...NATIVE_FORMAT_ORIGIN }],
  });
  // The vendor's own enum ceiling still binds beside the two the connection restated.
  expect(planStructuredFor(connection, answerAsk(enumOf(stated(OPENAI_MODE, "maxEnumValues") + 1, 0)))).toMatchObject({
    ok: false,
    violations: expect.arrayContaining([expect.objectContaining({ kind: "enum-values", limit: stated(OPENAI_MODE, "maxEnumValues") })]),
  });
});

test("a vendor's ceilings bind where its server compiles the schema, and not where a runtime validates the reply", async () => {
  await using root = await createRuntimeRoot();
  const capability: Partial<GenerationCapability> = { output: { ...GENERATION_FLOOR.output, structured: ["schema"], structuredLimitsFrom: ANTHROPIC_MODE } };
  const { pastLimit } = CEILINGS["optional-props"];
  // One Claude model's capability on two servers: the Messages api compiles the grammar, the agent SDK validates the reply.
  const compiled = await planRoute(root, { providerId: "anthropic", model: "claude-opus-5-5", capability });
  expect(compiled.connection.features.structuredCarrier).toBe("compiled");
  expect(planStructuredFor(compiled.connection, pastLimit)).toMatchObject({ ok: false, violations: [{ kind: "optional-props", mode: ANTHROPIC_MODE }] });
  const validated = await planRoute(root, { providerId: "claude-sub", model: "claude-opus-5-5", capability });
  expect(validated.connection.features.structuredCarrier).toBe("validated");
  expect(planStructuredFor(validated.connection, pastLimit)).toMatchObject({ ok: true });
});

const STRICT_ASK: ChatTool = {
  type: "function",
  name: "lookup",
  description: "Look up a fact",
  inputSchema: present(toolInputOf({ type: "object", properties: {}, additionalProperties: false })),
  strict: true,
};

test("a tool asking for strict input on a row that declares no strict JSON is sent without it and named, and rides strict where the row supports it", async () => {
  await using root = await createRuntimeRoot();
  const never = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "no-strict",
    capability: generationCapability(),
    declaredFeatures: { structuredMode: "strict-compatible", strictJson: "never" },
  });
  const refused = planStructuredFor(never, { tools: [STRICT_ASK] });
  expect(refused).toMatchObject({
    ok: true,
    downgrades: [
      {
        code: WARNING_CODE.sdkUnsupportedTool,
        message: 'tool "lookup" asked for strict input mode: this endpoint\'s row declares no strict JSON support, so the flag was not sent',
      },
    ],
  });
  // The flag was not sent at all: the tool carries no `strict` key, not an undefined one.
  expect(JSON.stringify(refused)).not.toContain('"strict"');
  const supported = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "default-strict",
    capability: generationCapability(),
    declaredFeatures: { structuredMode: "strict-compatible", strictJson: "default-on" },
  });
  expect(planStructuredFor(supported, { tools: [STRICT_ASK] })).toMatchObject({ ok: true, tools: [{ name: "lookup", strict: true }], downgrades: [] });
  // A tool that states nothing takes the row's default: strict where it is on by default.
  const { strict: _stated, ...unstated } = STRICT_ASK;
  expect(planStructuredFor(supported, { tools: [unstated] })).toMatchObject({ ok: true, tools: [{ name: "lookup", strict: true }], downgrades: [] });
  expect(JSON.stringify(planStructuredFor(never, { tools: [unstated] }))).not.toContain('"strict"');
});

test("a strict tool whose schema the grammar cannot carry is sent non-strict and named, while the turn's other tools keep their strictness", async () => {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: OPENAI.providerId, model: OPENAI.model, baseUrl: null });
  // `not` is a keyword the strict grammar refuses, so this tool cannot ride strict.
  const refusedKeyword: ChatTool = {
    ...STRICT_ASK,
    name: "negated",
    inputSchema: present(toolInputOf({ type: "object", properties: { x: { not: { type: "null" } } }, additionalProperties: false })),
  };
  const plan = planStructuredFor(connection, { tools: [STRICT_ASK, refusedKeyword] });
  expect(plan).toMatchObject({
    ok: true,
    tools: [
      { name: "lookup", strict: true },
      { name: "negated", strict: false },
    ],
    downgrades: [{ code: WARNING_CODE.sdkUnsupportedTool, message: expect.stringMatching(/^tool "negated" sent without strict input: /u) }],
  });
});
