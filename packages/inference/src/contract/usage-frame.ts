// The one rule for a cache axis of an OpenAI-shaped usage frame: the details object states it, and where that is silent
// the Anthropic-style top-level count does (NanoGPT reports a Claude write only there, `docs/law/nanogpt-api-surface.md`,
// Prompt caching). Shared by the chat usage mapper (`packages/inference/src/backends/openai-compat/usage.ts`) and the image
// reply's accounting (`packages/inference/src/plan/media.ts`), so a model reads the same on a chat turn and an image turn.

/** The cache read and write counts a frame states, `null` where it states none. */
export function cacheAxesOf(frame: {
  readonly detailRead: number | null | undefined;
  readonly detailWrite: number | null | undefined;
  readonly topRead: number | null | undefined;
  readonly topWrite: number | null | undefined;
}): { readonly read: number | null; readonly write: number | null } {
  return { read: frame.detailRead ?? frame.topRead ?? null, write: frame.detailWrite ?? frame.topWrite ?? null };
}
