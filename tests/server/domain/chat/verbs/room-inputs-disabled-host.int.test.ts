// The room settings reads resolve the present host without the consent read: they spend nothing, so a disabled host
// still configures the room and a member keeps the host preset's declarations (Spine-Identity-and-Auth §2c).
// @subject packages/server/src/domain/chat/verbs/resolve-room-inputs.ts

import { expect, test } from "@orb/testkit/node";
import { consentingHostOf, createServerHarness, seedChat, seedChatInvite, seedInvitedChatParticipant } from "@orb/testkit/node/composed";
import { MOOD_CONFIG } from "./turn-lifetimes-macro-data.ts";

test("a member still reads the host preset's pickable macros after an admin disables the host", async () => {
  await using root = await createServerHarness({ startJobs: false });
  const admin = await root.principalFor(root.ownerId);
  const host = await root.principalFor((await root.actor()).id);
  const hostCaller = await root.internalCallerFor(host.userId);
  const preset = await hostCaller.preset.create({ name: "Host mood preset", kind: "custom", config: MOOD_CONFIG });
  await hostCaller.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
  const {
    view: { chat },
  } = await seedChat(root, { principal: host, characterIds: [] });
  const invite = await seedChatInvite(root, { principal: host, chatId: chat.id, input: { invitedHandle: admin.handle } });
  await seedInvitedChatParticipant(root, { principal: admin, inviteId: invite.inviteId });
  const memberCaller = await root.internalCallerFor(admin.userId);
  const pickable = async (): Promise<readonly string[]> => (await memberCaller.chat.getUserMacroPicks({ chatId: chat.id })).macros.map((macro) => macro.name);
  const consentingHost = consentingHostOf(root);

  expect(await pickable()).toEqual(["mood"]);
  expect(await consentingHost(chat.id)).toBe(host.userId);

  await root.services.admin.setEnabled({ principal: admin, userId: host.userId, enabled: false });
  // The host no longer consents to work on its account, and the settings read is unchanged.
  expect(await consentingHost(chat.id)).toBeNull();
  expect(await pickable()).toEqual(["mood"]);
});
