// The owner is resolved before storing response-controlled bytes; magic and the live byte cap remain mandatory.
import type { GeneratedAssetStore, StoreAsset } from "@orb/contracts/assets";
import type { GeneratedStoreDeps, StoreGeneratedImage } from "../contract/generated-store.ts";

export function createGeneratedAssetStore(store: StoreAsset): GeneratedAssetStore {
  return (params) => store({ ...params, enforceMagic: true });
}

export function createStoreGeneratedImage(deps: GeneratedStoreDeps): StoreGeneratedImage {
  const store = createGeneratedAssetStore((params) => deps.store({ ...params, maxBytes: deps.maxBytes() }));
  return async (ownerId, bytes, mime, automationDepth): ReturnType<StoreGeneratedImage> =>
    store({ principal: await deps.resolvePrincipal(ownerId), bytes, kind: "generated", mime, automationDepth });
}
