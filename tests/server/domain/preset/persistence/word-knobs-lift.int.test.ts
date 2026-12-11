// @subject packages/server/src/domain/preset/persistence/queries.ts
// @subject packages/contracts/src/preset/index.ts
// A preset row stored before the Word lists library (config v9) holds its banned phrases and word bias in the retired
// knobs. Read through the preset verb, it carries them as inline extras (D358), and saving that read back writes them as
// extras through the strict write door, so no stored phrase is lost on the way to v10.
import { DEFAULT_PROMPT_CONFIG, PROMPT_CONFIG_SCHEMA_VERSION } from "@orb/contracts/preset";
import { WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import { presets } from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";

const V9 = 9;

const storedSchema = z.object({ schemaVersion: z.number(), params: z.record(z.string(), z.unknown()) });

test("a v9 preset's banned phrases and word bias read as extras, and saving the read writes them as v10 extras", async ({ harness }) => {
  const userId = harness.ownerId;
  const created = await harness.services.preset.create({ userId, name: "Old", kind: "chat", config: DEFAULT_PROMPT_CONFIG });
  const v9 = { ...DEFAULT_PROMPT_CONFIG, schemaVersion: V9, params: { temperature: 0.9, bannedStrings: ["shivers"], logitBias: { hello: 4 } } };
  await harness.db
    .update(presets)
    // The row states its version beside the blob; the read lifts from the column.
    .set({ config: sql`${JSON.stringify(v9)}`, schemaVersion: V9 })
    .where(eq(presets.id, created.id));
  const extras = [
    { phrase: "hello", effect: 4 },
    { phrase: "shivers", effect: WORD_EFFECT_BAN },
  ];

  const read = await harness.services.preset.get({ userId, id: created.id });
  expect(read.config.params).toStrictEqual({ temperature: 0.9, wordExtras: extras });

  await harness.services.preset.update({ userId, id: created.id, config: read.config });
  const [row] = await harness.db
    .select({ text: sql<string>`${presets.config}` })
    .from(presets)
    .where(eq(presets.id, created.id));
  const stored = storedSchema.parse(JSON.parse(row?.text ?? "null"));
  expect(stored.schemaVersion).toBe(PROMPT_CONFIG_SCHEMA_VERSION);
  expect(stored.params).toStrictEqual({ temperature: 0.9, wordExtras: extras });
});
