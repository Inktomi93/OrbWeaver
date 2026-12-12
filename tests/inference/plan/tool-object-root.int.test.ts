// @subject packages/inference/src/plan/structured.ts
// A tool's input root is one object of named fields on every wire. A payload the plan would carry as a tool, whose
// root is a union or not an object, is refused by name before the request; and the RPG extraction schema of a game with
// several write groups now fits the Anthropic grammar the agent-sdk plan holds it to. On a guided-decoding route the
// batched state tools all keep strict input, so the engine compiles the per-group pinning into its grammar, and a
// strict tool holding a regex feature or string format xgrammar cannot compile goes out non-strict, named.
// @subject packages/contracts/src/inference/wire-subset.ts

import { describeWireSchemaViolation, OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { ExtractionRefs } from "@orb/contracts/rpg";
import { buildToolRoundWireTools, constrainExtractionSchema, rpgExtractionSchema, rpgGameConfigSchema } from "@orb/contracts/rpg";
import type { ChatTool } from "@orb/inference";
import { planStructuredFor } from "@orb/inference";
import { projectJsonSchema, toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { createRuntimeRoot } from "../roles/runtime.fixtures.ts";
import { ANSWER_FORMAT, planRoute } from "./plan.fixtures.ts";

const STRUCTURED_CAPABILITY = { output: { maxTokens: { min: 1, max: 8192 }, structured: ["schema" as const], modalities: ["text" as const] } };

// A schema metadata key rides into the projected root beside its own `type` and `properties`.
const UNION_ROOT = { name: "answer", schema: projectJsonSchema(z.strictObject({ answer: z.string() }).meta({ anyOf: [{ required: ["answer"] }] })) };
const ARRAY_ROOT = { name: "answer", schema: projectJsonSchema(z.array(z.string())) };

test("a payload carried as a tool with a union or non-object root is refused by name, and an object root plans on the same tool vehicle", async () => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, { providerId: OPENAI_PROVIDER_ID, model: "gpt-5.5", capability: STRUCTURED_CAPABILITY });
  // Only the tool vehicles stay, so every candidate is a schema offered as a tool's input.
  const toolOnly = { withheld: ["response-format" as const] };
  expect(UNION_ROOT.schema).toMatchObject({ type: "object", anyOf: [{ required: ["answer"] }] });

  // Each tool vehicle the route offers names the same reason.
  const union = planStructuredFor(route.connection, { ...toolOnly, formats: [UNION_ROOT] });
  expect(union).toEqual({
    ok: false,
    violations: [
      { kind: "refused-keyword", mode: "strict-compatible", keyword: "anyOf", path: "", vehicle: "forced-tool" },
      { kind: "refused-keyword", mode: "strict-compatible", keyword: "anyOf", path: "", vehicle: "offered-tool" },
    ],
  });
  expect(union.ok ? [] : union.violations.map(describeWireSchemaViolation)).toContain("anyOf at the root is not expressible under strict-compatible");

  const array = planStructuredFor(route.connection, { ...toolOnly, formats: [ARRAY_ROOT] });
  expect(array).toEqual({
    ok: false,
    violations: [
      { kind: "root-not-object", mode: "strict-compatible", path: "", vehicle: "forced-tool" },
      { kind: "root-not-object", mode: "strict-compatible", path: "", vehicle: "offered-tool" },
    ],
  });

  // Positive control: an object root rides the same tool vehicle.
  expect(planStructuredFor(route.connection, { ...toolOnly, formats: [ANSWER_FORMAT] })).toMatchObject({
    ok: true,
    responseFormat: { vehicle: "forced-tool" },
  });
});

const TWO_GROUPS: ExtractionRefs = {
  actorRefs: ["player", "Mira"],
  trackerWriteGroups: [
    { targetRefs: ["player"], deltaKeys: ["grit"], setKeys: [] },
    { targetRefs: ["Mira"], deltaKeys: [], setKeys: ["mood"] },
  ],
  gameTrackerKeys: { deltaKeys: [], setKeys: [] },
  conditionNames: [],
  establishScene: { location: false, timeOfDay: false, presentCast: false },
};

test("the extraction schema of a game with two write groups plans on the agent-sdk route, whose grammar refuses oneOf", async () => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, { providerId: "claude-sub", model: "claude-opus-5-5", capability: STRUCTURED_CAPABILITY });
  const schema = constrainExtractionSchema(projectJsonSchema(rpgExtractionSchema), TWO_GROUPS);
  expect(schema).toMatchObject({ properties: { party: { items: { anyOf: [{}, {}] } } } });
  expect(planStructuredFor(route.connection, { formats: [{ name: "extraction", schema }] })).toMatchObject({ ok: true, mode: "anthropic-format" });
  // Positive control: the same route still refuses a `oneOf` by name, so the plan above passed on the schema, not a lax mode.
  const oneOf = { name: "extraction", schema: projectJsonSchema(z.strictObject({ answer: z.string().meta({ oneOf: [{ minLength: 1 }, { maxLength: 0 }] }) })) };
  expect(planStructuredFor(route.connection, { formats: [oneOf] })).toMatchObject({ ok: false, violations: [{ kind: "refused-keyword", keyword: "oneOf" }] });
});

