// The outbound-image → Anthropic Messages content-block seam, used by the agent-sdk streaming-input prompt and its session
// seed. Bytes ride the shared `NormalizeImageBytes` seam (GIF → first-frame PNG, else PNG-labelled) BEFORE
// base64-encoding — identical to the OpenAI-shaped `data:` URL path, projected onto the Anthropic block
// shape. The block shape is spelled STRUCTURALLY here rather than imported from `@anthropic-ai/sdk`: the
// package does not depend on that SDK (the agent-sdk wire brings its own).

import type { ImageInput } from "@orb/contracts/role-clients";
import { NO_PROVIDER_SECRETS, scrubbedText } from "#backends/http";
import type { AnthImageBlock, AnthImageMediaType } from "#contract";
import { ANTH_IMAGE_MEDIA_TYPES, ProviderError } from "#contract";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";
import { BASE64, parseDataUrl } from "#src/contract/wire-vocabulary.ts";

// The Anthropic wire's OWN closed set of image media types, so the block is assignable to the SDK's
// `ImageBlockParam` without a cast.
function anthImageMediaTypeOf(mime: string): AnthImageMediaType | undefined {
  return ANTH_IMAGE_MEDIA_TYPES.find((candidate) => candidate === mime);
}

function refusedMediaType(mime: string): never {
  throw new ProviderError({
    kind: "invalid",
    retryable: false,
    message: scrubbedText(`the Anthropic wire takes ${ANTH_IMAGE_MEDIA_TYPES.join(", ")} images, not "${mime}"`, NO_PROVIDER_SECRETS),
  });
}

/** A URL or data URL as the Anthropic image block; `null` for a data URL whose media type the wire takes no image of. */
export function anthImageBlockOf(image: string): AnthImageBlock | null {
  const parsed = parseDataUrl(image);
  if (parsed === null) {
    return { type: "image", source: { type: "url", url: image } };
  }
  const mediaType = anthImageMediaTypeOf(parsed.mime);
  return mediaType === undefined ? null : { type: "image", source: { type: "base64", media_type: mediaType, data: parsed.data } };
}

/** An image input as the Anthropic image block, refused up front when its media type is one the wire takes no image of. */
export async function toAnthImageBlock(image: ImageInput, normalize: NormalizeImageBytes): Promise<AnthImageBlock> {
  if (typeof image === "string") {
    return anthImageBlockOf(image) ?? refusedMediaType(parseDataUrl(image)?.mime ?? image);
  }
  const { bytes, mediaType } = await normalize(image);
  return {
    type: "image",
    source: { type: "base64", media_type: anthImageMediaTypeOf(mediaType) ?? refusedMediaType(mediaType), data: Buffer.from(bytes).toString(BASE64) },
  };
}
