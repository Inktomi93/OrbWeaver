// The normalized "why did generation stop?" vocabulary: a closed tuple with a SQL CHECK on
// `message_variants.finish_reason`. It lives in contracts because a db CHECK cannot import the server. The raw upstream
// word rides `stop_reason` as opaque provenance beside it; the raw→normalized folds live in the package
// (`finishReasonOfV4` in `packages/inference/src/contract/chat.ts`, `agentSdkFinishReasonOf` in
// `packages/inference/src/backends/agent-sdk/verify.ts`), where `other` is a named arm for a recognised-but-unclassified
// value, never a fallthrough.

import { z } from "zod";

export const NORMALIZED_FINISH_REASONS = ["stop", "length", "filter", "tool", "other"] as const;
export type NormalizedFinishReason = (typeof NORMALIZED_FINISH_REASONS)[number];
export const normalizedFinishReasonSchema = z.enum(NORMALIZED_FINISH_REASONS) satisfies z.ZodType<NormalizedFinishReason>;
