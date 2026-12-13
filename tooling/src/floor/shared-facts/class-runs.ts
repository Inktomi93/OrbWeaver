// The class runs a shared cluster owns inside one piece of class text, read the same way by `orb/no-hand-spelled-cluster`
// and the `class-cluster-to-constant` codemod that moves them, so the codemod rewrites exactly what the rule refuses.
// A run is the cluster's tokens next to each other in any order; each token belongs to at most one run, and a larger
// cluster claims its tokens before a smaller one it contains.
//
// No imports: a codemod workflow loads this file in the transform sandbox, which has no Node built-ins.

/** A named class cluster: a constant whose value is two or more class tokens. */
export interface ClassCluster {
  readonly name: string;
  readonly classes: ReadonlySet<string>;
}

/** One run of a cluster's tokens, as offsets into the text it was found in. */
export interface ClassRun<C extends ClassCluster = ClassCluster> {
  readonly start: number;
  readonly end: number;
  readonly cluster: C;
}

/** The clusters largest first, the order {@link classRuns} claims tokens in. */
export const largestFirst = <C extends ClassCluster>(clusters: readonly C[]): readonly C[] =>
  clusters.toSorted((left, right) => right.classes.size - left.classes.size);

/**
 * The runs of `text` in order. `clusters` must be largest first. The cluster named in `claimed` is the constant the
 * text declares: it is not a run of itself, and the smaller clusters it spells by hand are.
 */
export function classRuns<C extends ClassCluster>(text: string, clusters: readonly C[], claimed?: string): readonly ClassRun<C>[] {
  const tokens = [...text.matchAll(/\S+/gu)].map((match) => ({ text: match[0], start: match.index, end: match.index + match[0].length }));
  const taken = tokens.map(() => false);
  const runs: ClassRun<C>[] = [];
  for (const cluster of clusters.filter(({ name }) => name !== claimed)) {
    const size = cluster.classes.size;
    for (let index = 0; index + size <= tokens.length; index += 1) {
      const window = tokens.slice(index, index + size);
      const free = window.every((_, offset) => taken[index + offset] === false);
      if (free && new Set(window.map((token) => token.text)).size === size && window.every((token) => cluster.classes.has(token.text))) {
        window.forEach((_, offset) => {
          taken[index + offset] = true;
        });
        runs.push({ start: window[0]?.start ?? 0, end: window[size - 1]?.end ?? 0, cluster });
        index += size - 1;
      }
    }
  }
  return runs.toSorted((left, right) => left.start - right.start);
}
