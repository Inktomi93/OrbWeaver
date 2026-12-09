// @subject packages/inference/src/capability/sources/curated/anthropic.ts
// The direct Claude ids that 400 a forced `tool_choice` resolve both forced choices as refused, so a turn that would
// force a tool (terminal declarations, or a structured payload whose only carrier is a tool) plans the offered fallback
// instead of a request the service rejects.
import type { ProviderId } from "@orb/contracts/inference";
import { providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { forcesToolRound, generationOf } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { composeTurn } from "#inference/plan/compose.ts";
import type { PlanRoute } from "../../plan/plan.fixtures.ts";
import { ANSWER_FORMAT, askOf, FORCED, LOOKUP_TOOL } from "../../plan/plan.fixtures.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const ANTHROPIC: ProviderId = providerIdSchema.parse("anthropic");
// Fable 5.2 answered 400 in the probe; the docs name Mythos 5.2 beside it, which the probe key cannot reach.
const REFUSING = ["claude-fable-5-2", "claude-mythos-5-2"] as const;
// Haiku 5.5 took the same forced choice in the same probe.
const HONOURING = "claude-haiku-5-5";
/** A terminal-tool round as the RPG rounds send it: terminal declarations under a required choice. */
const TERMINAL_ROUND = { tools: [LOOKUP_TOOL], toolChoice: FORCED, terminalToolsAttached: true } as const;
/** A structured turn whose payload may ride only a tool. */
const TOOL_VEHICLE = { formats: [ANSWER_FORMAT], withheld: ["response-format"] } as const;
const OFFLINE = { providerFetch: (): Promise<Response> => Promise.reject(new Error("no list in this case")) };

async function route(root: ServerTestHarness, model: string): Promise<PlanRoute & { readonly connection: Resolved<"chat"> }> {
  const connection = await wireConnection(root, { task: "chat", providerId: ANTHROPIC, model });
  return { connection, generation: generationOf(connection) };
}

test.for(REFUSING)("%s resolves both forced choices as refused and plans the documented fallback", async (model) => {
  await using root = await createRuntimeRoot(OFFLINE);
  const refusing = await route(root, model);
  expect(refusing.generation.tools).toMatchObject({ requiredChoice: false, namedChoice: false });

  // A terminal-tool round asks for a required call; it rides as `auto`, says so, and the round's caller is told it is
  // not forced.
  const terminal = composeTurn("anthropic-messages", refusing.connection, refusing.generation, askOf(refusing, TERMINAL_ROUND));
  expect(terminal).toMatchObject({ ok: true, structured: { toolChoice: { type: "auto" } } });
  expect(terminal.ok ? terminal.warnings : []).toContainEqual(expect.objectContaining({ code: WARNING_CODE.toolChoiceDowngraded }));
  expect(forcesToolRound(refusing.connection, [LOOKUP_TOOL], {})).toBe(false);

  // A structured payload with the response format withheld rides a tool: an offered one, never a forced one.
  const structured = composeTurn("anthropic-messages", refusing.connection, refusing.generation, askOf(refusing, TOOL_VEHICLE));
  expect(structured).toMatchObject({ ok: true, structured: { responseFormat: { vehicle: "offered-tool" } } });

  // Control: Haiku 5.5 keeps the forced choice and the forced-tool vehicle.
  const honouring = await route(root, HONOURING);
  const kept = composeTurn("anthropic-messages", honouring.connection, honouring.generation, askOf(honouring, TERMINAL_ROUND));
  expect(kept).toMatchObject({ ok: true, structured: { toolChoice: FORCED }, warnings: [] });
  expect(forcesToolRound(honouring.connection, [LOOKUP_TOOL], {})).toBe(true);
  const forced = composeTurn("anthropic-messages", honouring.connection, honouring.generation, askOf(honouring, TOOL_VEHICLE));
  expect(forced).toMatchObject({ ok: true, structured: { responseFormat: { vehicle: "forced-tool" } } });
});
