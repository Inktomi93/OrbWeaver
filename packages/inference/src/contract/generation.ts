// Image output shared by standalone image generation and inline chat completions.

interface GeneratedImageBase {
  /** Relative tool/file part order in the original completion, before the result arrays split it. */
  readonly partOrdinal?: number | undefined;
  readonly thoughtSignature?: string | undefined;
  readonly mediaType: string | undefined;
  /** Inline chat replies only: the character offset in the completion's accumulated reply text at which this picture
   *  arrived, so a consumer can splice it where the model put it. Absent on standalone generation, which has no prose.
   *  A hint, not a guarantee: the consumer may rewrite those bytes before the splice, so it clamps. */
  readonly atChars?: number | undefined;
}

export type GeneratedImage = GeneratedImageBase &
  ({ readonly url: string; readonly base64?: undefined } | { readonly url?: undefined; readonly base64: string });
