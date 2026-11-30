// The Den's chat area and the buddy's approval cards on its drafts (D364) through the composed section door over a real
// root, the buddy's model scripted at the HTTP edge. A chat turn needs no workspace and round-trips through the log. A draft
// the buddy makes with its chat tools waits as a host-rendered card with the old and the new value; Apply changes the real
// setting, rule, connection or instance setting and Reject changes nothing and keeps the draft gone. An instance setting
// reaches a card only for an admin's buddy.
// @subject packages/client/src/features/buddy/components/den-chat.tsx
// @subject packages/client/src/components/buddy-proposal-card.tsx

import {
  armLabel,
  BUDDY_CARD_INSTANCE_NOTE,
  BUDDY_CARD_KIND_LABEL,
  BUDDY_CARD_RULE_NOTE,
  BUDDY_CARD_VALUE_WORD,
  buddyCardApplyName,
  buddyCardEndpointLine,
  buddyCardRejectName,
  ruleScopeLabel,
  triggerLabel,
} from "@orb/client/lib";
import { automationTriggerFor } from "@orb/contracts/automation";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies } from "@orb/testkit/iso";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL } from "@orb/testkit/node/composed";
import { DEN_CHAT_LOG_NAME, DEN_CHAT_PROMPT_NAME, DEN_CHAT_SEND_NAME, DEN_VIEW_LABEL, denCommandName } from "#client/features/buddy/lib/buddy-copy.ts";
import { buddyHarness, DEN_PROCEDURES, hatchedUser, serveDenDoors, step } from "./_buddy-world.ts";
import type { DenStory } from "./_den-stories.tsx";

const STORY = "tests/client/features/buddy/_den-stories/DenStory";
const WIDTH = 960;
const CHAT_ASK = "What does Enter to send do?";
const CHAT_REPLY = "It decides whether Enter sends your message or starts a new line.";
const DRAFTED = "I drafted that for you.";
const ENTER_SENDS = CONFIG_CATALOG["chat-behavior"]["message-handling"].settings["enter-sends"].label;
const AUTOINDEX = CONFIG_CATALOG.admin.operations.settings["corpus-autoindex"].label;
const RULE_NAME = "Count library edits";
const CONNECTION_LABEL = "Notes box";

// The model drafts through one chat tool, then says it did.
const draftingTurn = (name: string, args: Record<string, unknown>): ReturnType<typeof step>[] => [step([{ name, args }]), step([], DRAFTED)];

const enterSendsDraft = draftingTurn("draft_proposal", {
  kind: "settings",
  json: JSON.stringify({ changes: [{ section: "chat", key: "enterSends", value: false }] }),
});

