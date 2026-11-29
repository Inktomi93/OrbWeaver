// @subject packages/server/src/domain/tool-use/contract/results.ts
// The agent loop's tools sit outside every driver shelf by type: a chat turn's or a rule's lookup reads `shelves`,
// whose entry type cannot hold an agent entry, so no driver-scoped resolve can return one and none needs to refuse one.
import { expectTypeOf, test } from "vitest";
import type { AgentRegisteredTool, ShelfRegisteredTool, ToolRegistry, ToolRegistryKey } from "#server/domain/tool-use/contract/results.ts";

declare const registry: ToolRegistry;
declare const key: ToolRegistryKey;
declare const agentEntry: AgentRegisteredTool;
declare const shelfEntry: ShelfRegisteredTool;

test("a driver shelf holds only first-party and contributor entries, and the agent map only agent entries", () => {
  expectTypeOf(registry.shelves.get(key)).toEqualTypeOf<ShelfRegisteredTool | undefined>();
  expectTypeOf(registry.agent.get("bash")).toEqualTypeOf<AgentRegisteredTool | undefined>();
  // @ts-expect-error an agent loop's tool cannot be placed on a driver shelf
  registry.shelves.set(key, agentEntry);
  // @ts-expect-error a driver shelf entry cannot be placed among the agent loop's tools
  registry.agent.set("bash", shelfEntry);
});
