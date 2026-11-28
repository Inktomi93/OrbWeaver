// A saved schema's version, which every content update raises and every run pins, is shown where the host meets the schema: the
// Setup tab's schema row names the version a stage is on, and the schema editor opened over the row states it. An edited schema
// reads its new version in both.
// @subject packages/client/src/features/refinery/components/refinery-context-tabs.tsx
// @subject packages/client/src/features/refinery/components/schema-editor-dialog.tsx

import { REFINERY_SCHEMA_STAGES } from "@orb/contracts/refinery";
import { createTimeLib, MS_PER_DAY, UTC_TIME_ZONE } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { savedSchemaLine, schemaVersionText } from "#client/features/refinery/lib/schema-line.ts";
import { SETUP_SCHEMA_ROWS, setupDoorName } from "#client/features/refinery/lib/setup-door-names.ts";
import { CREATED_STAMP_LEAD, SAVED_STAMP_LEAD } from "#client/lib/stamp-copy.ts";
import { SCORE_MAX, SCORE_MIN } from "#contracts/refinery/core.ts";
import type { SetupTabStory } from "./_setup-tab-stories.tsx";

// The client timeLib reads browser storage this Node side lacks; the kit formatter it wraps renders in the CT's UTC zone.
const VIEWER_TIME = createTimeLib({ timeZone: UTC_TIME_ZONE });

const STORY = "tests/client/features/refinery/components/_setup-tab-stories/SetupTabStory";
const READS = ["settings.getUserSettings", "sessions.me", "refinery.getSession", "refinery.listSchemas", "refinery.schemaPlan"] as const;
const [SCORE_STAGE] = REFINERY_SCHEMA_STAGES;
const SCHEMA_NAME = "mood_scorer";
const SCORE_SCHEMA = {
  type: "object",
  properties: { overallScore: { type: "integer", minimum: SCORE_MIN, maximum: SCORE_MAX } },
  required: ["overallScore"],
};
const REVISED_SCHEMA = {
  type: "object",
  properties: { overallScore: SCORE_SCHEMA.properties.overallScore, mood: { type: "string" } },
  required: ["overallScore"],
};

test("a stage on an edited schema names the schema's new version in the Setup row and in the editor", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const character = (await caller.character.list({})).items[0];
  if (character === undefined) {
    throw new Error("The corpus must contain a character");
  }
  const session = await caller.refinery.startSession({ characterId: character.id });
  const created = await caller.refinery.createSchema({ name: SCHEMA_NAME, description: "", stage: SCORE_STAGE, schema: SCORE_SCHEMA });
  // Saved three days apart, so the editor has a beginning to put in front of the last save.
  root.clock.advance(MS_PER_DAY * 3);
  const edited = await caller.refinery.updateSchema({ schemaId: created.id, patch: { schema: REVISED_SCHEMA } });
  expect(edited.version).toBeGreaterThan(created.version);
  const config = (await caller.refinery.getSession({ sessionId: session.id })).stageConfig;
  await caller.refinery.updateSession({ sessionId: session.id, patch: { stageConfig: { ...config, score: { kind: "custom", schemaId: created.id } } } });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof SetupTabStory>(STORY, { characterId: character.id, sessionId: session.id });

  await expect(page.getByText(savedSchemaLine(SCHEMA_NAME, edited.version), { exact: true })).toBeVisible();
  await expect(page.getByText(savedSchemaLine(SCHEMA_NAME, created.version), { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: setupDoorName("Edit", SETUP_SCHEMA_ROWS.score), exact: true }).click();
  await expect(page.getByRole("dialog").getByText(schemaVersionText(edited.version), { exact: true })).toBeVisible();
  await expect(
    page
      .getByRole("dialog")
      .getByText(
        `${CREATED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(edited.createdAt)} · ${SAVED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(edited.updatedAt)}`,
        { exact: true },
      ),
  ).toBeVisible();
});
