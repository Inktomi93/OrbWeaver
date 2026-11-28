// A chat-scoped rule on `asset.created` that generates an image does not re-fire on the picture it makes: the store
// carries the arm's child cascade depth onto `asset.created`, and the resolver reads it back.
// @subject packages/server/src/domain/automation/substrate/fact-resolver.ts
// @subject packages/server/src/domain/assets/verbs/store.ts
// @subject packages/server/src/domain/imagery/persistence/generate-core.ts
// @subject packages/server/src/domain/automation/verbs/runtime-ops.ts

import { AUTOMATION_DEPTH_HARD_CAP } from "@orb/contracts/chat";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect } from "@orb/testkit/node";
import { makeAssetBytes } from "@orb/testkit/node/composed";
import { enabledRule } from "../runtime.fixtures.ts";
import type { PortraitFixture } from "./dispatch.fixtures.ts";
import { portraits, portraitTest } from "./dispatch.fixtures.ts";

// One image per fire a rule could get: every generation stores bytes the CAS has not seen, so each one raises its own
// `asset.created`, and a loop that is not bounded by depth runs on until the supply is gone.
const IMAGE_SUPPLY = AUTOMATION_DEPTH_HARD_CAP + 3;

async function drawingRule(portrait: PortraitFixture, matchAutomationEvents: boolean): Promise<Awaited<ReturnType<typeof enabledRule>>> {
  const { root, character } = portrait;
  const principal = await root.principalFor(root.ownerId);
  const { chat } = await root.services.chat.startChat({ principal, characterIds: [character.id], opening: "none" });
  for (let i = 0; i < IMAGE_SUPPLY; i += 1) {
    portrait.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  }
  return await enabledRule(root, {
    chatId: chat.id,
    name: "Draws when a picture lands",
    trigger: { bus: "domain", type: "asset.created" },
    matchAutomationEvents,
    // A loop past the depth guard would stop here instead of running for the whole hour.
    maxFiresPerHour: 6,
    actions: [{ type: "generate_image", mode: "free", prompt: "a lighthouse at dusk", n: 1, useAvatarReference: false, reuse: "never", quiet: true }],
  });
}

async function humanUploadsAPicture(portrait: PortraitFixture): Promise<void> {
  const { root } = portrait;
  const principal = await root.principalFor(root.ownerId);
  await root.services.assets.store({
    automationDepth: 0,
    principal,
    kind: "card",
    mime: "image/png",
    bytes: makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)),
  });
  await root.settleBackground();
}

portraitTest("a chat-scoped asset.created rule that generates an image does not re-fire on its own picture", async ({ portrait }) => {
  const { root } = portrait;
  const principal = await root.principalFor(root.ownerId);
  const rule = await drawingRule(portrait, false);
  await humanUploadsAPicture(portrait);
  // The positive control: the rule fired on the human upload and its picture landed.
  expect(await portraits(root)).toHaveLength(1);
  expect((await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome)).toEqual(["fired"]);
});

portraitTest("the same rule opted into automation events climbs to the hard depth cap and stops", async ({ portrait }) => {
  const { root } = portrait;
  const principal = await root.principalFor(root.ownerId);
  const rule = await drawingRule(portrait, true);
  await humanUploadsAPicture(portrait);
  const outcomes = (await root.services.automation.listFires({ principal, ruleId: rule.id })).map((fire) => fire.outcome);
  expect(outcomes.toSorted()).toEqual([...Array.from({ length: AUTOMATION_DEPTH_HARD_CAP }, () => "fired"), "depth_refused"].toSorted());
});
