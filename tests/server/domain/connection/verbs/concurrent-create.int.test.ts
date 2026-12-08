// @subject packages/server/src/domain/connection/verbs/connections.ts
// Creates for one provider and model that run at once each read the owner's labels before any insert lands, so each
// mints the same label. The owner-and-label unique index refuses the later inserts; the verb re-reads and mints
// past the rows that landed, so every create saves under a distinct label and none shows a database error.
import { modelIdSchema, OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

const CREATES = 5;
const BASE_LABEL = "OpenRouter · openai/gpt-6-luna";

const CONNECTION_INPUT = {
  providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
  credentialId: null,
  baseUrl: null,
  model: modelIdSchema.parse("openai/gpt-6-luna"),
};

test("concurrent creates for one provider and model each get a distinct label", async ({ ownerCaller }) => {
  const created = await Promise.all(Array.from({ length: CREATES }, () => ownerCaller.connection.create(CONNECTION_INPUT)));

  expect(created.map((row) => row.label).toSorted()).toEqual([BASE_LABEL, `${BASE_LABEL} (2)`, `${BASE_LABEL} (3)`, `${BASE_LABEL} (4)`, `${BASE_LABEL} (5)`]);
  expect((await ownerCaller.connection.list()).filter((row) => row.providerId === CONNECTION_INPUT.providerId)).toHaveLength(CREATES);
  // Positive control: a create after the burst lands past the labels it left, so the burst kept the suffix sequence whole.
  expect((await ownerCaller.connection.create(CONNECTION_INPUT)).label).toBe(`${BASE_LABEL} (6)`);
});

test("concurrent creates with one typed label each keep it with a suffix", async ({ ownerCaller }) => {
  const created = await Promise.all(Array.from({ length: 3 }, () => ownerCaller.connection.create({ ...CONNECTION_INPUT, label: "Work" })));

  expect(created.map((row) => row.label).toSorted()).toEqual(["Work", "Work (2)", "Work (3)"]);
});
