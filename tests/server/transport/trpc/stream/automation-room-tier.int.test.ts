// The automation room hands a member only the room-visible chips and the host the whole bus, and it reads the tier
// again for every event: a host handoff in mid-stream moves each socket to its new tier on the very next event.
// @subject packages/server/src/transport/trpc/stream/sources/automation.ts

import type { AutomationBusEvent } from "@orb/contracts/automation";
import { QUICK_REPLY_MODES } from "@orb/contracts/automation";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import { vi } from "vitest";
import { admit, openDevice, openRoom } from "./_held-room.ts";

const typesOf = (events: readonly AutomationBusEvent[]): readonly string[] => events.map(({ type }) => type);

test("a member receives only the chips, and a host handoff moves each socket to its new tier on the next event", async () => {
  await using room = await openRoom();
  const memberSeat = await admit(room, "automation-member");
  const member = await room.root.principalFor(memberSeat.id);
  const hostDevice = await openDevice(room, room.hostSeat);
  const memberDevice = await openDevice(room, memberSeat);
  const { chatId } = room;
  const publish = (event: AutomationBusEvent): void => room.root.app.liveBuses.automation.publishAutomationEvent(event);
  const ruleId = room.root.ids.typeId(ID_PREFIX.automationRule);
  const chip = (label: string): AutomationBusEvent => ({
    type: "quickReplySurfaced",
    chatId,
    source: { kind: "rule", ruleId },
    choices: [{ label, sendText: label, mode: QUICK_REPLY_MODES[0] }],
  });
  const chipLabels = (events: readonly AutomationBusEvent[]): readonly string[] =>
    events.flatMap((event) => (event.type === "quickReplySurfaced" ? event.choices.map(({ label }) => label) : []));

  // `on()` registers the bus listener inside this call, so a counted subscription is a live one.
  let subscribed = 0;
  const subscribe = room.root.app.liveBuses.automation.subscribeAutomation;
  const observation = vi.spyOn(room.root.app.liveBuses.automation, "subscribeAutomation").mockImplementation((id, signal): ReturnType<typeof subscribe> => {
    subscribed += 1;
    return subscribe.call(room.root.app.liveBuses.automation, id, signal);
  });
  try {
    await hostDevice.attachAutomation();
    await memberDevice.attachAutomation();
    await expect.poll(() => subscribed).toBe(2);

    // The chip follows the host-only event on the same bus, so the member's chip is proof its pump passed the
    // host-only event and dropped it.
    publish({ type: "ruleFired", chatId, ruleId });
    publish(chip("first"));
    await hostDevice.waitForAutomation((events) => chipLabels(events).includes("first"));
    await memberDevice.waitForAutomation((events) => chipLabels(events).includes("first"));
    expect(typesOf(hostDevice.automationEvents)).toEqual(["ruleFired", "quickReplySurfaced"]);
    expect(typesOf(memberDevice.automationEvents)).toEqual(["quickReplySurfaced"]);

    // The roster swaps atomically: the member now hosts and the old host is a member, on sockets opened before it.
    await room.root.services.chat.nominateHostHandoff({ principal: room.host, chatId, userId: member.userId });
    await room.root.services.chat.acceptHostHandoff({ principal: member, chatId });
    publish({ type: "ruleErrored", chatId, ruleId });
    publish(chip("second"));
    await hostDevice.waitForAutomation((events) => chipLabels(events).includes("second"));
    await memberDevice.waitForAutomation((events) => chipLabels(events).includes("second"));
    expect(typesOf(memberDevice.automationEvents)).toEqual(["quickReplySurfaced", "ruleErrored", "quickReplySurfaced"]);
    expect(typesOf(hostDevice.automationEvents)).toEqual(["ruleFired", "quickReplySurfaced", "quickReplySurfaced"]);
  } finally {
    observation.mockRestore();
    await hostDevice.close();
    await memberDevice.close();
  }
});
