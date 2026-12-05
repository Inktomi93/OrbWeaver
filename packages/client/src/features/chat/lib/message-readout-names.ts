// The metadata row's readout words, in one import-free module so a spec's node side can import them.

/** Prefixes a cost a route's price estimated rather than the provider reported. */
export const ESTIMATED_COST_MARK = "~";

/** Names an estimated cost after its figure. */
export const ESTIMATED_COST_WORD = "estimated";

/** One modality's share of a side of a reply's tokens ("audio 40"). */
export function modalityTokensLabel(modality: string, tokens: number): string {
  return `${modality} ${String(tokens)}`;
}
