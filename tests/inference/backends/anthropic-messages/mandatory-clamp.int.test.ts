// A model whose reasoning is mandatory cannot be told off, so a side-generation call that asks for no reasoning is
// clamped up to the lowest effort. The turn names the effort it clamped to, so on the Messages wire, which spells no
// `minimal`, the clamp lands on the lowest word the wire does spell, and that word is what rides.
// @subject packages/inference/src/plan/reasoning.ts
import { WARNING_CODE } from "@orb/contracts/inference";
import { toChatRequest } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { chatCapability, driveRouteTurn, modelForWire } from "../../conformance/runtime.fixtures.ts";
import { wireConnection } from "../../roles/runtime.fixtures.ts";

const MANDATORY = chatCapability({
  reasoning: { mode: "adaptive", enabled: true, mandatory: true, effortLevels: ["minimal", "low", "medium", "high"] },
});

async function sideGenTurn(): Promise<{
  readonly effortSent: unknown;
  readonly clamps: readonly { readonly message: string; readonly appliedEffort: unknown }[];
}> {
  const observed = await driveRouteTurn(
    { wire: "anthropic-messages", api: "anthropic-messages" },
    { deltas: ["ok"], stop: "end_turn", tokensIn: 5, tokensOut: 1 },
    async (root, chatId) => {
      const connection = await wireConnection(root, {
        task: "chat",
        providerId: "anthropic",
        model: modelForWire("anthropic-messages"),
        api: "anthropic-messages",
        capability: MANDATORY,
      });
      return toChatRequest({
        connection,
        params: {},
        posture: "side-gen",
        systemPrompt: { static: "You summarize.", dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: "Summarize." }] }],
        chatId,
        signal: new AbortController().signal,
      });
    },
  );
  const body = observed.sent[0]?.body ?? {};
  const outputConfig: unknown = body["output_config"];
  return {
    effortSent: typeof outputConfig === "object" && outputConfig !== null && "effort" in outputConfig ? outputConfig.effort : undefined,
    clamps: observed.turn.events.flatMap((event) =>
      event.kind === "warning" && event.code === WARNING_CODE.reasoningMandatoryClamp
        ? [{ message: event.message, appliedEffort: "appliedEffort" in event ? event.appliedEffort : undefined }]
        : [],
    ),
  };
}

test("a side-generation turn on a mandatory model sends the lowest effort the Messages wire spells, and the clamp names that effort", async () => {
  const turn = await sideGenTurn();
  expect(turn.effortSent).toBe("low");
  expect(turn.clamps).toEqual([
    { message: 'reasoning is mandatory on this model: clamped effort "none" up to the lowest supported "low"', appliedEffort: "low" },
  ]);
});
