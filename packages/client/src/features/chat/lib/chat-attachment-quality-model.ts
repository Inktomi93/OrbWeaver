import type { AttachmentQuality, ImageDetail, VideoMaxResolution } from "@orb/contracts/inference";
import { attachmentQualitySchema, IMAGE_DETAILS, VIDEO_MAX_RESOLUTIONS } from "@orb/contracts/inference";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { SelectOption } from "@orb/ui/select/items";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

const IMAGE_LABELS: Record<ImageDetail, string> = { auto: "Auto", low: "Low", high: "High" };
const VIDEO_LABELS: Record<VideoMaxResolution, string> = { original: "Original", "1080": "1080p", "720": "720p", "480": "480p" };
export const IMAGE_DETAIL_ITEMS: readonly SelectOption[] = IMAGE_DETAILS.map((value) => ({ value, label: IMAGE_LABELS[value] }));
export const VIDEO_RESOLUTION_ITEMS: readonly SelectOption[] = VIDEO_MAX_RESOLUTIONS.map((value) => ({ value, label: VIDEO_LABELS[value] }));
export const ATTACHMENT_QUALITY_LABELS: Record<keyof AttachmentQuality, string> = {
  imageDetail: "Image detail",
  videoMaxResolution: "Video maximum resolution",
};

function formatQuality(value: unknown): string {
  const quality = attachmentQualitySchema.parse(value);
  return `${ATTACHMENT_QUALITY_LABELS.imageDetail}: ${IMAGE_LABELS[quality.imageDetail]} · ${ATTACHMENT_QUALITY_LABELS.videoMaxResolution}: ${VIDEO_LABELS[quality.videoMaxResolution]}`;
}

export const ATTACHMENT_QUALITY_KEYS = ["attachmentQuality"] as const;
export const ATTACHMENT_QUALITY_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG["chat-behavior"], "attachments", {
  leaves: { "attachment-quality": { formatValue: formatQuality } },
});
