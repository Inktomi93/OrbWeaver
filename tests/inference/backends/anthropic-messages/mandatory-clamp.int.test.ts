// A model whose reasoning is mandatory cannot be told off, so a side-generation call that asks for no reasoning is
// clamped up to the lowest effort. The turn names the effort it clamped to, so on the Messages wire, which spells no
// `minimal`, the clamp lands on the lowest word the wire does spell, and that word is what rides. On any other wire the
// model's own lowest level rides, whatever order its list reports the levels in.
// @subject packages/inference/src/plan/reasoning.ts
import type { EffortLevel } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import { toChatRequest } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoute } from "../../conformance/runtime.fixtures.ts";
import { chatCapability, driveRouteTurn, modelForWire } from "../../conformance/runtime.fixtures.ts";
import { wireConnection } from "../../roles/runtime.fixtures.ts";

function mandatoryModel(effortLevels: readonly EffortLevel[]): ReturnType<typeof chatCapability> {
  return chatCapability({ reasoning: { mode: "adaptive", enabled: true, mandatory: true, effortLevels: [...effortLevels] } });
}

interface Arm {
  readonly route: ChatRoute;
  readonly providerId: string;
  /** Where the route's body carries the effort it sends. */
  readonly effortOf: (body: Record<string, unknown>) => unknown;
}

const MESSAGES: Arm = {
  route: { wire: WIRE.anthropicMessages, api: "anthropic-messages" },
  providerId: "anthropic",
  effortOf: (body) => {
    const outputConfig: unknown = body["output_config"];
    return typeof outputConfig === "object" && outputConfig !== null && "effort" in outputConfig ? outputConfig.effort : undefined;
  },
};

const CHAT_COMPLETIONS: Arm = {
  route: { wire: WIRE.openaiCompat, api: "chat-completions" },
  providerId: OPENAI_PROVIDER_ID,
  effortOf: (body) => body["reasoning_effort"],
};

async function sideGenTurn(
  arm: Arm,
  effortLevels: readonly EffortLevel[],
): Promise<{
  readonly effortSent: unknown;
  readonly clamps: readonly { readonly message: string; readonly appliedEffort: unknown }[];
}> {
  const script = { deltas: ["ok"], stop: arm.route.wire === WIRE.anthropicMessages ? "end_turn" : "stop", tokensIn: 5, tokensOut: 1 };
  const observed = await driveRouteTurn(arm.route, script, async (root, chatId) => {
    const connection = await wireConnection(root, {
      task: "chat",
      providerId: arm.providerId,
      model: modelForWire(arm.route.wire),
      api: arm.route.api,
      capability: mandatoryModel(effortLevels),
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
  });
  return {
    effortSent: arm.effortOf(observed.sent[0]?.body ?? {}),
    clamps: observed.turn.events.flatMap((event) =>
      event.kind === "warning" && event.code === WARNING_CODE.reasoningMandatoryClamp
        ? [{ message: event.message, appliedEffort: "appliedEffort" in event ? event.appliedEffort : undefined }]
        : [],
    ),
  };
}

function clampTo(effort: EffortLevel): { readonly message: string; readonly appliedEffort: EffortLevel }[] {
  return [{ message: `reasoning is mandatory on this model: clamped effort "none" up to the lowest supported "${effort}"`, appliedEffort: effort }];
}

test("a side-generation turn on a mandatory model sends the lowest effort the Messages wire spells, and the clamp names that effort", async () => {
  const turn = await sideGenTurn(MESSAGES, ["minimal", "low", "medium", "high"]);
  expect(turn.effortSent).toBe("low");
  expect(turn.clamps).toEqual(clampTo("low"));
});

test("a mandatory model that lists its levels highest first clamps to the lowest by severity, not by position, past the level the wire does not spell", async () => {
  const levels = ["high", "minimal", "low"] as const;
  // The Messages wire spells no `minimal`: the lowest it does spell is `low`, though `high` is listed first.
  const messages = await sideGenTurn(MESSAGES, levels);
  expect(messages.effortSent).toBe("low");
  expect(messages.clamps).toEqual(clampTo("low"));
  // Control: a chat-completions route spells every level, so the model's own lowest rides there.
  const chat = await sideGenTurn(CHAT_COMPLETIONS, levels);
  expect(chat.effortSent).toBe("minimal");
  expect(chat.clamps).toEqual(clampTo("minimal"));
});
