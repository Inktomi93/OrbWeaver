// The dtype axis of the built-in encoder, read by the resolver (which states the dtype a deployment serves) and by the
// local-light backend (which loads it).

import type { DataType } from "@huggingface/transformers";
import type { LocalLightEmbedDtype } from "@orb/contracts/inference";
import { LOCAL_LIGHT_EMBED_DTYPE_DEFAULT } from "@orb/contracts/inference";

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

// Typed over the knob's own vocabulary and returned as the library's union, so a dtype the knob admits that the library
// cannot load fails `tsc` here.
export function resolveEmbedDtype(configured: LocalLightEmbedDtype | undefined): DataType {
  return configured ?? LOCAL_LIGHT_EMBED_DTYPE_DEFAULT;
}
