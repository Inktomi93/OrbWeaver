import type { ProviderDef } from "@orb/contracts/inference";
import { WIRE_DEFS } from "@orb/contracts/inference";
import type { LocalLightPrefetchTarget } from "../contract/backend-lifetimes.ts";
import type { Resolved } from "../contract/resolved.ts";
import type { EmbeddingExecution } from "../contract/roles.ts";
import { embedRequestTimeoutMs, LOCAL_ENCODER_PROBE_TIMEOUT_MS } from "../contract/roles.ts";
import type { LocalLightModelSlot } from "../contract/runtime.ts";

/** The backend loader admits Hub identities only; application data never selects a filesystem path. */
export function requiresHubModelId(provider: ProviderDef): boolean {
  return provider.routes.some((route) => WIRE_DEFS[route.wire].runtime === "in-process");
}

/** Managed markers and their system-token accounting apply to a protocol that owns compaction. */
export function supportsManagedCompaction(connection: Pick<Resolved, "wire">): boolean {
  return WIRE_DEFS[connection.wire].managesCompaction;
}

/** Runtime route facts only; the embeddings domain still owns probing and packaged-vector lookup. */
export function embeddingExecution(connection: Pick<Resolved, "wire" | "features">): EmbeddingExecution {
  const local = WIRE_DEFS[connection.wire].runtime === "in-process";
  return { widthProbeTimeoutMs: local ? LOCAL_ENCODER_PROBE_TIMEOUT_MS : embedRequestTimeoutMs(connection.features), seedVectors: local };
}

/** The in-process model a resolved slot loads, or `null` when the route runs elsewhere: what a warm-up or a readiness
 *  read asks for, read from the route's wire runtime and the model's capability, never from the provider id. A
 *  reranker carries its capability `rerank.onnx`, so the warm-up loads exactly what the first request will. */
export function localLightTargetOf(resolved: Pick<Resolved, "wire" | "model" | "capability">, slot: LocalLightModelSlot): LocalLightPrefetchTarget | null {
  if (WIRE_DEFS[resolved.wire].runtime !== "in-process") {
    return null;
  }
  const onnx = resolved.capability.kind === "rerank" ? resolved.capability.rerank.onnx : undefined;
  return { slot, modelId: resolved.model, ...(onnx === undefined ? {} : { onnx }) };
}
