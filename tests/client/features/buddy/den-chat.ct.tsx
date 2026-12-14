// The Den's chat area and the buddy's approval cards on its drafts (D364) through the composed section door over a real
// root, the buddy's model scripted at the HTTP edge. A chat turn needs no workspace and round-trips through the log. A draft
// the buddy makes with its chat tools waits as a host-rendered card with the old and the new value; Apply changes the real
// setting, rule, connection or instance setting and Reject changes nothing and keeps the draft gone. A rule's card shows
// its trigger and every action from the rule, with the buddy's description only beside them. An instance setting
// reaches a card only for an admin's buddy.
// @subject packages/client/src/features/buddy/components/den-chat.tsx
// @subject packages/client/src/components/buddy-proposal-card.tsx

import {
  armLabel,
  BUDDY_CARD_INSTANCE_NOTE,
  BUDDY_CARD_KIND_LABEL,
  BUDDY_CARD_RULE_NOTE,
  BUDDY_CARD_SAYS_LABEL,
  BUDDY_CARD_VALUE_WORD,
  buddyCardApplyName,
  buddyCardEndpointLine,
  buddyCardRejectName,
  buddyCardSpendLine,
  ruleActsLine,
  triggerLabel,
} from "@orb/client/lib";
import { automationTriggerFor } from "@orb/contracts/automation";
import { BUDDY_INSTANCE_SETTINGS_TOOL, BUDDY_LINK_SETTING_TOOL } from "@orb/contracts/buddy";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { STREAM_SCROLL_MODES } from "@orb/contracts/settings";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { ruleScopeLabel } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies, present } from "@orb/testkit/iso";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL } from "@orb/testkit/node/composed";
import {
  DEN_CHAT_LOG_NAME,
  DEN_CHAT_PROMPT_NAME,
  DEN_CHAT_SEND_NAME,
  DEN_PROMPT_NAME,
  DEN_SECTION_LABEL,
  denCommandName,
  denDraftsWaiting,
  denOpenSettingName,
} from "#client/features/buddy/lib/buddy-copy.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, hatchedUser, openChatRow, rulesNamed, serveDenDoors, step } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;
const CHAT_ASK = "What does Enter to send do?";
const CHAT_REPLY = "It decides whether Enter sends your message or starts a new line.";
const DRAFTED = "I drafted that for you.";
const ENTER_SENDS = CONFIG_CATALOG["chat-behavior"]["message-handling"].settings["enter-sends"].label;
const ENTER_SENDS_ADDRESS = ["chat-behavior", "message-handling", "enter-sends"] as const;
const AUTOINDEX = CONFIG_CATALOG.admin.operations.settings["corpus-autoindex"].label;
const RULE_NAME = "Count library edits";
const CONNECTION_LABEL = "Notes box";

// The model drafts through one chat tool, then says it did.
const draftingTurn = (name: string, args: Record<string, unknown>): ReturnType<typeof step>[] => [step([{ name, args }]), step([], DRAFTED)];

const enterSendsDraft = draftingTurn("draft_proposal", {
  kind: "settings",
  json: JSON.stringify({ changes: [{ section: "chat", key: "enterSends", value: false }] }),
});

test("the chat area answers with no workspace in the way, and its log keeps the turn", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-chat-turn", [step([], CHAT_REPLY)]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openChatRow(page);

  // The buddy has no session at all, and chat is still there.
  await page.getByRole("textbox", { name: DEN_CHAT_PROMPT_NAME, exact: true }).fill(CHAT_ASK);
  await page.getByRole("button", { name: DEN_CHAT_SEND_NAME, exact: true }).click();

  const log = page.getByRole("log", { name: DEN_CHAT_LOG_NAME, exact: true });
  await expect(log).toContainText(CHAT_ASK);
  await expect(log).toContainText(CHAT_REPLY);
  await expect(page.getByRole("textbox", { name: DEN_CHAT_PROMPT_NAME, exact: true })).toHaveValue("");
  expect(await caller.buddy.listSessions()).toEqual([]);
});

