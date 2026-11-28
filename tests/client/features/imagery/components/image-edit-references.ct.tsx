// @subject packages/client/src/features/imagery/components/image-edit-references.tsx
// @subject packages/client/src/features/imagery/hooks/use-image-edit-commit.tsx
// The image edit dialog offers the room's character avatars and the owner's gallery pictures as references: choosing
// one sends its asset with the edit, the count says how many of the most are chosen, and an edit with none chosen
// sends none.

import type { ImageSubject } from "@orb/client/state";
import { IMAGE_EDIT_REFERENCES_MAX } from "@orb/contracts/imagery";
import type { AssetId, ChatId } from "@orb/kit/ids";
import { routeTrpc, SECTION_PROCEDURES, SHELL_MOUNT_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { CorpusPlayback } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import {
  IMAGE_EDIT_INSTRUCTION_NAME,
  IMAGE_EDIT_NAME,
  IMAGE_EDIT_REFERENCES_EMPTY_TEXT,
  IMAGE_EDIT_REFERENCES_NAME,
  imageEditAvatarReferenceName,
  imageEditGenerateLabel,
  imageEditReferencesCountLabel,
} from "#client/features/imagery/lib/imagine-names.ts";
import type { ImageEditShellStory } from "./_image-edit-stories.tsx";

const READS = [
  "persona.list",
  "notifications.list",
  "plugin.listCommands",
  "databank.bankHealth",
  "rosterPreset.count",
  "connection.list",
  "connection.listBindings",
  "imagery.readProvenance",
  "chat.getChat",
  "assets.listOwned",
] as const;
const STORY = "tests/client/features/imagery/components/_image-edit-stories/ImageEditShellStory";
const INSTRUCTION = "Keep her look, in the rain.";
const OWNED_LIMIT = 50;

type Root = Awaited<ReturnType<typeof createCorpusHarness>>;

/** A room whose character wears an avatar, that avatar's asset and the character's name, and another owned picture to edit. */
async function roomWithAvatar(root: Root): Promise<{
  readonly chatId: ChatId;
  readonly avatar: { readonly assetId: AssetId; readonly name: string };
  readonly source: AssetId;
}> {
  const caller = await root.internalCallerFor(root.ownerId);
  const owned = await caller.assets.listOwned({ limit: OWNED_LIMIT });
  for (const room of (await caller.chat.listChats({ limit: 100 })).items) {
    for (const participant of (await caller.chat.getChat({ chatId: room.id })).participants) {
      const avatarId = participant.avatarAssetId;
      const source = owned.find((asset) => asset.assetId !== avatarId);
      if (participant.kind === "character" && avatarId !== null && participant.avatarHash !== null && source !== undefined) {
        return { chatId: room.id, avatar: { assetId: avatarId, name: participant.displayName }, source: source.assetId };
      }
    }
  }
  throw new Error("The corpus must hold a room whose character wears an avatar, and another owned picture");
}

test("choosing a character avatar as the reference sends it with the edit, and an edit with none chosen sends none", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const { chatId, avatar, source } = await roomWithAvatar(root);
  const sent: unknown[] = [];
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...SHELL_MOUNT_PROCEDURES, ...READS]),
    // The server answers the edit as it would; the test only reads what the dialog sent.
    ...serveCorpusProcedures(caller, ["imagery.editImage"], (input) => {
      sent.push(input);
    }),
  });
  const subject: ImageSubject = { assetId: source, chatId, url: "/census-image.png", alt: "Census image", dims: { w: 64, h: 64 } };
  await mount<typeof ImageEditShellStory>(STORY, { subject });

  const edit = page.getByRole("dialog", { name: IMAGE_EDIT_NAME, exact: true });
  const grid = edit.getByRole("grid", { name: IMAGE_EDIT_REFERENCES_NAME, exact: true });
  const avatarCell = grid.getByRole("gridcell", { name: imageEditAvatarReferenceName(avatar.name), exact: true });
  await expect(edit.getByText(imageEditReferencesCountLabel(0, IMAGE_EDIT_REFERENCES_MAX), { exact: true })).toBeVisible();
  await edit.getByRole("textbox", { name: IMAGE_EDIT_INSTRUCTION_NAME, exact: true }).fill(INSTRUCTION);

  await avatarCell.click();
  await expect(avatarCell).toHaveAttribute("aria-selected", "true");
  await expect(edit.getByText(imageEditReferencesCountLabel(1, IMAGE_EDIT_REFERENCES_MAX), { exact: true })).toBeVisible();
  await edit.getByRole("button", { name: imageEditGenerateLabel(false), exact: true }).click();
  await expect.poll(() => sent).toEqual([{ sourceAssetId: source, instruction: INSTRUCTION, chatId, referenceAssetIds: [avatar.assetId] }]);

  // Positive control: choosing the avatar again lifts it, and the next edit carries no references.
  await avatarCell.click();
  await expect(avatarCell).toHaveAttribute("aria-selected", "false");
  await edit.getByRole("button", { name: imageEditGenerateLabel(false), exact: true }).click();
  await expect.poll(() => sent).toHaveLength(2);
  expect(sent[1]).toEqual({ sourceAssetId: source, instruction: INSTRUCTION, chatId });
});

