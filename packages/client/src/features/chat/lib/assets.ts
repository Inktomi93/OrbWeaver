import { BLOB_ROUTE } from "@orb/contracts/assets";

/** The URL for the `portrait` (2:3 smart-cropped) variant. A sibling to {@link blobUrl}, not an option
 *  bag on it — existing avatar call sites pass a bare hash and must stay untouched. */
export function blobPortraitUrl(hash: string, width: number): string {
  return `${BLOB_ROUTE}/${hash}?v=portrait&w=${width}`;
}

/** The URL for the `banner` (3:1 smart-cropped) variant. */
export function blobBannerUrl(hash: string, width: number): string {
  return `${BLOB_ROUTE}/${hash}?v=banner&w=${width}`;
}
