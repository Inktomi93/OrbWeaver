// Curated capability rows — local-light. DATA in ONE schema (`capabilityOverrideSchema`), checked at `tsc` through
// `satisfies` and re-parsed at load through `capabilityOverrideSchema`, the schema the curated and measured row modules and the serving-tag overlays parse through. File order is
// composition order (a later row refines an earlier one). Each row reads its model's id from `../models/local-light.ts`.

import { BUILT_IN_EMBED_DIMS, LOCAL_LIGHT_EMBED_DTYPE_DEFAULT, LOCAL_LIGHT_MODELS, LOCAL_TEXT_ENCODING, WIRE } from "@orb/contracts/inference";
import { localLightIdsOf } from "../models/local-light.ts";
import type { ShippedRowInput } from "../rows.ts";

export const localLightExecutionRows = [
  {
    match: { model: ".*", wire: WIRE.localLight },
    embedding: { localTextEncoding: LOCAL_TEXT_ENCODING },
    evidence: {
      dated: "2026-10-10",
      cite: "backends/local-light/text-windows.ts serves declared compatible encoders with the same tokenizer-checked native windows",
    },
  },
] as const satisfies readonly ShippedRowInput[];

export const localLightRows = [
  {
    match: {
      ids: localLightIdsOf([LOCAL_LIGHT_MODELS.encoder]),
      wire: WIRE.localLight,
    },
    kind: "embedding",
    embedding: {
      dims: BUILT_IN_EMBED_DIMS,
      mrl: true,
      maxInputTokens: 8192,
      input: ["text", "image"],
      output: ["vector"],
      instructionAware: false,
      dtype: LOCAL_LIGHT_EMBED_DTYPE_DEFAULT,
    },
    evidence: {
      dated: "2026-10-10",
      cite: "backends/local-light/model-cache.ts serves q8 joint-space weights; text-windows.ts bounds native text passes and pools lossless windows",
    },
  },
  {
    match: { ids: localLightIdsOf([LOCAL_LIGHT_MODELS.encoder]), provider: "local-light" },
    catalog: { name: "Jina CLIP v2", description: "Default. Embeds text and images in one space." },
    kind: "embedding",
  },
  {
    match: {
      ids: localLightIdsOf([LOCAL_LIGHT_MODELS.reranker]),
      provider: "local-light",
    },
    catalog: { name: "Ettin reranker 32M", description: "Default. Best ranking; reads up to 2,048 tokens." },
    kind: "rerank",
    rerank: {
      // The SERVED window, not the model's 7999: its ONNX export runs full attention in every layer, so a pair's
      // CPU time and memory grow quadratically (a 4096-token pair is about 3.9 s and 1.65 GB on 4 cores).
      maxInputTokens: 2048,
      input: ["text"],
      instructionAware: false,
      onnx: {
        head: "sentence-transformers",
        // The quantized files are named per instruction set, not by the dtype suffix, so the file picks the precision.
        dtype: "fp32",
        files: { x64: "model_quint8_avx2", arm64: "model_qint8_arm64" },
        revision: "b33e5ceb5110773ea9cf5e00c9bedc83a8c2afdd",
        dynamicQuantized: true,
      },
    },
    evidence: {
      dated: "2026-10-03",
      cite: "packages/contracts/src/inference/tasks.ts LOCAL_LIGHT_SEED_ROWS; config.json max_position_embeddings 7999; quality, window and cost in the reranker-swap probe results, measured on x64 only (the arm64 file is untested)",
    },
  },
  {
    match: {
      ids: localLightIdsOf([LOCAL_LIGHT_MODELS.lightReranker]),
      provider: "local-light",
    },
    catalog: { name: "Ettin reranker 17M", description: "Lighter and faster, for small machines. Reads up to 2,048 tokens." },
    kind: "rerank",
    rerank: {
      maxInputTokens: 2048,
      input: ["text"],
      instructionAware: false,
      // fp32 on purpose: the quantized 17m mis-ranks the probe's persona and long-range cases.
      onnx: { head: "sentence-transformers", dtype: "fp32", revision: "9e4aa35321a6dd1a43ca313f500c4b4f7cfb5cc6" },
    },
    evidence: {
      dated: "2026-10-03",
      cite: "the light long-window option for a small box; quality and cost in the reranker-swap probe results, measured on x64",
    },
  },
  {
    match: {
      ids: localLightIdsOf([LOCAL_LIGHT_MODELS.earlierReranker]),
      provider: "local-light",
    },
    catalog: { name: "MiniLM reranker", description: "The earlier default. Fastest, but reads only 512 tokens." },
    kind: "rerank",
    rerank: {
      maxInputTokens: 512,
      input: ["text"],
      instructionAware: false,
    },
    evidence: {
      dated: "2026-10-03",
      cite: "the earlier default, still selectable and served exactly as before (fp32 model.onnx); the window is its tokenizer's model_max_length",
    },
  },
] as const satisfies readonly ShippedRowInput[];
