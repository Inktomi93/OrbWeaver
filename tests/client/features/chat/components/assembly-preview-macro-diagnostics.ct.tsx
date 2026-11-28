// @subject packages/client/src/features/chat/components/macro-diagnostics-detail.tsx
// A card whose `{{expr}}` spends the CEL budget renders that macro empty, and the host's Preview diagnostics say so: the
// card and its field, a plain label for what was refused, and the call's reason. The trace comes from a real previewAssembly read on a corpus root,
// and a card with nothing refused gets no section.

import { createCharacterSchema } from "@orb/contracts/character";
import { CEL_EVAL_ERROR_CODES } from "@orb/kit/cel";
import type { ChatId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { CHAT_PREVIEW_DIAGNOSTICS_LABEL } from "#client/features/chat/lib/chat-surface-names.ts";
import { CHARACTER_FACET_LABELS } from "#client/lib/character-facet-labels.ts";
import { MACRO_DIAGNOSTIC_SLOT, MACRO_SEVERITY_WORDS, macroDiagnosticLabel, macroLineWords } from "#client/lib/macro-diagnostic-names.ts";
import type { AssemblyPreviewTabStory } from "./_assembly-preview-stories.tsx";

const STORY = "tests/client/features/chat/components/_assembly-preview-stories/AssemblyPreviewTabStory";
const CARD_NAME = "Runaway Keeper";
const [, CEL_COST_EXCEEDED] = CEL_EVAL_ERROR_CODES;
// Cubic over a list of 200: more than one CEL meter, so the render refuses it.
const RUNAWAY = `{{expr::cel.bind(l, "${"a".repeat(200)}".split(""), l.map(a, l.map(b, l.map(c, a+b+c))).size())}}`;
const PROCEDURES = [
  "sessions.me",
  "settings.getUserSettings",
  "chat.getChat",
  "chat.listMessages",
  "chat.previewAssembly",
  "chat.getShapeTrace",
  "plugin.listMacros",
] as const;

/** The chat of one card whose description is `description`, started through the product verbs on `root`. */
async function startRoom(root: Awaited<ReturnType<typeof createCorpusHarness>>, description: string): Promise<ChatId> {
  const caller = await root.internalCallerFor(root.ownerId);
  const character = await caller.character.create({ input: createCharacterSchema.parse({ handle: "runaway-keeper", name: CARD_NAME, description }) });
  return (await caller.chat.startChat({ characterIds: [character.id], opening: "none" })).chat.id;
}

test("the diagnostics name the card and the refusal code of an expression that spent the CEL budget", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const chatId = await startRoom(root, `Before ${RUNAWAY} after`);
  const caller = await root.internalCallerFor(root.ownerId);
  const { trace } = await caller.chat.previewAssembly({ chatId, timeZone: UTC_TIME_ZONE });
  expect(trace.macroDiagnostics).toHaveLength(1);
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof AssemblyPreviewTabStory>(STORY, { chatId });

  await page.getByRole("button", { name: CHAT_PREVIEW_DIAGNOSTICS_LABEL, exact: true }).click();
  const rows = page.locator(`[data-slot="${MACRO_DIAGNOSTIC_SLOT}"]`);
  await expect(rows).toHaveCount(1);
  // The row names the text that carried the macro: the card and the field of it.
  await expect(rows.getByText(`${CARD_NAME} · ${CHARACTER_FACET_LABELS.description}`, { exact: true })).toBeVisible();
  // The kind is a plain label, and the wire code (`cel_cost_exceeded`) never reaches the screen.
  await expect(rows.getByText(macroDiagnosticLabel({ code: "expr-error", refusal: CEL_COST_EXCEEDED }), { exact: true })).toBeVisible();
  await expect(rows).not.toContainText(CEL_COST_EXCEEDED);
  await expect(rows).toContainText(MACRO_SEVERITY_WORDS.error);
  // The description is one line and its text is not on screen, so the row still says which line the macro is on.
  await expect(rows).toContainText(macroLineWords(1));
  await expect(rows).toHaveAttribute("data-severity", "error");
});

test("a card with nothing refused gets no macro diagnostics section beside the rest of the trace", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const chatId = await startRoom(root, "A plain card.");
  const caller = await root.internalCallerFor(root.ownerId);
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof AssemblyPreviewTabStory>(STORY, { chatId });

  await page.getByRole("button", { name: CHAT_PREVIEW_DIAGNOSTICS_LABEL, exact: true }).click();
  // The drawer is open, so the empty macro section is its answer and not a drawer that never opened.
  await expect(page.getByRole("button", { name: CHAT_PREVIEW_DIAGNOSTICS_LABEL, exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(`[data-slot="${MACRO_DIAGNOSTIC_SLOT}"]`)).toHaveCount(0);
});
