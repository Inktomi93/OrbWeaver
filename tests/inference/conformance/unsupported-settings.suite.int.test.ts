// @subject packages/inference/src/plan/request.ts
// @subject packages/inference/src/backends/agent-sdk/translate.ts

import type { ChatApi, Wire } from "@orb/contracts/inference";
import { WARNING_CODE, WIRE } from "@orb/contracts/inference";
import type { ChatTool } from "@orb/inference";
import type { JsonObject } from "@orb/kit/json";
import { jsonObjectSchema } from "@orb/kit/json";
import { toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { PROVIDER_CAPABILITY_EVENT, PROVIDER_SAMPLING_EVENT } from "#inference/backends/http/provider-log.ts";
import { SDK_SETTING_KNOB } from "#inference/backends/language-model/result.ts";
import { wireConnection } from "../roles/runtime.fixtures.ts";
import type { ChatScript } from "./runtime.fixtures.ts";
import { CONFORMANCE_CHAT_ROUTES, cellTest, chatCapability, conformanceRoot, driveChat, warningCodesOf } from "./runtime.fixtures.ts";

const KNOB = "temperature";

/** Where a stated temperature of 0.9 ends on each api: in the body, or dropped by name. A `Record` over the apis, so an api
 *  joining the roster fails `tsc` here until it states its outcome. The Messages api withholds temperature while the
 *  default adaptive effort has thinking on, and the agent-sdk runtime takes no sampler ranges at all. */
const TEMPERATURE_OUTCOME: Readonly<Record<ChatApi, { readonly sent: boolean; readonly announced: boolean }>> = {
  "chat-completions": { sent: true, announced: false },
  responses: { sent: true, announced: false },
  "anthropic-messages": { sent: false, announced: true },
  "google-generative-ai": { sent: true, announced: false },
  "agent-sdk": { sent: false, announced: true },
};

function scriptFor(wire: Wire): ChatScript {
  return { deltas: ["ok"], stop: wire === WIRE.anthropicMessages ? "end_turn" : "stop", tokensIn: 3, tokensOut: 2 };
}

/** A value inside each range below for every sampler an SDK call option carries but `temperature`, which its own cell
 *  above drives: the Anthropic SDK drops `topP` beside a stated temperature, which the Messages cell below pins. */
const EVERY_SDK_SAMPLER = { topP: 0.5, topK: 10, frequencyPenalty: 0.1, presencePenalty: 0.1, seed: 7, stop: ["END"] };
const SDK_SAMPLERS = Object.values(SDK_SETTING_KNOB).filter((knob) => knob !== null && knob !== KNOB);

for (const route of CONFORMANCE_CHAT_ROUTES) {
  const { wire } = route;
  if (wire !== WIRE.agentSdk) {
    cellTest(
      route,
      "chat",
      "every sampler the SDK call options model is carried or dropped by the plan, never handed to an SDK that warns it off",
      async () => {
        // The plan's option sets copy each AI SDK converter's sampler support; an SDK bump that starts warning one off
        // surfaces here as an SDK warning instead of the plan's own drop. Reasoning is off so no thinking interlock
        // withholds a sampler.
        const { events } = await driveChat(route, {
          script: scriptFor(wire),
          capability: chatCapability({
            sampling: {
              temperature: { min: 0, max: 2 },
              topP: { min: 0, max: 1 },
              topK: { min: 0, max: 100 },
              frequencyPenalty: { min: -2, max: 2 },
              presencePenalty: { min: -2, max: 2 },
              seed: true,
              stop: true,
            },
          }),
          params: { ...EVERY_SDK_SAMPLER, effort: "none" },
        });
        const warnedBy = (code: string): unknown[] => events.flatMap((event) => (event.kind === "warning" && event.code === code ? [event.knob] : []));
        expect(warnedBy(WARNING_CODE.sdkUnsupportedSetting), `the SDK warned a sampler off on the ${route.api} api`).toEqual([]);
        // The control: the scan saw every sampler the SDK models stated.
        expect(Object.keys(EVERY_SDK_SAMPLER).toSorted()).toEqual([...SDK_SAMPLERS].toSorted());
      },
    );
  }

  if (wire === WIRE.anthropicMessages) {
    cellTest(route, "chat", "topP stated beside temperature is withheld by the funnel and named, not left for the SDK to drop", async () => {
      // `@ai-sdk/anthropic` ignores `topP` when `temperature` is set on a Claude id. Reasoning is off so no thinking
      // refusal withholds `temperature` first, and the capability states both samplers, so only the pair the Claude id
      // carries (`generation.exclusiveSamplers`) can withhold.
      const { events, captured } = await driveChat(route, {
        script: scriptFor(wire),
        capability: chatCapability({ sampling: { temperature: { min: 0, max: 2 }, topP: { min: 0, max: 1 } } }),
        params: { temperature: 0.9, topP: 0.5, effort: "none" },
      });
      const warnedBy = (code: string): unknown[] => events.flatMap((event) => (event.kind === "warning" && event.code === code ? [event.knob] : []));
      expect(warnedBy(WARNING_CODE.samplingKnobConflict), "the funnel named the withheld sampler").toEqual(["topP"]);
      expect(warnedBy(WARNING_CODE.sdkUnsupportedSetting), "the SDK had nothing left to drop").toEqual([]);
      expect(captured.length, "the turn reached the send boundary").toBeGreaterThan(0);
      for (const body of captured) {
        const sent = JSON.stringify(body);
        expect(sent, "temperature is the sampler that rides").toContain(`"${KNOB}"`);
        expect(sent, "the withheld topP was still on the wire").not.toContain('"top_p"');
      }
    });
  }

  cellTest(route, "chat", "a knob the capability does not expose is dropped with a warning AND never sent (D41)", async () => {
    const { events, captured, turn } = await driveChat(route, {
      script: scriptFor(wire),
      // An empty `sampling` axis is "this model exposes no sampler ranges at all" — the funnel's
      // `resolveNumeric` has nothing to clamp against and must drop, loudly.
      capability: chatCapability({ sampling: {} }),
      params: { temperature: 0.9 },
    });

    const codes = warningCodesOf(events);
    expect(codes, "the drop was announced").toContain(WARNING_CODE.samplingKnobDropped);
    for (const code of codes) {
      expect(Object.values(WARNING_CODE), "every emitted warning code is inside the closed vocabulary").toContain(code);
    }
    const dropped = events.find((event) => event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped);
    expect(dropped, "the warning names WHICH knob was dropped — a bare code is not a receipt").toMatchObject({ knob: KNOB });
    // The turn's own record must carry the warning too, not only the live callback: the callback is the room,
    // the events array is what a caller with no bus reads.
    expect(warningCodesOf(turn.events), "the record carries the warning as well as the stream").toContain(WARNING_CODE.samplingKnobDropped);

    // …and it never left. `captured` is every send-boundary body this turn produced.
    expect(captured.length, "the turn reached the send boundary at least once").toBeGreaterThan(0);
    for (const body of captured) {
      expect(JSON.stringify(body), `the dropped "${KNOB}" was still on the wire`).not.toContain(`"${KNOB}"`);
    }
  });

  cellTest(route, "chat", "a knob the capability DOES expose ends where its api puts it: sent, or announced as dropped (D41)", async () => {
    // The positive control for the arm above: a wire that dropped EVERY knob would pass the degrade pin while
    // broken in the opposite direction. Each api owes one stated outcome, so a wire that sends nothing and says
    // nothing, or drops what it can spell, fails here.
    const { events, captured } = await driveChat(route, {
      script: scriptFor(wire),
      capability: chatCapability({ sampling: { temperature: { min: 0, max: 2 } } }),
      params: { temperature: 0.9 },
    });
    const sent = captured.some((body) => JSON.stringify(body).includes(`"${KNOB}"`));
    // Either dropper may announce it: the funnel (`sampling_knob_dropped`) or the provider SDK after it
    // (`sdk_unsupported_setting`, e.g. Anthropic refusing `temperature` while thinking is on, which the
    // default adaptive effort turns on here). Both name the knob, and both keep it out of the applied record.
    const announced = events.some(
      (event) =>
        event.kind === "warning" &&
        (event.code === WARNING_CODE.samplingKnobDropped || event.code === WARNING_CODE.sdkUnsupportedSetting) &&
        event.knob === KNOB,
    );
    expect({ sent, announced }, `"${KNOB}" on the ${route.api} api`).toEqual(TEMPERATURE_OUTCOME[route.api]);
  });

  cellTest(route, "chat", "an authored chain of thought that no continue row can carry is announced as dropped and never sent", async () => {
    // The seed's D41: it rides ONLY a stamped continue row, and this fixture's history is one user turn — so
    // every wire owes the same loud drop here. The honoring route (a stamped row) is pinned by
    // tests/server/domain/chat/verbs/turn-teaching.suite.int.test.ts, which reads the seed on the wire bytes.
    const { events, captured, turn } = await driveChat(route, {
      script: scriptFor(wire),
      prefillReasoning: "SEED the user wants one line; keep it short.",
    });
    expect(warningCodesOf(events), "the drop was announced").toContain(WARNING_CODE.prefillReasoningDropped);
    expect(warningCodesOf(turn.events), "the record carries the warning as well as the stream").toContain(WARNING_CODE.prefillReasoningDropped);
    for (const body of captured) {
      expect(JSON.stringify(body), "the dropped seed was still on the wire").not.toContain("SEED the user wants one line");
    }
  });
}

test("an undeclared saved subscription resolves with no sampler range on the production path (D41)", async () => {
  await using root = await conformanceRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: "claude-sub", model: "claude-opus-5-5" });
  expect(connection.capability.kind).toBe("generation");
  if (connection.capability.kind !== "generation") {
    throw new Error("the production chat resolve returned a non-generation model");
  }
  expect(Object.keys(connection.capability.generation.sampling)).toEqual([]);
});