test("a settings link the familiar makes in chat is a card that opens that setting, and a link to nowhere makes none", async ({ corpus, mount, page }) => {
  const [group, sub, setting] = ENTER_SENDS_ADDRESS;
  using replies = finiteReplies("den-chat-link", [
    // A place the catalog does not hold: the tool refuses it by name, so the turn leaves no card.
    ...draftingTurn(BUDDY_LINK_SETTING_TOOL, { group, sub: "nowhere" }),
    ...draftingTurn(BUDDY_LINK_SETTING_TOOL, { group, sub, setting }),
  ]);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  await caller.buddy.chat({ text: "Where is the broken link?" });
  await caller.buddy.chat({ text: "Where is Enter to send?" });
  // The tool's own answers, read back: one refused, one that carries the address.
  const links = (await caller.buddy.chatTranscript()).filter((entry) => entry.kind === "tool" && entry.name === BUDDY_LINK_SETTING_TOOL);
  expect(links.map((entry) => entry.kind === "tool" && entry.isError)).toStrictEqual([true, false]);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openChatRow(page);

  await expect(page.getByRole("button", { name: denOpenSettingName(ENTER_SENDS), exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: denOpenSettingName(ENTER_SENDS), exact: true }).click();
  await expect(page.locator('[data-slot="config-target-readout"]')).toHaveAttribute("data-config-target", [group, sub, setting].join("/"));
});

test("the /talk chip opens the chat in the console's place", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-chat-chip", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  await caller.buddy.startSession({ name: "dice" });
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await page.getByRole("button", { name: denCommandName("talk"), exact: true }).click();

  await expect(page.getByRole("textbox", { name: DEN_CHAT_PROMPT_NAME, exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: DEN_PROMPT_NAME, exact: true })).toHaveCount(0);
});

test("a drafted setting waits as a card with its old and new value, and Apply changes the real setting", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-chat-setting", enterSendsDraft);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  await caller.buddy.chat({ text: "Turn off Enter to send." });
  expect((await caller.settings.getUserSettings()).config.chat.enterSends).toBe(true);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openChatRow(page);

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

test("Reject turns a draft down for good: the setting stays as it was and the card does not come back", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-chat-reject", enterSendsDraft);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  await caller.buddy.chat({ text: "Turn off Enter to send." });
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  const den = await mount<typeof DenStory>(STORY, {});
  await openChatRow(page);

  const card = page.getByRole("group", { name: ENTER_SENDS, exact: true });
  await page.getByRole("button", { name: buddyCardRejectName(ENTER_SENDS), exact: true }).click();
  await expect(card).toHaveCount(0);
  expect((await caller.settings.getUserSettings()).config.chat.enterSends).toBe(true);
  expect((await caller.buddy.reviewDrafts()).drafts).toEqual([]);

  // A reload asks the server again, and the draft is not there.
  await den.unmount();
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openChatRow(page);
  await expect(page.getByRole("textbox", { name: DEN_CHAT_PROMPT_NAME, exact: true })).toBeVisible();
  await expect(card).toHaveCount(0);
});

test("a drafted rule's card shows every action from the rule itself, so a harmless description cannot hide a spend", async ({ corpus, mount, page }) => {
  const description = "Posts a friendly greeting";
  const rule = {
    name: RULE_NAME,
    description,
    chatId: null,
    trigger: automationTriggerFor("character.updated"),
    actions: [{ type: "generate_image" as const, mode: "character_multimodal", quiet: true }],
  };
  using replies = finiteReplies("den-chat-rule-hidden-spend", draftingTurn("draft_proposal", { kind: "rule", json: JSON.stringify(rule) }));
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  await caller.buddy.chat({ text: "Greet me when I edit a character." });
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openChatRow(page);

  const card = page.getByRole("group", { name: ruleActsLine(rule), exact: true });
  const change = card.locator('[data-slot="compare-block-after"]');
  await expect(change).toContainText(triggerLabel("character.updated"));
  await expect(change).toContainText(armLabel("generate_image"));
  await expect(change).not.toContainText(description);
  await expect(card.getByText(buddyCardSpendLine(armLabel("generate_image")), { exact: true })).toBeVisible();
  // The familiar's description is still there, under its own label beside the host's view.
  const says = card.locator('[data-slot="buddy-card-familiar-says"]');
  await expect(says).toContainText(BUDDY_CARD_SAYS_LABEL);
  await expect(says).toContainText(description);
});

test("a drafted rule says it is born off and that applying switches it on, and Apply creates it enabled", async ({ corpus, mount, page }) => {
  const rule = {
    name: RULE_NAME,
    chatId: null,
    trigger: automationTriggerFor("character.updated"),
    actions: [{ type: "set_variable" as const, scope: "global", key: "edits", op: "inc" }],
  };
  using replies = finiteReplies("den-chat-rule", draftingTurn("draft_proposal", { kind: "rule", json: JSON.stringify(rule) }));
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  await caller.buddy.chat({ text: "Count how often my characters are edited." });
  expect(await rulesNamed(caller, RULE_NAME)).toEqual([]);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openChatRow(page);

  const card = page.getByRole("group", { name: ruleActsLine(rule), exact: true });
  await expect(card).toContainText(BUDDY_CARD_KIND_LABEL.rule);
  await expect(card).toContainText(ruleScopeLabel(null));
  await expect(card).toContainText(triggerLabel("character.updated"));
  await expect(card).toContainText(armLabel("set_variable"));
  await expect(card).toContainText(BUDDY_CARD_RULE_NOTE);

  await page.getByRole("button", { name: buddyCardApplyName(ruleActsLine(rule)), exact: true }).click();

  await expect(card).toHaveCount(0);
  await expect
    .poll(async () => (await rulesNamed(caller, RULE_NAME)).map((row) => ({ name: row.name, enabled: row.enabled })))
    .toEqual([{ name: RULE_NAME, enabled: true }]);
});

