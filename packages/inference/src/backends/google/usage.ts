// GenerateContent usage is parsed before the SDK's absent-field → zero conversion. Its reported total
// includes prompt, candidates and thoughts; modality lists are partial and cannot substitute for totals.
import type { TokenDetails, TokenUsage } from "@orb/contracts/inference";
import { modalitySchema, reasoningUsageOf } from "@orb/contracts/inference";
import { z } from "zod";

const count = z.number().int().nonnegative().optional().catch(undefined);
const modalityCount = z.object({ modality: z.string(), tokenCount: z.number().int().nonnegative() }).strip();
const rawUsageSchema = z
  .object({
    promptTokenCount: count,
    candidatesTokenCount: count,
    thoughtsTokenCount: count,
    totalTokenCount: count,
    cachedContentTokenCount: count,
    toolUsePromptTokenCount: count,
    promptTokensDetails: z.array(modalityCount).optional().catch(undefined),
    candidatesTokensDetails: z.array(modalityCount).optional().catch(undefined),
    cacheTokensDetails: z.array(modalityCount).optional().catch(undefined),
  })
  .strip();
const responseIdentitySchema = z.object({ modelVersion: z.string().min(1).optional() }).strip();

export function googleServedModelOf(body: unknown): string | null {
  const parsed = responseIdentitySchema.safeParse(body);
  return parsed.success ? (parsed.data.modelVersion ?? null) : null;
}

const servedTierSchema = z.object({ serviceTier: z.string().min(1) }).strip();

/** The service tier `usageMetadata` says served the request, or `null` when the reply names none. */
export function googleServiceTierOf(raw: unknown): string | null {
  return servedTierSchema.safeParse(raw).data?.serviceTier ?? null;
}

export function googleTokenUsageOf(raw: unknown): TokenUsage {
  const parsed = rawUsageSchema.safeParse(raw);
  const usage = parsed.success ? parsed.data : undefined;
  const prompt = usage?.promptTokenCount;
  const total = usage?.totalTokenCount;
  const candidates = usage?.candidatesTokenCount;
  const thoughts = usage?.thoughtsTokenCount;
  const toolPrompt = usage?.toolUsePromptTokenCount;
  // SDK input includes the separately reported tool-use prompt. Do not subtract prompt alone when that
  // extra input is present: only the explicit candidates/thoughts sum proves output in that case.
  const derivedOutput =
    total !== undefined && prompt !== undefined && total >= prompt && (toolPrompt === undefined || toolPrompt === 0) ? total - prompt : null;
  return {
    tokensIn: prompt === undefined ? null : prompt + (toolPrompt ?? 0),
    tokensOut: candidates !== undefined && thoughts !== undefined ? candidates + thoughts : derivedOutput,
    ...reasoningUsageOf(thoughts, "measured"),
    cacheReadTokens: usage?.cachedContentTokenCount ?? null,
    // GenerateContent reports implicit reads, not cache-creation billing. Explicit cache storage is a
    // separate endpoint and must not become an invented write charge on this generation.
    cacheWriteTokens: parsed.success ? 0 : null,
  };
}

export function googleTokenDetailsOf(raw: unknown): TokenDetails | null {
  const parsed = rawUsageSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const { promptTokensDetails, candidatesTokensDetails, cacheTokensDetails } = parsed.data;
  const details = {
    ...(promptTokensDetails === undefined ? {} : { input: modalityCountsOf(promptTokensDetails) }),
    ...(candidatesTokensDetails === undefined ? {} : { output: modalityCountsOf(candidatesTokensDetails) }),
    ...(cacheTokensDetails === undefined ? {} : { cacheRead: modalityCountsOf(cacheTokensDetails) }),
  };
  return Object.keys(details).length > 0 ? details : null;
}

// The embedContent / batchEmbedContents raw reply, not the Interactions usage shape: the installed SDK leaves usage
// undefined but retains this actual API response in `response.body`. It spells its per-modality list
// `promptTokenDetails`, where a generate reply spells it `promptTokensDetails`. Each field reads on its own.
const embedUsageSchema = z
  .object({
    usageMetadata: z
      .object({
        promptTokenCount: z.number().int().nonnegative().optional().catch(undefined),
        promptTokenDetails: z.array(modalityCount).optional().catch(undefined),
      })
      .strip()
      .optional(),
  })
  .strip();

/** What an embed reply reports of its input: the token count and the input modalities, each `null` when the reply reports
 *  none (`gemini-embedding-001` reports no usage at all). */
export function googleEmbedUsageOf(body: unknown): { readonly promptTokens: number | null; readonly tokenDetails: TokenDetails | null } {
  const usage = embedUsageSchema.safeParse(body).data?.usageMetadata;
  return {
    promptTokens: usage?.promptTokenCount ?? null,
    tokenDetails: usage?.promptTokenDetails === undefined ? null : { input: modalityCountsOf(usage.promptTokenDetails) },
  };
}

function modalityCountsOf(counts: readonly z.infer<typeof modalityCount>[]): NonNullable<TokenDetails["input"]> {
  return counts.flatMap((detail) => {
    // DOCUMENT is PDF/file input in the shared vocabulary. UNSPECIFIED is not a modality fact;
    // dropping only that entry preserves every known member of this explicitly partial list.
    const modality = modalitySchema.safeParse(detail.modality === "DOCUMENT" ? "file" : detail.modality.toLowerCase());
    return modality.success ? [{ modality: modality.data, tokens: detail.tokenCount }] : [];
  });
}
