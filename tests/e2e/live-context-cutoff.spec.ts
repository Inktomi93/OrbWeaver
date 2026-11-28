// E2E (@live): the context-cutoff DIVIDER is PRESENT-TENSE and server-computed (workboard #7). Since
// previewContextFit landed, the divider answers "what will the NEXT send include under CURRENT settings"
// — the client consumes the preview (message-list-surface.tsx), and the per-generation canon stamps
// (`contextBoundaryMessageId`) remain PROVENANCE, not the line's source. Two pins, in one flow:
//
//   P1 — a STALE canon stamp must NOT resurrect a divider (the #6 bug class, present-tense edition):
//        a turn driven with a tiny per-send `intent.maxContextTokens` stamps a real mid-transcript
//        boundary onto canon, but the NEXT send carries no such override — the preview (current preset,
//        full window) says "everything fits", so the API boundary is null and NO divider renders.
//   P2 — moving the PRESET knob moves the line WITHOUT any model turn (the whole point of previewContextFit):
//        a throwaway preset with params.maxContextTokens=200 becomes the user's default → the preview
//        recomputes (settingsChanged/presetsChanged invalidation) → the API reports a mid-transcript
//        boundary and the DOM divider renders on exactly that row.
//
// MUTATES + RESTORES: P2 sets `settings.seeds.defaultPresetId` to the throwaway preset (the host's
// promptConfig home — entry/compose/chat.ts resolvePromptConfigWithOverride) and restores the prior
// value + removes the preset in `finally`, so no state leaks into other specs.
//
// @live: seeds via three real API turns (~10-18s warm). Skipped unless E2E_LIVE=1. Fully self-seeding.

import type { CharacterId, MessageId } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { CHAT_LIST_NAME, CHAT_MESSAGE_INPUT_NAME } from "#client/features/chat/lib/chat-surface-names.ts";
import { gotoChatsList, messageRow } from "./support/chat-room.ts";
import { expect, test } from "./support/corpus-test.ts";
import { CASE_LIVE_FOLLOW_UP_MS, WAIT_SURFACE_MS } from "./support/timeouts.ts";
import {
  activateTurnPreset,
  createPreset,
  deleteChat,
  getUserSettings,
  listCanon,
  listCharacters,
  previewContextFit,
  removePreset,
  sendTurn,
  setPresetParams,
  startChat,
  updateSettingsSection,
} from "./support/trpc.ts";

const TINY_CEILING = 200; // maxContextTokens small enough that only the newest turn survives the fit
// This spec exercises the FIT divider (a stale canon stamp must not resurrect it). Under the #9 owner ruling the
// RESOLVED default compaction mode is "managed", which would compact a tiny-ceiling turn into a MEMORY marker and
// change the divider's meaning — so these turns pin `mode:"auto"` (the SDK's own compaction: no stored marker, no
// memory-fact), isolating the fit-divider behavior this spec is about. (The managed-marker divider is #9's own
// live-managed-compaction spec.)
const AUTO = { mode: "auto" as const };

