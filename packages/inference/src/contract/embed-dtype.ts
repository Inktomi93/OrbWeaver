// The dtype axis of the built-in encoder, read by the resolver (which states the dtype a deployment serves) and by the
// local-light backend (which loads it).

import type { DataType } from "@huggingface/transformers";

// The encoder is quantized to bound its memory.
const DEFAULT_EMBED_DTYPE: DataType = "q8";

// Total over the lib's own union, so a dtype the lib adds fails `tsc` here until it is listed.
const DATA_TYPES = {
  auto: true,
  fp32: true,
  fp16: true,
  q8: true,
  int8: true,
  uint8: true,
  q4: true,
  bnb4: true,
  q4f16: true,
  q2: true,
  q2f16: true,
  q1: true,
  q1f16: true,
} satisfies Record<DataType, true>;

export function isDataType(value: string | undefined): value is DataType {
  return value !== undefined && Object.hasOwn(DATA_TYPES, value);
}

export function resolveEmbedDtype(configured: string | undefined): DataType {
  return isDataType(configured) ? configured : DEFAULT_EMBED_DTYPE;
}