test("on a guided-decoding route the two-group state tools all go out strict with no downgrade, update_party as the batch", async () => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: STRUCTURED_CAPABILITY });
  const tools = buildToolRoundWireTools(TWO_GROUPS, rpgGameConfigSchema.parse({}), {});
  const plan = planStructuredFor(route.connection, { tools, toolChoice: { type: "required" } });
  expect(plan).toMatchObject({ ok: true, mode: "guided-decoding", downgrades: [] });
  const planned = plan.ok ? (plan.tools ?? []) : [];
  expect(planned.map((tool) => [tool.name, tool.strict])).toEqual(tools.map((tool) => [tool.name, true]));
  expect(planned.find((tool) => tool.name === "update_party")?.inputSchema).toMatchObject({
    type: "object",
    properties: { party: { items: { anyOf: [{ properties: { targetRef: { enum: ["player"] } } }, { properties: { targetRef: { enum: ["Mira"] } } }] } } },
  });
});

// vLLM checks the features xgrammar cannot compile only on `response_format`; a strict tool's structural tag skips that
// check, so the engine would compile past them and ignore the constraint. The plan names each before the call and sends
// that tool without strict input, so no grammar claims a constraint it does not hold.
const XGRAMMAR_REFUSED = [
  { construct: "a lookahead", field: { type: "string", pattern: "^(?=.*[a-z])[a-z0-9-]+$" }, label: "regex feature xgrammar cannot compile" },
  { construct: "a word boundary", field: { type: "string", pattern: "^\\bgrit\\b$" }, label: "regex feature xgrammar cannot compile" },
  { construct: "a Unicode property escape", field: { type: "string", pattern: "^\\p{L}+$" }, label: "regex feature xgrammar cannot compile" },
  { construct: "a format outside the compiled list", field: { type: "string", format: "ulid" }, label: "string format xgrammar cannot compile" },
  { construct: "a leading flag group", field: { type: "string", pattern: "(?i)^grit$" }, label: "regex feature xgrammar cannot compile" },
  { construct: "an inline flag group", field: { type: "string", pattern: "^grit(?s).+$" }, label: "regex feature xgrammar cannot compile" },
  { construct: "a scoped flag group", field: { type: "string", pattern: "^(?i:grit)$" }, label: "regex feature xgrammar cannot compile" },
  { construct: "a flag-clearing group", field: { type: "string", pattern: "^(?-i)grit$" }, label: "regex feature xgrammar cannot compile" },
  // An escaped backslash ends its escape, so the group after it is a real lookahead.
  { construct: "a lookahead after an escaped backslash", field: { type: "string", pattern: "^\\\\(?=a)" }, label: "regex feature xgrammar cannot compile" },
] as const;

test.for(XGRAMMAR_REFUSED)(
  "a strict tool on a guided-decoding route whose input holds $construct goes out without strict input, the construct named",
  async ({ field, label }) => {
    await using root = await createRuntimeRoot();
    const route = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: STRUCTURED_CAPABILITY });
    const toolWith = (slug: object): ChatTool => ({
      type: "function",
      name: "record_slug",
      description: "Record the slug.",
      inputSchema: present(toolInputOf({ type: "object", properties: { slug }, required: ["slug"], additionalProperties: false })),
    });
    const refused = planStructuredFor(route.connection, { tools: [toolWith(field)], toolChoice: { type: "required" } });
    expect(refused).toMatchObject({
      ok: true,
      tools: [{ name: "record_slug", strict: false }],
      downgrades: [
        {
          code: WARNING_CODE.sdkUnsupportedTool,
          message: `tool "record_slug" sent without strict input: ${label} at slug is not expressible under guided-decoding`,
        },
      ],
    });
    // Positive control: an anchored pattern with the groups xgrammar compiles, non-capturing and named, and a compiled
    // format ride strict on the same route.
    const plain = planStructuredFor(route.connection, {
      tools: [toolWith({ type: "string", pattern: "^(?:[a-z0-9]+)(?<tail>-[a-z0-9]+)*$", format: "uuid" })],
      toolChoice: { type: "required" },
    });
    expect(plain).toMatchObject({ ok: true, mode: "guided-decoding", downgrades: [] });
  },
);

// Inside a character class a group opener is a literal, and an escaped one is a literal anywhere, so neither is a group.
test.for([
  { text: "group-like text inside a character class", pattern: "^[(?i)]+$" },
  { text: "an escaped group opener", pattern: "^\\(?i\\)$" },
])("a strict tool on a guided-decoding route whose pattern holds $text rides strict", async ({ pattern }) => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: STRUCTURED_CAPABILITY });
  const tool: ChatTool = {
    type: "function",
    name: "record_slug",
    description: "Record the slug.",
    inputSchema: present(toolInputOf({ type: "object", properties: { slug: { type: "string", pattern } }, required: ["slug"], additionalProperties: false })),
  };
  expect(planStructuredFor(route.connection, { tools: [tool], toolChoice: { type: "required" } })).toMatchObject({
    ok: true,
    mode: "guided-decoding",
    tools: [{ name: "record_slug", strict: true }],
    downgrades: [],
  });
});
