// 4573 — the Den's Rule fires tab: what a rule the familiar authored actually did, read from the host's durable
// fire ledger through the real composed procedure. The row names the rule at its stored name, says the effect from
// the rule's own arms, and names the room it watches (4576) or says it watches every chat; a hand-authored rule's
// fire never appears in it.
// @subject packages/client/src/features/buddy/components/den-fires.tsx

import { armLabel, fireOutcomeView } from "@orb/client/lib";
import type { AutomationBusEvent, RuleOrigin } from "@orb/contracts/automation";
import type { Principal } from "@orb/contracts/identity";
import type { ChatId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { routeOrbSocket, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies } from "@orb/testkit/iso";
import type { Page } from "@playwright/test";
import { DEN_FIRE_GLOBAL_ROOM, DEN_FIRES_EMPTY_TITLE, DEN_RULE_FIRES_LIST_NAME, DEN_RULE_FIRES_TAB } from "#client/features/buddy/lib/buddy-copy.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, hatchedUser, serveDenDoors } from "./_buddy-world.ts";
import type { DenLiveFiresStory, DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const LIVE_STORY = "tests/client/features/buddy/_shell-stories/DenLiveFiresStory";
const WIDTH = 1280;
const BUDDY_RULE = "Offers a shortcut";
const ROOM_RULE = "In the workshop";
const ROOM_TITLE = "The workshop";
const OWNER_RULE = "Made by hand";
const TRIGGER = { bus: "domain", type: "character.updated" } as const;
const ACTIONS = [{ type: "set_variable", scope: "global", key: "beats", op: "inc" }] as const;

type Root = Awaited<ReturnType<typeof buddyCorpusHarness>>;

/** Author a rule (owner-global by default, or in `chatId`'s room), switch it on, and run it once so the ledger
 *  holds a real `fired` row. */
async function firedRule(
  root: Root,
  principal: Principal,
  rule: { readonly name: string; readonly origin: RuleOrigin; readonly chatId?: ChatId | null },
): Promise<void> {
  const authored = await root.services.automation.createRule({
    principal,
    chatId: rule.chatId ?? null,
    name: rule.name,
    trigger: TRIGGER,
    predicateCel: null,
    actions: [...ACTIONS],
    timeZone: UTC_TIME_ZONE,
    origin: rule.origin,
  });
  await root.services.automation.setRuleEnabled({ principal, ruleId: authored.id, enabled: true });
  await root.services.automation.runRuleNow({ principal, ruleId: authored.id });
}

// The familiar's own pane, whose Rule fires tab is the surface under test.
const openRuleFires = async (page: Page): Promise<void> => {
  await page.locator('[data-slot="context-bracket"]').getByRole("tab", { name: DEN_RULE_FIRES_TAB, exact: true }).click();
};

test("the Rule fires tab shows a familiar rule's fire from the host ledger, naming its rule, arm and room", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-rule-fires", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const principal = await root.principalFor(root.ownerId);
  const { chat } = await root.services.chat.startChat({ principal, characterIds: [], opening: "none", title: ROOM_TITLE });
  await firedRule(root, principal, { name: ROOM_RULE, origin: "buddy", chatId: chat.id });
  await firedRule(root, principal, { name: BUDDY_RULE, origin: "buddy" });
  await firedRule(root, principal, { name: OWNER_RULE, origin: "user" });
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openRuleFires(page);

  const fires = page.getByRole("list", { name: DEN_RULE_FIRES_LIST_NAME, exact: true });
  await expect(fires.getByRole("listitem")).toHaveCount(2);
  const roomRow = fires.getByRole("listitem").filter({ hasText: ROOM_RULE });
  await expect(roomRow).toContainText(ROOM_TITLE);
  // A global rule has no one room, and says so plainly rather than showing a blank one.
  const globalRow = fires.getByRole("listitem").filter({ hasText: BUDDY_RULE });
  await expect(globalRow).toContainText(DEN_FIRE_GLOBAL_ROOM);
  await expect(globalRow).toContainText(fireOutcomeView("fired").label);
  // The effect is the rule's own stored arm, said in the shared vocabulary — never a transcript's claim.
  await expect(globalRow).toContainText(armLabel("set_variable"));
  await expect(fires).not.toContainText(OWNER_RULE);
});

test("a familiar with no fired rules says so rather than drawing an empty list", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-rule-fires-empty", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openRuleFires(page);

  await expect(page.getByText(DEN_FIRES_EMPTY_TITLE, { exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: DEN_RULE_FIRES_LIST_NAME, exact: true })).toHaveCount(0);
});

test("a fire that lands after the Rule fires tab opens appears without a remount", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-rule-fires-live", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const principal = await root.principalFor(root.ownerId);
  const { chat } = await root.services.chat.startChat({ principal, characterIds: [], opening: "none", title: ROOM_TITLE });
  const authored = await root.services.automation.createRule({
    principal,
    chatId: chat.id,
    name: ROOM_RULE,
    trigger: TRIGGER,
    predicateCel: null,
    actions: [...ACTIONS],
    timeZone: UTC_TIME_ZONE,
    origin: "buddy",
  });
  await root.services.automation.setRuleEnabled({ principal, ruleId: authored.id, enabled: true });

  // The automation room is a CHAT room, and the Den is not inside a chat: the above-composer band is the
  // production mount that attaches it, so the story mounts the Den and that band together.
  const automationRoom = ({ ref }: { readonly ref: { readonly channel: string } }): null | ReturnType<typeof trpcError> =>
    ref.channel === "automation" ? null : trpcError({ code: "NOT_FOUND" });
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES, { "stream.attach": automationRoom, "stream.detach": automationRoom });

  // The frame is scripted at the socket edge and held until the durable fire has landed, so the tab is open
  // and the ledger is empty when the event arrives.
  const release = Promise.withResolvers<void>();
  const fired: Extract<AutomationBusEvent, { type: "ruleFired" }> = { type: "ruleFired", chatId: chat.id, ruleId: authored.id };
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "automation", chatId: chat.id }],
    frames: async () => {
      await release.promise;
      return [{ channel: "automation", chatId: chat.id, event: fired }];
    },
  });
  await denViewport(page, WIDTH);
  await mount<typeof DenLiveFiresStory>(LIVE_STORY, { chatId: chat.id });
  await openRuleFires(page);
  await expect(page.getByText(DEN_FIRES_EMPTY_TITLE, { exact: true })).toBeVisible();
  await expect.poll(() => socket.attachedChannels()).toContain(`automation:${chat.id}`);

  // The fire lands AFTER the tab is open: a real durable write the served read returns.
  await root.services.automation.runRuleNow({ principal, ruleId: authored.id });
  release.resolve();

  const fires = page.getByRole("list", { name: DEN_RULE_FIRES_LIST_NAME, exact: true });
  await expect(fires.getByRole("listitem")).toHaveCount(1);
  await expect(fires.getByRole("listitem")).toContainText(ROOM_RULE);
});