test("a drafted connection names its provider, server and key need, and Apply adds the connection", async ({ corpus, mount, page }) => {
  const draft = {
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: CONNECTION_LABEL,
    declared: { kind: "generation", server: { detectServer: false } },
  };
  using replies = finiteReplies("den-chat-connection", draftingTurn("draft_connection", { draft: JSON.stringify(draft) }));
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  await caller.buddy.chat({ text: "Add my notes server." });
  const [waiting] = (await caller.buddy.reviewDrafts()).drafts;
  if (waiting?.kind !== "connection") {
    throw new Error("the chat turn left no admitted connection draft");
  }
  const before = (await caller.connection.list()).length;
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openChatRow(page);

  const card = page.getByRole("group", { name: CONNECTION_LABEL, exact: true });
  await expect(card).toContainText(BUDDY_CARD_KIND_LABEL.connection);
  await expect(card).toContainText(waiting.view.providerLabel);
  await expect(card).toContainText(buddyCardEndpointLine(waiting.view.endpoint ?? ""));

  await page.getByRole("button", { name: buddyCardApplyName(CONNECTION_LABEL), exact: true }).click();

  await expect(card).toHaveCount(0);
  await expect.poll(async () => (await caller.connection.list()).filter((row) => row.label === CONNECTION_LABEL)).toHaveLength(1);
  expect(await caller.connection.list()).toHaveLength(before + 1);
});

test("a drafted choice setting and a drafted theme show the words their controls show, not the stored values", async ({ corpus, mount, page }) => {
  const scrollLabel = CONFIG_CATALOG["chat-behavior"].streaming.settings["stream-follow"].label;
  const themesLabel = CONFIG_CATALOG.appearance.looks.settings["shipped-looks"].label;
  const [kept, pinned] = STREAM_SCROLL_MODES;
  // The corpus root boots fresh, which installs the shipped palettes, so the look a null selection means has its row and its name.
  await using root = await buddyCorpusHarness(() => {
    throw new Error("the drafts are written by the host op, never the model");
  });
  const owner = await hatchedUser(root, "instanceOwner");
  const principal = await root.principalFor(root.ownerId);
  const dusk = await owner.settings.createTheme({ name: "Dusk", override: {}, css: null });
  // The chat tool's own host op writes both drafts: the model is not what these cards are about, and a theme's id exists
  // only once the theme does.
  for (const changes of [[{ section: "chat", key: "streamScrollMode", value: pinned }], [{ section: "theme", key: "selectedThemeId", value: dusk.id }]]) {
    expect((await root.services.buddy.writeDraft({ principal, kind: "settings", value: { changes } })).kind).toBe("stored");
  }
  const fallback = present((await owner.settings.listThemes()).find((theme) => theme.isDefault));
  await serveDenDoors({ page, corpus }, owner, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openChatRow(page);

  const scrollCard = page.getByRole("group", { name: scrollLabel, exact: true });
  // The option labels live in the client's section registry and reach no node-side door, so the case holds that the stored
  // token is not what the card shows, beside a positive control that each block shows something.
  const scrollBefore = scrollCard.locator('[data-slot="compare-block-before"]');
  const scrollAfter = scrollCard.locator('[data-slot="compare-block-after"]');
  await expect(scrollBefore).not.toBeEmpty();
  await expect(scrollAfter).not.toBeEmpty();
  await expect(scrollBefore).not.toContainText(kept);
  await expect(scrollAfter).not.toContainText(pinned);
  const themeCard = page.getByRole("group", { name: themesLabel, exact: true });
  await expect(themeCard.locator('[data-slot="compare-block-before"]')).toContainText(fallback.name);
  await expect(themeCard.locator('[data-slot="compare-block-after"]')).toContainText(dusk.name);
});

test("a draft waits in the chat and the list's chat row says so, and answering it clears both", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-chat-every-view", enterSendsDraft);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  await caller.buddy.startSession({ name: "dice" });
  await caller.buddy.chat({ text: "Turn off Enter to send." });
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  const card = page.getByRole("group", { name: ENTER_SENDS, exact: true });
  const chatRow = page.getByRole("region", { name: DEN_SECTION_LABEL, exact: true }).getByRole("button", { name: DEN_CHAT_LOG_NAME, exact: true });

  // The list's chat row says a draft waits; the chat holds its card.
  await expect(chatRow).toContainText(denDraftsWaiting(1));
  await openChatRow(page);
  await expect(card).toBeVisible();
  await page.getByRole("button", { name: buddyCardApplyName(ENTER_SENDS), exact: true }).click();

  await expect(card).toHaveCount(0);
  await expect(chatRow).not.toContainText(denDraftsWaiting(1));
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.chat.enterSends).toBe(false);
});