test("the context-boundary divider is present-tense: preview-driven, knob-responsive, stale-stamp-proof", {
  tag: "@live",
}, async ({ page }) => {
  test.setTimeout(CASE_LIVE_FOLLOW_UP_MS);

  // ── Seed a throwaway chat with history; the FINAL turn's tiny per-send ceiling stamps a canon boundary. ──
  const characterId = (await listCharacters())[0]?.id ?? castId<CharacterId>("");
  expect(characterId).not.toBe("");
  const chatId = await startChat([characterId]);
  try {
    // `mode:"auto"` on every turn ⇒ no managed marker ⇒ the divider is purely fit-driven (this spec's subject).
    const restoreAuto = await activateTurnPreset("e2e-cutoff-auto", { compaction: AUTO });
    try {
      await sendTurn(chatId, "Count to three.");
      await sendTurn(chatId, "Name a color.");
    } finally {
      await restoreAuto();
    }
    const restoreTiny = await activateTurnPreset("e2e-cutoff-tiny", { compaction: AUTO, maxContextTokens: TINY_CEILING });
    try {
      await sendTurn(chatId, "Say ok.");
    } finally {
      await restoreTiny();
    }

    // The canon PROVENANCE recorded the tiny-ceiling cut (a real mid-transcript boundary)…
    const canon = await listCanon(chatId);
    const stampedId = canon.filter((c) => c.role === "assistant" && c.contextBoundaryMessageId !== null).at(-1)?.contextBoundaryMessageId;
    expect(stampedId).toBeTruthy();
    expect(canon.findIndex((c) => c.id === stampedId)).toBeGreaterThan(0);

    // ── P1: …but the PRESENT-TENSE preview (current preset, full window) says everything fits — null
    // boundary, and the UI renders NO divider despite the stale stamp sitting in canon. ──
    const restingPreview = await previewContextFit(chatId);
    expect(restingPreview.boundaryMessageId).toBeNull();

    await gotoChatsList(page);
    await page.getByRole("list", { name: CHAT_LIST_NAME }).getByRole("button").first().click();
    await expect(page.getByRole("textbox", { name: CHAT_MESSAGE_INPUT_NAME })).toBeVisible({ timeout: WAIT_SURFACE_MS });
    await expect(page.locator('[data-slot="message-row"]').first()).toBeVisible({ timeout: WAIT_SURFACE_MS });
    await expect(page.locator('[data-slot="context-boundary-divider"]')).toHaveCount(0);

    // ── P2: point the user's default preset at a tiny ceiling → the line appears WITH NO MODEL TURN. ──
    const priorDefaultPresetId = (await getUserSettings()).config.seeds.defaultPresetId;
    const tinyPreset = await createPreset("e2e-tiny-context");
    try {
      await setPresetParams(tinyPreset.id, { maxContextTokens: TINY_CEILING });
      await updateSettingsSection("seeds", { defaultPresetId: tinyPreset.id });

      // The API preview now reports a REAL mid-transcript boundary under the preset ceiling…
      await expect
        .poll(async () => (await previewContextFit(chatId)).boundaryMessageId, { timeout: WAIT_SURFACE_MS, intervals: [200, 500, 1000] })
        .not.toBeNull();
      const knobbed = await previewContextFit(chatId);
      const apiBoundary = knobbed.boundaryMessageId;
      expect(canon.findIndex((c) => c.id === apiBoundary)).toBeGreaterThan(0);
      // The reported ceiling is the fit's system + history room: the soft cap less the reserve, floored at one token.
      expect(knobbed.ceilingTokens).toBe(Math.max(1, TINY_CEILING - knobbed.reserveOutputTokens));

      // …and the DOM divider appears on exactly that row (settingsChanged invalidation refetches the preview —
      // no reload, no turn). The boundary row is addressed by its KNOWN id via the identity-scoped `messageRow()`
      // locator (#10 — the intended debut over the prior manual `data-message-id` read); the divider is its
      // immediately-preceding sibling.
      await expect(page.locator('[data-slot="context-boundary-divider"]')).toHaveCount(1, { timeout: WAIT_SURFACE_MS });
      expect(apiBoundary).not.toBeNull();
      const boundaryRow = messageRow(page, castId<MessageId>(apiBoundary ?? ""));
      await expect(boundaryRow).toHaveCount(1);
      const dividerIsPrecedingSibling = await boundaryRow.evaluate(
        (row) => row.previousElementSibling?.getAttribute("data-slot") === "context-boundary-divider",
      );
      expect(dividerIsPrecedingSibling).toBe(true);
    } finally {
      // Restore the prior default preset (null = clear back to the system default) + remove the throwaway.
      await updateSettingsSection("seeds", { defaultPresetId: priorDefaultPresetId ?? null });
      await removePreset(tinyPreset.id);
    }
  } finally {
    await deleteChat(chatId);
  }
});