test("a user-widened sampler axis on the agent-sdk wire is ANNOUNCED, never silently discarded (D41)", async () => {
  const { events, captured } = await driveChat("agent-sdk", {
    script: scriptFor(WIRE.agentSdk),
    capability: chatCapability({ sampling: { temperature: { min: 0, max: 2 }, topP: { min: 0, max: 1 } } }),
    params: { temperature: 0.9, topP: 0.5 },
  });
  const dropped = events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped ? [event.knob] : []));
  expect(dropped, "both widened knobs were announced by name").toEqual(expect.arrayContaining(["temperature", "topP"]));
  // The other half of the same law: announcing a drop is only honest if the knob really did not go out.
  for (const body of captured) {
    expect(JSON.stringify(body), "an announced-dropped knob was still on the wire").not.toContain(`"${KNOB}"`);
  }
});

const SCENE_TOOL: ChatTool = {
  type: "function",
  name: "record_scene",
  description: "Record the scene state.",
  inputSchema: present(toolInputOf({ type: "object", properties: { mood: { type: "string" } }, required: ["mood"] })),
};

test("a preset's parallelToolCalls is ANNOUNCED as dropped on an agent-sdk turn that carries tools", async () => {
  const { events } = await driveChat("agent-sdk", {
    script: scriptFor(WIRE.agentSdk),
    params: { advanced: { parallelToolCalls: true } },
    terminalTools: [SCENE_TOOL],
  });
  const dropped = events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped ? [event.knob] : []));
  expect(dropped).toContain("parallelToolCalls");
});