const INSTANCE_DRAFT = { changes: [{ key: "corpusAutoindex", value: false }] };

test("an admin's instance setting draft is a card, and Apply changes the server's setting", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-chat-instance", draftingTurn(BUDDY_INSTANCE_SETTINGS_TOOL, { json: JSON.stringify(INSTANCE_DRAFT) }));
  await using root = await buddyCorpusHarness(() => replies.take());
  const admin = await hatchedUser(root, "instanceOwner");
  await admin.settings.updateAppSettings({ partial: { corpusAutoindex: true } });
  // The admin's buddy is offered the instance tool, and its call leaves a draft for the user to apply.
  await admin.buddy.chat({ text: "Stop the background indexing." });
  expect((await admin.buddy.reviewDrafts()).drafts).toMatchObject([{ kind: "instanceSettings" }]);
  await serveDenDoors({ page, corpus }, admin, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openChatRow(page);

  const card = page.getByRole("group", { name: AUTOINDEX, exact: true });
  await expect(card).toContainText(BUDDY_CARD_KIND_LABEL.instanceSettings);
  await expect(card).toContainText(BUDDY_CARD_INSTANCE_NOTE);
  await expect(card.locator('[data-slot="compare-block-before"]')).toContainText(BUDDY_CARD_VALUE_WORD.on);
  await expect(card.locator('[data-slot="compare-block-after"]')).toContainText(BUDDY_CARD_VALUE_WORD.off);

  await page.getByRole("button", { name: buddyCardApplyName(AUTOINDEX), exact: true }).click();

  await expect(card).toHaveCount(0);
  await expect.poll(async () => (await admin.settings.getAppSettingsWithOverrides()).overrides.corpusAutoindex).toBe(false);
});

test("a member's instance setting draft is refused before it is stored, so no card reaches a user who is not an admin", async ({ corpus, mount, page }) => {
  // The general draft tool cannot name the kind, and a member's host op refuses it: nothing is stored for the card to show.
  using replies = finiteReplies("den-chat-instance-member", draftingTurn("draft_proposal", { kind: "instanceSettings", json: JSON.stringify(INSTANCE_DRAFT) }));
  await using root = await buddyCorpusHarness(() => replies.take());
  const member = await hatchedUser(root, "instanceOwner");
  await member.buddy.chat({ text: "Stop the background indexing." });
  await serveDenDoors({ page, corpus }, member, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openChatRow(page);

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
  test(`the chat area holds a setting card and a rule card at ${regime.name} width`, async ({ corpus, mount, page }, testInfo) => {
    using replies = finiteReplies("den-chat-shots", [
      ...enterSendsDraft,
      ...draftingTurn("draft_proposal", {
        kind: "rule",
        json: JSON.stringify({
          name: RULE_NAME,
          chatId: null,
          trigger: automationTriggerFor("character.updated"),
          actions: [{ type: "set_variable" as const, scope: "global", key: "edits", op: "inc" }],
        }),
      }),
    ]);
    await using root = await buddyCorpusHarness(() => replies.take());
    await page.setViewportSize(regime.viewport);
    const caller = await hatchedUser(root, "instanceOwner");
    await caller.buddy.chat({ text: "Turn off Enter to send." });
    await caller.buddy.chat({ text: "Count how often my characters are edited." });
    await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
    await denViewport(page, regime.width);
    await mount<typeof DenStory>(STORY, {});
    await openChatRow(page);

    await expect(page.getByRole("group", { name: ENTER_SENDS, exact: true })).toBeVisible();
    await expect(
      page.getByRole("group", { name: ruleActsLine({ trigger: automationTriggerFor("character.updated"), actions: [{ type: "set_variable" }] }), exact: true }),
    ).toBeVisible();
    await testInfo.attach(`cb-ui-b-chat-cards-${regime.name}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  });
}
