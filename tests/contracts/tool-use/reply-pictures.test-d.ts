// A turn's reply links only a room picture's host-owned ids: `attachReplyPictures` takes `HostOwnedAssetId`, which a
// plain `AssetId` does not fit, and only a room call of `generatePicture` answers that brand.
import type { GeneratedPicture, GeneratePicture, GeneratePictureParams, RoomPicture, RoomPictureParams } from "@orb/contracts/imagery";
import type { ChatToolExecutionData } from "@orb/contracts/tool-use";
import type { AssetId, HostOwnedAssetId } from "@orb/kit/ids";
import { expectTypeOf, test } from "vitest";

declare const attachReplyPictures: ChatToolExecutionData["attachReplyPictures"];
declare const plainAsset: AssetId;
declare const hostOwnedAsset: HostOwnedAssetId;
declare const generatePicture: GeneratePicture<AbortSignal>;
declare const roomParams: RoomPictureParams & { readonly signal: AbortSignal };
declare const anyScopeParams: GeneratePictureParams & { readonly signal: AbortSignal };

test("the reply takes a host-owned picture and refuses a plain asset id", () => {
  attachReplyPictures([hostOwnedAsset]);
  // @ts-expect-error a plain asset id carries no proof the turn's host owns it
  attachReplyPictures([plainAsset]);
  expectTypeOf<AssetId>().not.toExtend<HostOwnedAssetId>();
  expectTypeOf<HostOwnedAssetId>().toExtend<AssetId>();
});

test("only a room picture answers host-owned ids", () => {
  expectTypeOf(generatePicture(roomParams)).toEqualTypeOf<Promise<RoomPicture>>();
  expectTypeOf(generatePicture(anyScopeParams)).toEqualTypeOf<Promise<GeneratedPicture>>();
  expectTypeOf<GeneratedPicture["images"][number]["assetId"]>().not.toExtend<HostOwnedAssetId>();
});
