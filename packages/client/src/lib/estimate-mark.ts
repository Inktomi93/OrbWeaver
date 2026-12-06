// The one mark an estimated figure wears on every surface (a cost a route's price estimated, a count the client or a
// stopped call estimated, a day built from approximate message dates), in one import-free module so a spec's node side can
// import it.

/** Prefixes a figure that was estimated rather than reported. */
export const ESTIMATE_MARK = "~";

/** `figure` with {@link ESTIMATE_MARK} in front when it was estimated. */
export function markEstimate(figure: string, estimated: boolean): string {
  return estimated ? `${ESTIMATE_MARK}${figure}` : figure;
}
