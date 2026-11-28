// An owned picture becomes a background without a second upload: the kind-filtered list offers every owned picture used as
// a gallery, generated or background image, and adopting one records the background use the settings write demands.
// @subject packages/server/src/domain/assets/verbs/adopt-as-background.ts
// @subject packages/server/src/domain/assets/persistence/queries.ts
// @subject packages/server/src/transport/trpc/routers/assets.ts
import { ASSET_LIST_LIMIT_MAX } from "@orb/contracts/assets";
import { mintBackgroundEntryId } from "@orb/contracts/settings";
import { expect, test } from "@orb/testkit/node";
import { magicBytes } from "@orb/testkit/node/helpers";

const PNG = "image/png";

test("a gallery picture and a generated picture list under the picker's kinds, adopt as backgrounds, and then pass the settings write", async ({
  ids,
  ownerCaller,
  harness,
  otherCaller,
  services,
}) => {
  const owner = await harness.principalFor(harness.ownerId);
  const store = (kind: "gallery" | "generated" | "document", bytes: Uint8Array, mime: string): ReturnType<typeof services.assets.store> =>
    services.assets.store({ automationDepth: 0, principal: owner, bytes, kind, mime, enforceMagic: true });
  const gallery = await store("gallery", magicBytes("png"), PNG);
  const generated = await store("generated", magicBytes("jpeg"), "image/jpeg");
  const notes = await store("document", new TextEncoder().encode("a plain text document"), "text/plain");

  const picker = await ownerCaller.assets.listOwned({ kinds: ["gallery", "generated", "background"], limit: ASSET_LIST_LIMIT_MAX });
  expect(picker.map((row) => row.assetId).toSorted()).toEqual([gallery.assetId, generated.assetId].toSorted());
  expect(picker.find((row) => row.assetId === gallery.assetId)?.kinds).toEqual(["gallery"]);
  // Control: the document is an owned asset, so its absence from the picker is the kind filter and not an empty library.
  expect((await ownerCaller.assets.listOwned({ limit: ASSET_LIST_LIMIT_MAX })).map((row) => row.assetId)).toContain(notes.assetId);

  const entryFor = (picture: { readonly assetId: typeof gallery.assetId; readonly hash: string; readonly mime: string }): Record<string, unknown> => ({
    entryId: mintBackgroundEntryId(ids.uuid()),
    assetId: picture.assetId,
    assetHash: picture.hash,
    mime: picture.mime,
    name: "From your images",
  });
  const patchFor = (picture: Parameters<typeof entryFor>[0]): Record<string, unknown> => ({
    backgroundLibrary: [entryFor(picture)],
    backgroundImageKind: "asset",
    backgroundAssetId: picture.assetId,
    backgroundAssetHash: picture.hash,
    backgroundAssetMime: picture.mime,
  });

  // Before the adoption the write is refused: the picture is not used as a background.
  await expect(ownerCaller.settings.updateUserSettingsSection({ section: "appearance", patch: patchFor({ ...gallery, mime: PNG }) })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });

  const adopted = await ownerCaller.assets.adoptAsBackground({ assetId: gallery.assetId });
  expect(adopted).toMatchObject({ assetId: gallery.assetId, hash: gallery.hash, mime: PNG });
  expect(
    (await ownerCaller.assets.listOwned({ kinds: ["background"], limit: ASSET_LIST_LIMIT_MAX })).map((row) => ({ id: row.assetId, kinds: row.kinds })),
  ).toEqual([{ id: gallery.assetId, kinds: ["gallery", "background"] }]);
  const saved = await ownerCaller.settings.updateUserSettingsSection({ section: "appearance", patch: patchFor(adopted) });
  expect(saved.config.appearance).toMatchObject({ backgroundImageKind: "asset", backgroundAssetId: gallery.assetId });

  // Adopting twice is the same use, and a foreign or non-picture asset is refused without recording anything.
  await ownerCaller.assets.adoptAsBackground({ assetId: gallery.assetId });
  await expect(otherCaller.assets.adoptAsBackground({ assetId: generated.assetId })).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(ownerCaller.assets.adoptAsBackground({ assetId: notes.assetId })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect((await ownerCaller.assets.listOwned({ kinds: ["background"], limit: ASSET_LIST_LIMIT_MAX })).map((row) => row.assetId)).toEqual([gallery.assetId]);
});
