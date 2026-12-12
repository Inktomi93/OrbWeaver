// A tool's input projects to one object of named fields, or the mint refuses it: a `z.object` whose metadata sets a
// root combinator is a response-format payload, never a tool input, and the brand the mint returns must be true.
// @subject packages/kit/src/json-schema/index.ts

import { isObjectRootSchema, projectJsonSchema, projectObjectNode, projectToolInput, ROOT_COMBINATORS } from "@orb/kit/json-schema";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";

const ARGS = z.object({ targetRef: z.string(), note: z.string().optional() });

test("a z.object with a root combinator in its metadata is refused as a tool input and still projects as a payload", () => {
  for (const keyword of ROOT_COMBINATORS) {
    const union = ARGS.meta({ [keyword]: [{ required: ["targetRef"] }, { required: ["note"] }] });
    expect(() => projectToolInput(union), keyword).toThrow(`carries ${keyword}`);
    expect(() => projectObjectNode(union), keyword).toThrow(`carries ${keyword}`);
    // The same schema is a legitimate structured payload: the general projection keeps the combinator.
    expect(isObjectRootSchema(projectJsonSchema(union)), keyword).toBe(false);
  }
});

test("a plain z.object is a tool input, and its nested form drops only the dialect key", () => {
  const input = projectToolInput(ARGS);
  expect(input).toMatchObject({ type: "object", properties: { targetRef: { type: "string" } }, required: ["targetRef"] });
  expect(input).toHaveProperty("$schema");
  const { $schema: _dialect, ...nested } = input;
  expect(projectObjectNode(ARGS)).toEqual(nested);
});
