// @subject packages/server/src/domain/tool-use/contract/results.ts
// The agent's tools sit outside every driver shelf by type: a chat turn's or a rule's lookup reads `shelves`, whose
// entry type cannot hold an agent entry, so no driver-scoped resolve can return one and none needs to refuse one. The
// agent's two areas are separate maps whose entries need their own area's context, so a workspace tool cannot sit in
// the chat area, and a chat-area set cannot run under a workspace context or the reverse.
import { expectTypeOf, test } from "vitest";
import type { AgentToolExecutionContext } from "#server/domain/tool-use/contract/params.ts";
import type { AgentRegisteredTool, AgentToolSet, ShelfRegisteredTool, ToolRegistry, ToolRegistryKey } from "#server/domain/tool-use/contract/results.ts";

declare const registry: ToolRegistry;
declare const key: ToolRegistryKey;
declare const workspaceEntry: AgentRegisteredTool<"workspace">;
declare const chatEntry: AgentRegisteredTool<"chat">;
declare const shelfEntry: ShelfRegisteredTool;
declare const runChatSet: (set: AgentToolSet<"chat">) => void;
declare const workspaceSet: AgentToolSet<"workspace">;
declare const runInWorkspace: (entry: AgentRegisteredTool<"workspace">, exec: AgentToolExecutionContext<"workspace">) => void;
declare const chatExec: AgentToolExecutionContext<"chat">;

test("a driver shelf holds only first-party and contributor entries, and each agent area only its own entries", () => {
  expectTypeOf(registry.shelves.get(key)).toEqualTypeOf<ShelfRegisteredTool | undefined>();
  expectTypeOf(registry.agent.workspace.get("bash")).toEqualTypeOf<AgentRegisteredTool<"workspace"> | undefined>();
  expectTypeOf(registry.agent.chat.get("lookup")).toEqualTypeOf<AgentRegisteredTool<"chat"> | undefined>();
  // @ts-expect-error an agent's tool cannot be placed on a driver shelf
  registry.shelves.set(key, workspaceEntry);
  // @ts-expect-error a driver shelf entry cannot be placed among the agent's tools
  registry.agent.workspace.set("bash", shelfEntry);
  // @ts-expect-error a workspace tool cannot be placed in the chat area
  registry.agent.chat.set("bash", workspaceEntry);
  // @ts-expect-error a chat-area tool cannot be placed in the workspace area
  registry.agent.workspace.set("lookup", chatEntry);
});

test("a set runs only under its own area's context", () => {
  expectTypeOf(chatExec.area).toEqualTypeOf<"chat">();
  // @ts-expect-error a workspace set is not a chat-area set
  runChatSet(workspaceSet);
  // @ts-expect-error a workspace tool cannot run under a chat-area context
  runInWorkspace(workspaceEntry, chatExec);
});
