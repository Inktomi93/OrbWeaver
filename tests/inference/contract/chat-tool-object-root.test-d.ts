// A tool's input root is one object of named fields on every wire, so `ChatTool` takes only a checked
// `ObjectRootSchema`: a root union, an array root, an object literal and a spread of an unchecked record fail at compile
// time, and the checked door's answer is the one way in.
// @subject packages/inference/src/contract/chat.ts
// @subject packages/kit/src/json-schema/index.ts

import type { ChatTool } from "@orb/inference";
import { projectToolInput, toolInputOf } from "@orb/kit/json-schema";
import { z } from "zod";

const BRANCH = { type: "object", properties: { targetRef: { type: "string" } } } as const;

declare const untyped: Record<string, unknown>;

const checked = toolInputOf({ type: "object", properties: { party: { type: "array" } } });

export const fromDoor: ChatTool | null = checked === null ? null : { type: "function", name: "update_party", inputSchema: checked };

export const projected: ChatTool = { type: "function", name: "update_party", inputSchema: projectToolInput(z.object({ party: z.array(z.string()) })) };

export const objectLiteral: ChatTool = {
  type: "function",
  name: "update_party",
  // @ts-expect-error an unchecked literal is no tool input root, even one whose root is an object.
  inputSchema: { type: "object", properties: { party: { type: "array" } } },
};

export const spreadForge: ChatTool = {
  type: "function",
  name: "update_party",
  // @ts-expect-error spreading an unchecked record and stamping `type: "object"` checks nothing about its root.
  inputSchema: { ...untyped, type: "object" },
};

export const unionRoot: ChatTool = {
  type: "function",
  name: "update_party",
  // @ts-expect-error a root union is no object of named fields, and the Messages API answers 400.
  inputSchema: { oneOf: [BRANCH, BRANCH] },
};

export const unionBesideObject: ChatTool = {
  type: "function",
  name: "update_party",
  // @ts-expect-error `anyOf` beside `type: "object"` at the root is refused by the Messages API too.
  inputSchema: { type: "object", anyOf: [BRANCH, BRANCH] },
};

export const arrayRoot: ChatTool = {
  type: "function",
  name: "update_party",
  // @ts-expect-error a tool's arguments are one object, never an array.
  inputSchema: { type: "array", items: BRANCH },
};
