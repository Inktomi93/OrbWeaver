// The image edit dialog's reference picker: the room's character avatars and the caller's gallery pictures, from which
// they choose the few the edit should keep the look of. Both lists are reads the wire already serves (`chat.getChat`
// and `assets.listOwned`), so the picker owns only the choice, not a second store: the dialog holds the chosen ids and
// sends them with the instruction. An edit reads each reference as the caller (D298), so an avatar is offered only when
// the caller owns it: a member never sees the host's character pictures.

import type { AssetKind } from "@orb/contracts/assets";
import { ASSET_LIST_LIMIT_MAX, blobUrl } from "@orb/contracts/assets";
import { IMAGE_EDIT_REFERENCES_MAX } from "@orb/contracts/imagery";
import type { AssetId, ChatId } from "@orb/kit/ids";
import { Stack } from "@orb/ui/layout";
import type { MediaGridItem, MediaGridKey } from "@orb/ui/media-grid";
import { MediaGrid } from "@orb/ui/media-grid";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { MutedLine, QueryBoundary } from "#components";
import { SkeletonRows, useSuspenseQueries, useTRPC } from "#data";
import {
  IMAGE_EDIT_REFERENCES_EMPTY_TEXT,
  IMAGE_EDIT_REFERENCES_NAME,
  imageEditAvatarReferenceName,
  imageEditGalleryReferenceName,
  imageEditReferencesCountLabel,
} from "../lib/imagine-names.ts";

/** How many gallery pictures the picker offers: the newest, since an edit rarely wants an old one. */
const GALLERY_OFFER_LIMIT = 24;

/** The kinds a character's avatar asset is stored under. */
const PORTRAIT_KINDS = ["card", "avatar"] as const satisfies readonly AssetKind[];

interface Offered {
  readonly assetId: AssetId;
  readonly item: MediaGridItem;
}

interface ImageEditReferencesProps {
  readonly chatId: ChatId;
  /** The picture being edited: never offered as its own reference. */
  readonly sourceAssetId: AssetId;
  readonly chosen: ReadonlySet<MediaGridKey>;
  readonly onToggle: (assetId: AssetId) => void;
}

export function ImageEditReferences(props: ImageEditReferencesProps): ReactElement {
  return (
    <QueryBoundary fallback={<SkeletonRows count={3} shape="line" />} resetKeys={[props.chatId]}>
      <ReferencePicker {...props} />
    </QueryBoundary>
  );
}

function ReferencePicker({ chatId, sourceAssetId, chosen, onToggle }: ImageEditReferencesProps): ReactElement {
  const trpc = useTRPC();
  const [room, gallery, ownedPortraits] = useSuspenseQueries({
    queries: [
      trpc.chat.getChat.queryOptions({ chatId }),
      trpc.assets.listOwned.queryOptions({ kinds: ["gallery"], limit: GALLERY_OFFER_LIMIT }),
      trpc.assets.listOwned.queryOptions({ kinds: PORTRAIT_KINDS, limit: ASSET_LIST_LIMIT_MAX }),
    ],
  });
  const ownedPortraitIds = new Set(ownedPortraits.data.map((asset) => asset.assetId));

  const avatars: Offered[] = room.data.participants.flatMap((participant) =>
    participant.kind === "character" && participant.avatarAssetId !== null && participant.avatarHash !== null && ownedPortraitIds.has(participant.avatarAssetId)
      ? [
          {
            assetId: participant.avatarAssetId,
            item: { id: participant.avatarAssetId, url: blobUrl(participant.avatarHash), alt: imageEditAvatarReferenceName(participant.displayName) },
          },
        ]
      : [],
  );
  const offeredAvatars = new Set(avatars.map(({ assetId }) => assetId));
  const pictures: Offered[] = gallery.data
    .filter((asset) => !offeredAvatars.has(asset.assetId))
    .map((asset, index) => ({
      assetId: asset.assetId,
      item: { id: asset.assetId, url: blobUrl(asset.hash), animated: asset.animated, alt: imageEditGalleryReferenceName(index + 1) },
    }));
  const offered = [...avatars, ...pictures].filter(({ assetId }) => assetId !== sourceAssetId);

  if (offered.length === 0) {
    return <MutedLine>{IMAGE_EDIT_REFERENCES_EMPTY_TEXT}</MutedLine>;
  }
  return (
    <Stack gap="field">
      <MediaGrid
        items={offered.map(({ item }) => item)}
        ariaLabel={IMAGE_EDIT_REFERENCES_NAME}
        gapToken="row"
        selection={{
          selectedIds: chosen,
          // A pick beyond the most an edit takes does nothing; the count line below says why.
          onToggle: (id): void => {
            const pick = offered.find(({ assetId }) => assetId === id);
            if (pick !== undefined && (chosen.has(id) || chosen.size < IMAGE_EDIT_REFERENCES_MAX)) {
              onToggle(pick.assetId);
            }
          },
        }}
        maxHeight="scrollMdWide"
      />
      <Text voice="gloss">{imageEditReferencesCountLabel(chosen.size, IMAGE_EDIT_REFERENCES_MAX)}</Text>
    </Stack>
  );
}
