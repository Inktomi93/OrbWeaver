import type { ProviderId } from "@orb/contracts/inference";
import { BUILTIN_IMAGE_BASE_URLS, presentUrls } from "@orb/contracts/inference";
import type { LookupText } from "@orb/kit/ids";

const IMAGE_BASE_BY_ID = presentUrls(BUILTIN_IMAGE_BASE_URLS);

/** The base URL a connection's image generation is sent to when its built-in row names one apart from the chat base
 *  URL; `undefined` for every other row, a plugin, admin or Custom row included. */
export function builtinImageBaseUrl(providerId: LookupText<ProviderId>): string | undefined {
  return IMAGE_BASE_BY_ID.get(providerId);
}