test("with no tools on the turn, parallelToolCalls is not announced on the agent-sdk wire", async () => {
  const { events } = await driveChat("agent-sdk", { script: scriptFor(WIRE.agentSdk), params: { advanced: { parallelToolCalls: true } } });
  const dropped = events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.samplingKnobDropped ? [event.knob] : []));
  expect(dropped).not.toContain("parallelToolCalls");
});

/** The last `provider.*` line of this event the root ring holds, fields parsed off the JSON line. */
function lastReceipt(lines: readonly string[], event: string): JsonObject {
  const matching = lines.filter((line) => line.includes(`"event":"${event}"`));
  const last = matching.at(-1);
  if (last === undefined) {
    throw new Error(`no ${event} line in the root ring (${lines.length} lines captured)`);
  }
  return jsonObjectSchema.parse(JSON.parse(last));
}

// Every turn runner emits the pair post-turn through `emitTurnReceipts`; the agent-sdk wire joined the canon
// when the exemption sentence in `result.ts` proved false (its generation resolves through the same funnel
// and its translator's second gate is exactly what the sampling line reports). Without this pin the wire
// silently regresses to capability-only — an operator reading claude-sub turns would see no knob story.
test("an agent-sdk turn emits the same receipt pair as the hosted wires, with its second-gate drops on the sampling line", async () => {
  const { receipts } = await driveChat("agent-sdk", {
    script: scriptFor(WIRE.agentSdk),
    capability: chatCapability({ sampling: { temperature: { min: 0, max: 2 } } }),
    params: { temperature: 0.9 },
  });
  const sampling = lastReceipt(receipts, PROVIDER_SAMPLING_EVENT);
  expect(sampling["dropped"], "the runtime-ignored knob is listed by name on the receipt").toEqual(
    expect.arrayContaining([expect.objectContaining({ knob: KNOB })]),
  );
  expect(sampling, "a knob the runtime ignores is never claimed as applied").not.toHaveProperty(["applied", KNOB]);
  expect(sampling["requested"], "the receipt preserves the user's intent verbatim").toMatchObject({ [KNOB]: 0.9 });
  const capability = lastReceipt(receipts, PROVIDER_CAPABILITY_EVENT);
  expect(capability["api"], "the capability line names the wire's api").toBe("agent-sdk");
});
