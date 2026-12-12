// A tool's input root is one object of named fields on every wire, so `ChatTool` refuses at compile time a schema
// whose root is not `type: "object"` or carries a union beside it.
// @subject packages/inference/src/contract/chat.ts

import type { ChatTool } from "@orb/inference";

const BRANCH = { type: "object", properties: { targetRef: { type: "string" } } } as const;

export const objectRoot: ChatTool = { type: "function", name: "update_party", inputSchema: { type: "object", properties: { party: { type: "array" } } } };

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