test("the chat area answers with no workspace in the way, and its log keeps the turn", async ({ mount, page }) => {
  using replies = finiteReplies("den-chat-turn", [step([], CHAT_REPLY)]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await hatchedUser(root, "member");
  await serveDenDoors(page, caller, DEN_PROCEDURES);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  // The buddy has no session at all, and chat is still there.
  await page.getByRole("textbox", { name: DEN_CHAT_PROMPT_NAME, exact: true }).fill(CHAT_ASK);
  await page.getByRole("button", { name: DEN_CHAT_SEND_NAME, exact: true }).click();

  const log = page.getByRole("log", { name: DEN_CHAT_LOG_NAME, exact: true });
  await expect(log).toContainText(CHAT_ASK);
  await expect(log).toContainText(CHAT_REPLY);
  await expect(page.getByRole("textbox", { name: DEN_CHAT_PROMPT_NAME, exact: true })).toHaveValue("");
  expect(await caller.buddy.listSessions()).toEqual([]);
});

test("the /talk chip opens the chat view beside the session's console", async ({ mount, page }) => {
  using replies = finiteReplies("den-chat-chip", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await hatchedUser(root, "member");
  await caller.buddy.startSession({ name: "dice" });
  await serveDenDoors(page, caller, DEN_PROCEDURES);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  await page.getByRole("button", { name: denCommandName("talk"), exact: true }).click();

  await expect(page.getByRole("tab", { name: DEN_VIEW_LABEL.chat, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("textbox", { name: DEN_CHAT_PROMPT_NAME, exact: true })).toBeVisible();
});

test("a drafted setting waits as a card with its old and new value, and Apply changes the real setting", async ({ mount, page }) => {
  using replies = finiteReplies("den-chat-setting", enterSendsDraft);
  await using root = await buddyHarness(() => replies.take());
  const caller = await hatchedUser(root, "member");
  await caller.buddy.chat({ text: "Turn off Enter to send." });
  expect((await caller.settings.getUserSettings()).config.chat.enterSends).toBe(true);
  await serveDenDoors(page, caller, DEN_PROCEDURES);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  const card = page.getByRole("group", { name: ENTER_SENDS, exact: true });
  await expect(card).toContainText(BUDDY_CARD_KIND_LABEL.settings);
  await expect(card.locator('[data-slot="compare-block-before"]')).toContainText(BUDDY_CARD_VALUE_WORD.on);
  await expect(card.locator('[data-slot="compare-block-after"]')).toContainText(BUDDY_CARD_VALUE_WORD.off);
  // The card is the host's view: nothing has changed yet.
  expect((await caller.settings.getUserSettings()).config.chat.enterSends).toBe(true);

  await page.getByRole("button", { name: buddyCardApplyName(ENTER_SENDS), exact: true }).click();

  await expect(card).toHaveCount(0);
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.chat.enterSends).toBe(false);
  expect((await caller.buddy.reviewDrafts()).drafts).toEqual([]);
});

test("Reject turns a draft down for good: the setting stays as it was and the card does not come back", async ({ mount, page }) => {
  using replies = finiteReplies("den-chat-reject", enterSendsDraft);
  await using root = await buddyHarness(() => replies.take());
  const caller = await hatchedUser(root, "member");
  await caller.buddy.chat({ text: "Turn off Enter to send." });
  await serveDenDoors(page, caller, DEN_PROCEDURES);
  const den = await mount<typeof DenStory>(STORY, { width: WIDTH });

  const card = page.getByRole("group", { name: ENTER_SENDS, exact: true });
  await page.getByRole("button", { name: buddyCardRejectName(ENTER_SENDS), exact: true }).click();
  await expect(card).toHaveCount(0);
  expect((await caller.settings.getUserSettings()).config.chat.enterSends).toBe(true);
  expect((await caller.buddy.reviewDrafts()).drafts).toEqual([]);

  // A reload asks the server again, and the draft is not there.
  await den.unmount();
  await mount<typeof DenStory>(STORY, { width: WIDTH });
  await expect(page.getByRole("textbox", { name: DEN_CHAT_PROMPT_NAME, exact: true })).toBeVisible();
  await expect(card).toHaveCount(0);
});

test("a drafted rule says it is born off and that applying switches it on, and Apply creates it enabled", async ({ mount, page }) => {
  const rule = {
    name: RULE_NAME,
    chatId: null,
    trigger: automationTriggerFor("character.updated"),
    actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
  };
  using replies = finiteReplies("den-chat-rule", draftingTurn("draft_proposal", { kind: "rule", json: JSON.stringify(rule) }));
  await using root = await buddyHarness(() => replies.take());
  const caller = await hatchedUser(root, "member");
  await caller.buddy.chat({ text: "Count how often my characters are edited." });
  expect(await caller.automation.listOwnerRules()).toEqual([]);
  await serveDenDoors(page, caller, DEN_PROCEDURES);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  const card = page.getByRole("group", { name: RULE_NAME, exact: true });
  await expect(card).toContainText(BUDDY_CARD_KIND_LABEL.rule);
  await expect(card).toContainText(ruleScopeLabel(null));
  await expect(card).toContainText(triggerLabel("character.updated"));
  await expect(card).toContainText(armLabel("set_variable"));
  await expect(card).toContainText(BUDDY_CARD_RULE_NOTE);

  await page.getByRole("button", { name: buddyCardApplyName(RULE_NAME), exact: true }).click();

  await expect(card).toHaveCount(0);
  await expect
    .poll(async () => (await caller.automation.listOwnerRules()).map((row) => ({ name: row.name, enabled: row.enabled })))
    .toEqual([{ name: RULE_NAME, enabled: true }]);
});

test("a drafted connection names its provider, server and key need, and Apply adds the connection", async ({ mount, page }) => {
  const draft = {
    providerId: "custom-openai",
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: CONNECTION_LABEL,
    declared: { kind: "generation", features: { detectServer: false } },
  };
  using replies = finiteReplies("den-chat-connection", draftingTurn("draft_connection", { draft: JSON.stringify(draft) }));
  await using root = await buddyHarness(() => replies.take());
  const caller = await hatchedUser(root, "member");
  await caller.buddy.chat({ text: "Add my notes server." });
  const [waiting] = (await caller.buddy.reviewDrafts()).drafts;
  if (waiting?.kind !== "connection" || !waiting.view.admitted) {
    throw new Error("the chat turn left no admitted connection draft");
  }
  const before = (await caller.connection.list()).length;
  await serveDenDoors(page, caller, DEN_PROCEDURES);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  const card = page.getByRole("group", { name: CONNECTION_LABEL, exact: true });
  await expect(card).toContainText(BUDDY_CARD_KIND_LABEL.connection);
  await expect(card).toContainText(waiting.view.providerLabel);
  await expect(card).toContainText(buddyCardEndpointLine(waiting.view.endpoint ?? ""));

  await page.getByRole("button", { name: buddyCardApplyName(CONNECTION_LABEL), exact: true }).click();

  await expect(card).toHaveCount(0);
  await expect.poll(async () => (await caller.connection.list()).filter((row) => row.label === CONNECTION_LABEL).length).toBe(1);
  expect((await caller.connection.list()).length).toBe(before + 1);
});

const INSTANCE_DRAFT = { changes: [{ key: "corpusAutoindex", value: false }] };

test("an admin's instance setting draft is a card, and Apply changes the server's setting", async ({ mount, page }) => {
  using replies = finiteReplies("den-chat-instance", []);
  await using root = await buddyHarness(() => replies.take());
  const admin = await hatchedUser(root, "instanceOwner");
  await admin.settings.updateAppSettings({ partial: { corpusAutoindex: true } });
  // The chat tool that drafts this kind is the host op below; its offer to an admin alone is proved at the server
  // (`tests/server/domain/buddy/verbs/instance-settings.int.test.ts`), since no client door names the tool.
  const written = await root.services.buddy.writeDraft({ principal: await root.principalFor(root.ownerId), kind: "instanceSettings", value: INSTANCE_DRAFT });
  expect(written.kind).toBe("stored");
  await serveDenDoors(page, admin, DEN_PROCEDURES);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  const card = page.getByRole("group", { name: AUTOINDEX, exact: true });
  await expect(card).toContainText(BUDDY_CARD_KIND_LABEL.instanceSettings);
  await expect(card).toContainText(BUDDY_CARD_INSTANCE_NOTE);
  await expect(card.locator('[data-slot="compare-block-before"]')).toContainText(BUDDY_CARD_VALUE_WORD.on);
  await expect(card.locator('[data-slot="compare-block-after"]')).toContainText(BUDDY_CARD_VALUE_WORD.off);

  await page.getByRole("button", { name: buddyCardApplyName(AUTOINDEX), exact: true }).click();

  await expect(card).toHaveCount(0);
  await expect.poll(async () => (await admin.settings.getAppSettingsWithOverrides()).overrides.corpusAutoindex).toBe(false);
});

test("a member's instance setting draft is refused before it is stored, so no card reaches a user who is not an admin", async ({ mount, page }) => {
  // The general draft tool cannot name the kind, and a member's host op refuses it: nothing is stored for the card to show.
  using replies = finiteReplies("den-chat-instance-member", draftingTurn("draft_proposal", { kind: "instanceSettings", json: JSON.stringify(INSTANCE_DRAFT) }));
  await using root = await buddyHarness(() => replies.take());
  const member = await hatchedUser(root, "member");
  await member.buddy.chat({ text: "Stop the background indexing." });
  await serveDenDoors(page, member, DEN_PROCEDURES);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  await expect(page.getByRole("textbox", { name: DEN_CHAT_PROMPT_NAME, exact: true })).toBeVisible();
  await expect(page.getByRole("log", { name: DEN_CHAT_LOG_NAME, exact: true })).toContainText(DRAFTED);
  await expect(page.locator('[data-slot="buddy-proposal-card"]')).toHaveCount(0);
  expect((await member.buddy.reviewDrafts()).drafts).toEqual([]);
});

const REGIMES = [
  { name: "desktop", width: WIDTH, viewport: { width: 1280, height: 900 } },
  { name: "phone", width: 342, viewport: { width: 390, height: 844 } },
] as const;

for (const regime of REGIMES) {
  test(`the chat area holds a setting card and a rule card at ${regime.name} width`, async ({ mount, page }, testInfo) => {
    using replies = finiteReplies("den-chat-shots", [
      ...enterSendsDraft,
      ...draftingTurn("draft_proposal", {
        kind: "rule",
        json: JSON.stringify({
          name: RULE_NAME,
          chatId: null,
          trigger: automationTriggerFor("character.updated"),
          actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
        }),
      }),
    ]);
    await using root = await buddyHarness(() => replies.take());
    await page.setViewportSize(regime.viewport);
    const caller = await hatchedUser(root, "member");
    await caller.buddy.chat({ text: "Turn off Enter to send." });
    await caller.buddy.chat({ text: "Count how often my characters are edited." });
    await serveDenDoors(page, caller, DEN_PROCEDURES);
    await mount<typeof DenStory>(STORY, { width: regime.width });

    await expect(page.getByRole("group", { name: ENTER_SENDS, exact: true })).toBeVisible();
    await expect(page.getByRole("group", { name: RULE_NAME, exact: true })).toBeVisible();
    await testInfo.attach(`cb-ui-b-chat-cards-${regime.name}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  });
}
