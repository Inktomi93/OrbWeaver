// 4573 — the Den's Rule fires tab: what a rule the familiar authored actually did, read from the host's durable
// fire ledger through the real composed procedure. The row names the rule at its stored name, says the effect from
// the rule's own arms, and names the room it watches (4576) or says it watches every chat; a hand-authored rule's
// fire never appears in it.
// @subject packages/client/src/features/buddy/components/den-fires.tsx

import { armLabel, fireOutcomeView } from "@orb/client/lib";
import type { AutomationBusEvent, RuleOrigin } from "@orb/contracts/automation";
import type { Principal } from "@orb/contracts/identity";
import type { UserBusEvent } from "@orb/contracts/user-bus";
import type { ChatId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { routeOrbSocket, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies, INVALIDATION_PROBE_KEY } from "@orb/testkit/iso";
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

/** How many times the central seam has issued an invalidation for the tRPC path `path`, from the CT probe (4453). */
async function seamReads(page: Page, path: string): Promise<number> {
  const readings = await page.evaluate(
    ([key, wanted]) => {
      const raw: unknown = Reflect.get(globalThis, key);
      return Array.isArray(raw)
        ? raw.flatMap((entry: unknown) => (typeof entry === "object" && entry !== null && Reflect.get(entry, "path") === wanted ? [1] : []))
        : [];
    },
    [INVALIDATION_PROBE_KEY, path] as const,
  );
  return readings.length;
}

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
  // production mount that attaches it, so the story mounts the Den and that band together. The shell's root
  // attaches the owner's `user` room itself, so the override admits both.
  const servedRooms = ({ ref }: { readonly ref: { readonly channel: string } }): null | ReturnType<typeof trpcError> =>
    ref.channel === "automation" || ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" });
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES, { "stream.attach": servedRooms, "stream.detach": servedRooms });

  // A fire now announces on TWO planes: the chat's own automation room, and the OWNER's user room for the
  // ledger the Den reads (4621). The band attaches the chat room, exactly as a tab with the Den and a chat both
  // open does; the shell's root attaches the user room. The frames are scripted at the socket edge and held until
  // the durable fire has landed, so the tab is open and the ledger is empty when the events arrive.
  const release = Promise.withResolvers<void>();
  const fired: Extract<AutomationBusEvent, { type: "ruleFired" }> = { type: "ruleFired", chatId: chat.id, ruleId: authored.id };
  const ledgerMoved: UserBusEvent = { type: "firesChanged", ruleId: authored.id };
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "automation", chatId: chat.id }, { channel: "user" }],
    frames: async () => {
      await release.promise;
      return [
        { channel: "automation", chatId: chat.id, event: fired },
        { channel: "user", event: ledgerMoved },
      ];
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

// 4621 — the chat room's own copy of a fire still moves the room's surfaces, but it is NOT the owner ledger's
// signal: the ledger moves from the user-room `firesChanged` alone. A tab hearing both rooms would otherwise
// re-read one durable ledger twice for one fire.
test("a chat room's own fire does not drive the owner's fire ledger", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-rule-fires-chat-only", []);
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

  const servedRooms = ({ ref }: { readonly ref: { readonly channel: string } }): null | ReturnType<typeof trpcError> =>
    ref.channel === "automation" || ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" });
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES, { "stream.attach": servedRooms, "stream.detach": servedRooms });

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
  await mount<typeof DenLiveFiresStory>(LIVE_STORY, { chatId: chat.id, probeInvalidations: true });
  await openRuleFires(page);
  await expect(page.getByText(DEN_FIRES_EMPTY_TITLE, { exact: true })).toBeVisible();
  await expect.poll(() => socket.attachedChannels()).toContain(`automation:${chat.id}`);
  const ledgerReadsBefore = await seamReads(page, "automation.listBuddyFires");

  await root.services.automation.runRuleNow({ principal, ruleId: authored.id });
  release.resolve();

  // The room's frame WAS handled: its rule projection moved. The ledger, however, was not read on its account,
  // and the durable row that exists stays unseen until the owner-room signal arrives.
  await expect.poll(() => seamReads(page, "automation.listRules")).toBeGreaterThan(0);
  expect(await seamReads(page, "automation.listBuddyFires")).toBe(ledgerReadsBefore);
  await expect(page.getByText(DEN_FIRES_EMPTY_TITLE, { exact: true })).toBeVisible();
});

// 4621 — the Den opened ALONE. There is no chat surface, so no automation room is attached and a chat-less rule has
// no room at all; the owner's user room is the only live feed the ledger has. The fire must land with no remount
// and no reconnect — a reconnect gap-heal would make the claim look true while the live path stayed broken, so the
// probe pins that the ledger moved exactly ONCE, from the one event, after the read baseline.
test("a fire reaches a Den opened with no chat, through the owner's user room alone", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-rule-fires-owner-room", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const principal = await root.principalFor(root.ownerId);
  const authored = await root.services.automation.createRule({
    principal,
    chatId: null,
    name: BUDDY_RULE,
    trigger: TRIGGER,
    predicateCel: null,
    actions: [...ACTIONS],
    timeZone: UTC_TIME_ZONE,
    origin: "buddy",
  });
  await root.services.automation.setRuleEnabled({ principal, ruleId: authored.id, enabled: true });

  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  // The frame is held until the durable fire has landed, so the tab is open and the ledger is empty when the
  // owner's event arrives.
  const release = Promise.withResolvers<void>();
  const ledgerMoved: UserBusEvent = { type: "firesChanged", ruleId: authored.id };
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "user" }],
    frames: async () => {
      await release.promise;
      return [{ channel: "user", event: ledgerMoved }];
    },
  });
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, { probeInvalidations: true });
  await openRuleFires(page);
  await expect(page.getByText(DEN_FIRES_EMPTY_TITLE, { exact: true })).toBeVisible();
  await expect.poll(() => socket.attachedChannels()).toContain("user");
  const readsBefore = await seamReads(page, "automation.listBuddyFires");

  await root.services.automation.runRuleNow({ principal, ruleId: authored.id });
  release.resolve();

  const fires = page.getByRole("list", { name: DEN_RULE_FIRES_LIST_NAME, exact: true });
  await expect(fires.getByRole("listitem")).toHaveCount(1);
  await expect(fires.getByRole("listitem")).toContainText(BUDDY_RULE);
  // One event, one re-read: a reconnect's blanket gap-heal would have invalidated the ledger a second time.
  expect(await seamReads(page, "automation.listBuddyFires")).toBe(readsBefore + 1);
});
