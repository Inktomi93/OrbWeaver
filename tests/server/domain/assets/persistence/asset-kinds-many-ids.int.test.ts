// Reading the kinds of more assets than one statement can bind answers for every id: the stored asset among them
// keeps its kind, and an id with no row stays absent.
// @subject packages/db/src/query/asset-kinds.ts

import { loadAssetKinds } from "@orb/db/query";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import { makeAssetBytes, seedAsset, signedInBox } from "@orb/testkit/node/composed";

// One past SQLite's 32,766 bound variables in the id list.
const ID_COUNT = 32_767;

test("an asset's kinds read beside more ids than one statement binds", async () => {
  await using box = await signedInBox();
  const principal = await box.principalFor(box.ownerId);
  const { stored } = await seedAsset(box, {
    automationDepth: 0,
    principal,
    kind: "gallery",
    mime: "image/png",
    bytes: makeAssetBytes(box.idSource.typeId(ID_PREFIX.asset)),
  });
  const unheld = Array.from({ length: ID_COUNT }, () => box.idSource.typeId(ID_PREFIX.asset));

  const kinds = await loadAssetKinds(box.db, [...unheld, stored.assetId]);

  expect({ size: kinds.size, stored: kinds.get(stored.assetId) }).toEqual({ size: 1, stored: ["gallery"] });
});
