// Strip mode: these schemas also read stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import { z } from "zod";

export const IMAGE_DETAILS = ["auto", "low", "high"] as const;
export type ImageDetail = (typeof IMAGE_DETAILS)[number];
export const VIDEO_MAX_RESOLUTIONS = ["original", "1080", "720", "480"] as const;
export type VideoMaxResolution = (typeof VIDEO_MAX_RESOLUTIONS)[number];

const DEFAULT_IMAGE_DETAIL = "auto" satisfies ImageDetail;
const DEFAULT_VIDEO_MAX_RESOLUTION = "720" satisfies VideoMaxResolution;

export const attachmentQualitySchema = z
  .object({
    imageDetail: z.enum(IMAGE_DETAILS).catch(DEFAULT_IMAGE_DETAIL).default(DEFAULT_IMAGE_DETAIL),
    videoMaxResolution: z.enum(VIDEO_MAX_RESOLUTIONS).catch(DEFAULT_VIDEO_MAX_RESOLUTION).default(DEFAULT_VIDEO_MAX_RESOLUTION),
  })
  .strip()
  .prefault({});
export type AttachmentQuality = z.infer<typeof attachmentQualitySchema>;
export const DEFAULT_ATTACHMENT_QUALITY: AttachmentQuality = attachmentQualitySchema.parse({});
