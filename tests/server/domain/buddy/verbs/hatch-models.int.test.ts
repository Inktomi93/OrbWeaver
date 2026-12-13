// `buddy.hatchModels` is what the hatch form offers (D362): the caller's own connections whose model can serve the buddy
// role, judged by the hatch's own judge, so the picker offers exactly what the hatch accepts. A row that serves the role
// but refuses background work is listed for the picker to say why; a model without tool calls and another user's row are
// never listed, the read leaves no footprint, and it refuses while the instance switch is off.
// @subject packages/server/src/domain/buddy/verbs/hatch.ts

import { BUDDY_TASK, CONNECTION_OP_CODES, CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { UserConnectionId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, createServerHarness } from "@orb/testkit/node/composed";
import { vi } from "vitest";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

// A generation row of the caller's own, with or without tool calls and background work; `uncarried` declares a route
// that carries no offered tools beside a model that calls them.
async function generationRow(
  caller: Caller,
  options: { readonly tools: boolean; readonly allowBackground: boolean; readonly uncarried?: boolean },
): Promise<UserConnectionId> {
  const row = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: options.allowBackground,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, ...(options.tools ? { tools: { parallel: false } } : {}) },
      server: { detectServer: false },
      ...(options.uncarried === true
        ? { routes: [{ route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { toolCarriage: "none" } }] }
        : {}),
    },
  });
  return row.id;
}

// The buddy's model calls are its tool loop, so a model that calls tools on a route that carries none cannot run one:
// every buddy call refuses it by name before it dials.
test("a buddy call on a model whose route carries no offered tools is refused by name", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await generationRow(caller, { tools: true, allowBackground: true }) });
  const uncarried = await generationRow(caller, { tools: true, allowBackground: true, uncarried: true });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: uncarried });
  await expect(caller.buddy.chat({ text: "Hello." })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.modelNoTools } });
});

test("the hatch offers the caller's own models that make tool calls, one that refuses background work included, and the hatch takes the one it offers", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const neighbour = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  const tooled = await generationRow(caller, { tools: true, allowBackground: true });
  const foreground = await generationRow(caller, { tools: true, allowBackground: false });
  const talker = await generationRow(caller, { tools: false, allowBackground: true });
  const foreign = await generationRow(await root.internalCallerFor(neighbour.id), { tools: true, allowBackground: true });

  const offered = await caller.buddy.hatchModels();
  expect(offered.toSorted()).toStrictEqual([tooled, foreground].toSorted());
  expect(offered).not.toContain(talker);
  expect(offered).not.toContain(foreign);
  // The read judges without writing: no buddy until the hatch, and so no buddy role to hold a binding.
  expect(await caller.buddy.status()).toMatchObject({ hatched: false });
  expect((await caller.connection.listBindings()).map((view) => view.task)).not.toContain(BUDDY_TASK);

  // The hatch agrees with the offer: the unlisted model is refused for the role, the offered one hatches.
  await expect(caller.buddy.hatch({ grants: [], connectionId: talker })).rejects.toMatchObject({ cause: { code: CONNECTION_OP_CODES.taskUnservable } });
  await expect(caller.buddy.hatch({ grants: [], connectionId: foreground })).rejects.toMatchObject({ cause: { code: CONNECTION_OP_CODES.backgroundRefused } });
  await caller.buddy.hatch({ grants: [], connectionId: tooled });
  expect(await caller.buddy.status()).toMatchObject({ hatched: true });
  // Positive control for the binding read above: the hatch's bind shows there.
  expect((await caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK)).toMatchObject({ binding: { connectionId: tooled } });
  // A hatched buddy's form offers the same models, for a hatch that keeps the buddy it finds.
  expect((await caller.buddy.hatchModels()).toSorted()).toStrictEqual([tooled, foreground].toSorted());
});

test("a user with no model that makes tool calls is offered none", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  expect(await caller.buddy.hatchModels()).toStrictEqual([]);
  await generationRow(caller, { tools: false, allowBackground: true });
  expect(await caller.buddy.hatchModels()).toStrictEqual([]);
  // Positive control: a model that makes tool calls is offered.
  const tooled = await generationRow(caller, { tools: true, allowBackground: true });
  expect(await caller.buddy.hatchModels()).toStrictEqual([tooled]);
});

test("the hatch offers nothing while the instance switch is off", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  const tooled = await generationRow(caller, { tools: true, allowBackground: true });
  const owner = await root.internalCallerFor(root.ownerId);
  await owner.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  await expect(caller.buddy.hatchModels()).rejects.toMatchObject({ code: "BAD_REQUEST", cause: { code: BUDDY_OP_CODES.disabled } });
  // Positive control: switched back on, the same caller is offered its model.
  await owner.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  expect(await caller.buddy.hatchModels()).toStrictEqual([tooled]);
});

test("a judge that fails for a reason other than a refusal fails the read, never hiding the row", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await generationRow(caller, { tools: true, allowBackground: true });
  // A failure the picker has no category for is not a row to drop: the read reports it.
  vi.spyOn(root.services.connection, "judgeBuddyModel").mockRejectedValueOnce(new Error("the judge broke"));
  await expect(caller.buddy.hatchModels()).rejects.toThrow("the judge broke");
});