type Caller = Awaited<ReturnType<Root["internalCallerFor"]>>;

// The shared corpus room, as its host and as its member. The host is whoever the room read says it is, never assumed.
async function sharedRoomViewers(root: Root, corpus: CorpusPlayback): Promise<{ readonly chatId: ChatId; readonly host: Caller; readonly member: Caller }> {
  const memberId = corpus.memberIdentities?.sharedMember.viewer.userId;
  const room = corpus.reads["chat.getChat"].find(({ output }) => output.participants.some((person) => person.userId === memberId))?.output;
  if (memberId === undefined || room === undefined) {
    throw new Error("The corpus has no shared human room");
  }
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { localMultiUser: true } });
  // The multi-user toggle is read when a caller is built, so both callers are made after it is set.
  const owner = await root.internalCallerFor(root.ownerId);
  const guest = await root.internalCallerFor(memberId);
  const ownerIsHost = (await owner.chat.getChat({ chatId: room.id })).viewerIsHost;
  return { chatId: room.id, host: ownerIsHost ? owner : guest, member: ownerIsHost ? guest : owner };
}

test("a room member is offered no avatar they do not own, while the host is offered the room's character avatars", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const { chatId, host, member } = await sharedRoomViewers(root, corpus);
  const avatars = (await host.chat.getChat({ chatId })).participants.filter(
    (participant) => participant.kind === "character" && participant.avatarAssetId !== null && participant.avatarHash !== null,
  );
  const hostAvatarIds = new Set(avatars.map((participant) => participant.avatarAssetId));
  const source = (await host.assets.listOwned({ limit: OWNED_LIMIT })).find((asset) => !hostAvatarIds.has(asset.assetId));
  if (avatars.length === 0 || source === undefined) {
    throw new Error("The shared room must seat a character with an avatar, and the host must own another picture");
  }
  const subject: ImageSubject = { assetId: source.assetId, chatId, url: "/census-image.png", alt: "Census image", dims: { w: 64, h: 64 } };
  for (const [viewer, offered] of [
    [host, true],
    [member, false],
  ] as const) {
    await routeTrpc(page, serveCorpusProcedures(viewer, [...SECTION_PROCEDURES, ...SHELL_MOUNT_PROCEDURES, ...READS]));
    const mounted = await mount<typeof ImageEditShellStory>(STORY, { subject });
    const edit = page.getByRole("dialog", { name: IMAGE_EDIT_NAME, exact: true });
    // The picker has settled once it shows its chosen-count line or its empty line; absence counts only after that.
    await expect(
      edit
        .getByText(IMAGE_EDIT_REFERENCES_EMPTY_TEXT, { exact: true })
        .or(edit.getByText(imageEditReferencesCountLabel(0, IMAGE_EDIT_REFERENCES_MAX), { exact: true })),
    ).toBeVisible();
    for (const avatar of avatars) {
      await expect(edit.getByRole("gridcell", { name: imageEditAvatarReferenceName(avatar.displayName), exact: true })).toHaveCount(offered ? 1 : 0);
    }
    await mounted.unmount();
  }
});
