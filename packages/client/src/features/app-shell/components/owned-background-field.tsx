// The own-images background source: a grid of the pictures the owner already holds as a gallery image, a generated image or
// an earlier background, so one becomes a backdrop without a download and a second upload. A pick asks the server to record
// the background use (the settings write refuses a background entry whose asset is not used as one) and hands the caller a
// ready `BackgroundLibraryEntry`, the same shape the upload and web-address sources hand up.

import { blobUrl } from "@orb/contracts/assets";
import type { BackgroundLibraryEntry } from "@orb/contracts/settings";
import { mintBackgroundEntryId } from "@orb/contracts/settings";
import { Button } from "@orb/ui/button";
import { EmptyState } from "@orb/ui/empty-state";
import { Icon, Images } from "@orb/ui/icons";
import { Stack } from "@orb/ui/layout";
import type { MediaGridItem } from "@orb/ui/media-grid";
import { MediaGrid } from "@orb/ui/media-grid";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { ReactElement } from "react";
import type { Trpc } from "#data";
import { QueryErrorState, SkeletonRows, useIds, useInvalidation, useTRPC } from "#data";
import { surfaceDeferredFailure, timeLib } from "#lib";
import { useAdoptAsBackground, useOwnedBackgrounds } from "../hooks/use-owned-backgrounds.ts";
import { OWNED_BACKGROUND_EMPTY_TEXT, OWNED_BACKGROUND_GRID_NAME, OWNED_BACKGROUND_LOAD_MORE_NAME, ownedBackgroundTileName } from "../lib/app-shell-names.ts";

type OwnedAsset = inferOutput<Trpc["assets"]["listOwned"]>[number];

const THUMB_WIDTH = 96;
const SKELETON_ROWS = 3;

/** The library row's name: an image has no name of its own, so the row carries the day it was uploaded. */
function entryName(asset: OwnedAsset): string {
  return `Image from ${timeLib.formatDate(asset.uploadedAt)}`;
}

function toTile(asset: OwnedAsset, index: number): MediaGridItem {
  return {
    id: asset.assetId,
    url: blobUrl(asset.hash),
    thumbUrl: `${blobUrl(asset.hash)}?w=${THUMB_WIDTH}`,
    animated: asset.animated,
    alt: ownedBackgroundTileName(index + 1, asset.kinds),
  };
}

export interface OwnedBackgroundFieldProps {
  /** Fired with the library entry for the picked image — the caller persists it (append + select) via its form. */
  readonly onPicked: (entry: BackgroundLibraryEntry) => void;
}

/** The owned-images grid. It reads when mounted, so the source costs nothing until its disclosure opens. */
export function OwnedBackgroundField({ onPicked }: OwnedBackgroundFieldProps): ReactElement {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const ids = useIds();
  const owned = useOwnedBackgrounds({ trpc }, null);
  const adopt = useAdoptAsBackground({ trpc, invalidation });

  if (owned.error !== null && owned.items.length === 0) {
    return <QueryErrorState label="your images" onRetry={owned.refetch} />;
  }
  if (owned.isPending) {
    return <SkeletonRows count={SKELETON_ROWS} shape="line" />;
  }
  if (owned.isEmpty) {
    return <EmptyState action={null} icon={<Icon icon={Images} size="lg" />} title={OWNED_BACKGROUND_EMPTY_TEXT} />;
  }

  const pick = (item: MediaGridItem): void => {
    const asset = owned.items.find((candidate) => candidate.assetId === item.id);
    if (asset === undefined || adopt.isPending) {
      return;
    }
    adopt.mutate(
      { assetId: asset.assetId },
      {
        onSuccess: (adopted): void =>
          onPicked({
            entryId: mintBackgroundEntryId(ids.uuid()),
            assetId: adopted.assetId,
            assetHash: adopted.hash,
            mime: adopted.mime,
            name: entryName(asset),
          }),
      },
    );
  };

  return (
    <Stack gap="field">
      <MediaGrid
        ariaLabel={OWNED_BACKGROUND_GRID_NAME}
        width="full"
        maxHeight="scrollMd"
        items={owned.items.map(toTile)}
        minCellWidth={THUMB_WIDTH}
        onActivate={pick}
      />
      {owned.hasNextPage ? (
        <Button
          self="start"
          variant="outline"
          size="sm"
          loading={owned.isFetchingNextPage}
          onClick={(): void => {
            owned.loadMore().catch(surfaceDeferredFailure);
          }}
          type="button"
        >
          {OWNED_BACKGROUND_LOAD_MORE_NAME}
        </Button>
      ) : null}
    </Stack>
  );
}
