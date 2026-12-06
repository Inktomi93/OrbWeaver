// The words an editor read shows for a word it did not tokenize behind a proxy, keyed by what the proxy said about the
// model, and the log line for a proxy that said nothing. Zero imports, so a test reads the same copy production shows.

/** What a proxy said about one model when asked: loaded, not loaded, or nothing at all. */
export const PROXY_READINESS = ["ready", "stopped", "silent"] as const;
export type ProxyReadiness = (typeof PROXY_READINESS)[number];

/** Why a word's tokenize request is not sent, for each answer the proxy gave; a ready model sends it. Dialling the
 *  model's own server would start it, and an editor read has no turn behind it. */
export const TOKENIZER_GATE_REASONS: Readonly<Record<ProxyReadiness, string | undefined>> = {
  ready: undefined,
  stopped: "the model is not loaded, so its tokenizer is unavailable",
  silent: "the proxy did not answer whether the model is loaded, so its tokenizer is unavailable",
};

/** The start of the warn line for a proxy that did not answer whether `model` is loaded; the transport's own words follow. */
export function proxySilentLine(model: string): string {
  return `the proxy did not say whether ${model} is loaded`;
}
