// @subject packages/server/src/domain/connection/persistence/bindings.ts
// A non-vector bind runs outside the owner's write queue, so two first binds of one task interleave: each reads no
// binding, and each inserts. The per-arm unique index holds one row per actor and task, so the upsert's conflict arm
// re-points the row the first insert left; both calls answer and the task holds one binding, on the later write.
import { modelIdSchema, OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

const CONNECTION_INPUT = {
  providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
  credentialId: null,
  baseUrl: null,
  model: modelIdSchema.parse("openai/gpt-6-luna"),
};

test("two first binds of one task at once both answer and leave one binding", async ({ ownerCaller }) => {
  const first = await ownerCaller.connection.create({ ...CONNECTION_INPUT, label: "First" });
  const second = await ownerCaller.connection.create({ ...CONNECTION_INPUT, label: "Second" });

  const settled = await Promise.allSettled([
    ownerCaller.connection.setBinding({ task: "chat", connectionId: first.id }),
    ownerCaller.connection.setBinding({ task: "chat", connectionId: second.id }),
  ]);

  expect(settled.map((outcome) => outcome.status)).toEqual(["fulfilled", "fulfilled"]);
  const chatBindings = (await ownerCaller.connection.listBindings()).flatMap(({ binding }) => (binding?.task === "chat" ? [binding] : []));
  expect(chatBindings).toHaveLength(1);
  // Positive control: the binding names one of the two rows the calls bound, never a third.
  expect([first.id, second.id]).toContain(chatBindings[0]?.connectionId);
});
