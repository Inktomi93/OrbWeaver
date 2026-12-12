// The message protocol between the local-light host (`backends/local-light/worker-cache.ts`) and its worker
// thread (`backends/local-light/model-worker.ts`). Every value here crosses `postMessage`, so it stays structured-cloneable.

import type { LocalTextEncoding, RerankOnnx } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import type { ProviderErrorInit } from "#src/contract/errors.ts";
import type { InferenceLog, LocalLightModelSlot, LocalLightRerankServing } from "#src/contract/runtime.ts";

export type LocalLightLogLevel = keyof InferenceLog;

const LOCAL_LIGHT_TEXT_EMBED_OPS = ["embedTexts", "embedClipTexts"] as const;
/** The model-cache members that embed text: a text encoder, or a CLIP text tower. */
export type LocalLightTextEmbedOp = (typeof LOCAL_LIGHT_TEXT_EMBED_OPS)[number];

/** One model-cache call, named by the cache member it runs. Images cross as bytes only: a string image is a URL
 *  or path the worker would fetch or read outside the server thread's egress firewall. */
export type LocalLightWorkerCall =
  | {
      readonly op: LocalLightTextEmbedOp;
      readonly modelId: ModelId;
      readonly texts: readonly string[];
      readonly encoding: LocalTextEncoding | undefined;
    }
  | {
      readonly op: "scorePairs";
      readonly modelId: ModelId;
      readonly query: string;
      readonly documents: readonly string[];
      readonly serving: LocalLightRerankServing;
    }
  | { readonly op: "embedImages"; readonly modelId: ModelId; readonly images: readonly Uint8Array[] }
  | { readonly op: "preload"; readonly modelId: ModelId; readonly slot: LocalLightModelSlot; readonly onnx: RerankOnnx | undefined };

/** A thrown value as it crosses the thread boundary: a `ProviderError` keeps every field. */
export type LocalLightWorkerFailure = { readonly kind: "provider"; readonly init: ProviderErrorInit } | { readonly kind: "error"; readonly message: string };

export type LocalLightWorkerValue =
  | { readonly op: "embedTexts" | "embedClipTexts" | "embedImages"; readonly value: Float32Array[] }
  | { readonly op: "scorePairs"; readonly value: number[] }
  | { readonly op: "preload"; readonly value: null };

export type LocalLightHostMessage = { readonly type: "call"; readonly id: number; readonly call: LocalLightWorkerCall } | { readonly type: "close" };

export type LocalLightWorkerMessage =
  | ({ readonly type: "reply"; readonly id: number; readonly loadFailed: boolean } & LocalLightWorkerValue)
  | { readonly type: "failure"; readonly id: number; readonly loadFailed: boolean; readonly failure: LocalLightWorkerFailure }
  | { readonly type: "log"; readonly level: LocalLightLogLevel; readonly fields: Record<string, unknown>; readonly message: string };
