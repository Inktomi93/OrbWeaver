// The top-level body keys the user's own body settles, and whether it decides the chat-template kwargs. A computed field
// never lands over a key the user owns; a route that merges no extras lets only the transport's own lists settle a key.
// @subject packages/inference/src/plan/turns.ts

import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { userDecidesTemplateKwarg, userOwnedBodyKeys } from "#inference/plan/turns.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";

const KWARGS = "chat_template_kwargs";
const THINKING_SWITCH = "enable_thinking";

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;
type Extras = NonNullable<Parameters<typeof wireConnection<"chat">>[1]["extras"]>;
type Transport = NonNullable<Parameters<typeof wireConnection<"chat">>[1]["transport"]>;

function connect(
  root: Root,
  input: { readonly extras?: Extras; readonly transport?: Transport; readonly mergesExtras?: boolean },
): ReturnType<typeof wireConnection<"chat">> {
  return wireConnection(root, {
    task: "chat",
    providerId: VLLM_PROVIDER_ID,
    model: "owned-body-model",
    capability: generationCapability(),
    ...(input.extras === undefined ? {} : { extras: input.extras }),
    ...(input.transport === undefined ? {} : { transport: input.transport }),
    ...(input.mergesExtras === undefined ? {} : { declaredFeatures: { mergesExtras: input.mergesExtras } }),
  });
}

test("the user's body owns its extras, its include and exclude keys, and never a key the belt computes", async () => {
  await using root = await createRuntimeRoot();
  const connection = await connect(root, {
    extras: { ["probe_field"]: "x", model: "someone-else" },
    transport: { includeBody: { ["included_field"]: 1 }, excludeBody: ["excluded_field"] },
  });
  expect([...userOwnedBodyKeys(connection)].toSorted()).toEqual(["excluded_field", "included_field", "probe_field"]);
});

test("a route that merges no extras lets only the transport's own lists settle a key", async () => {
  await using root = await createRuntimeRoot();
  const connection = await connect(root, {
    extras: { ["probe_field"]: "x" },
    transport: { includeBody: { ["included_field"]: 1 }, excludeBody: ["excluded_field"] },
    mergesExtras: false,
  });
  expect(connection.features.mergesExtras).toBe(false);
  expect([...userOwnedBodyKeys(connection)].toSorted()).toEqual(["excluded_field", "included_field"]);
});

test("the user's body decides a template kwarg when it excludes the block, sets it to a non-object, or states the key", async () => {
  await using root = await createRuntimeRoot();
  const decides = async (input: Parameters<typeof connect>[1]): Promise<boolean> => userDecidesTemplateKwarg(await connect(root, input), THINKING_SWITCH);
  // Control: a body that says nothing about the kwargs leaves the switch to the belt.
  expect(await decides({})).toBe(false);
  expect(await decides({ extras: { [KWARGS]: { ["other_switch"]: true } } })).toBe(false);
  expect(await decides({ extras: { [KWARGS]: { [THINKING_SWITCH]: false } } })).toBe(true);
  // A kwargs value no switch can merge into is the user's whole word.
  expect(await decides({ extras: { [KWARGS]: "off" } })).toBe(true);
  expect(await decides({ transport: { excludeBody: [KWARGS] } })).toBe(true);
  // An excluded block is the user's word even beside kwargs that do not name the switch.
  expect(await decides({ extras: { [KWARGS]: { ["other_switch"]: true } }, transport: { excludeBody: [KWARGS] } })).toBe(true);
  // The include block wins over the extras one where both are set.
  expect(
    await decides({
      extras: { [KWARGS]: { [THINKING_SWITCH]: true } },
      transport: { includeBody: { [KWARGS]: { ["other_switch"]: true } } },
    }),
  ).toBe(false);
  // A route that merges no extras never reads the extras' kwargs.
  expect(await decides({ extras: { [KWARGS]: { [THINKING_SWITCH]: false } }, mergesExtras: false })).toBe(false);
});
