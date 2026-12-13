// The class runs a shared cluster owns inside one piece of class text, read the same way by `orb/no-hand-spelled-cluster`
// and the `class-cluster-to-constant` codemod that moves them, so the codemod rewrites exactly what the rule refuses.
// A run is the cluster's tokens anywhere in the text, each once; each token belongs to at most one run. Runs whose
// tokens sit next to each other are claimed first, largest cluster first. A scattered run (the cluster's tokens split
// by the site's own) is claimed next, largest first; between scattered candidates of one size, the one whose tokens sit
// nearest the front wins. Tailwind's sorted order puts the display and direction utilities first, so
// `flex flex-col items-center gap-field` is a field stack that centers its items, never a field row.
//
// No imports: a codemod workflow loads this file in the transform sandbox, which has no Node built-ins.

/** A named class cluster: a constant whose value is two or more class tokens. */
export interface ClassCluster {
  readonly name: string;
  readonly classes: ReadonlySet<string>;
}

/** Where one class token sits in the text it was read from. */
export interface ClassToken {
  readonly start: number;
  readonly end: number;
}

/** One run of a cluster's tokens: their places in the text, in text order, and the span from the first to the last. */
export interface ClassRun<C extends ClassCluster = ClassCluster> {
  readonly start: number;
  readonly end: number;
  readonly tokens: readonly ClassToken[];
  readonly cluster: C;
}

/** The clusters largest first, the order {@link classRuns} claims tokens in. */
export const largestFirst = <C extends ClassCluster>(clusters: readonly C[]): readonly C[] =>
  clusters.toSorted((left, right) => right.classes.size - left.classes.size);

interface Token extends ClassToken {
  readonly text: string;
}

const runOf = <C extends ClassCluster>(cluster: C, tokens: readonly Token[]): ClassRun<C> => ({
  start: tokens[0]?.start ?? 0,
  end: tokens.at(-1)?.end ?? 0,
  tokens: tokens.map(({ start, end }) => ({ start, end })),
  cluster,
});

// The free token indexes that spell `cluster`, each class once at its first free place, or undefined when one is missing.
function scatteredIndexes(cluster: ClassCluster, tokens: readonly Token[], taken: readonly boolean[]): readonly number[] | undefined {
  const indexes: number[] = [];
  for (const name of cluster.classes) {
    const index = tokens.findIndex((token, at) => token.text === name && taken[at] === false);
    if (index === -1) {
      return undefined;
    }
    indexes.push(index);
  }
  return indexes.toSorted((left, right) => left - right);
}

const frontFirst = (left: readonly number[], right: readonly number[]): number => {
  const differs = left.findIndex((index, at) => index !== right[at]);
  return differs === -1 ? 0 : (left[differs] ?? 0) - (right[differs] ?? 0);
};

/**
 * The runs of `text` in order. `clusters` must be largest first. The cluster named in `claimed` is the constant the
 * text declares: it is not a run of itself, and the smaller clusters it spells by hand are.
 */
export function classRuns<C extends ClassCluster>(text: string, clusters: readonly C[], claimed?: string): readonly ClassRun<C>[] {
  const tokens: readonly Token[] = [...text.matchAll(/\S+/gu)].map((match) => ({ text: match[0], start: match.index, end: match.index + match[0].length }));
  const taken = tokens.map(() => false);
  const claim = (indexes: readonly number[]): void => {
    for (const index of indexes) {
      taken[index] = true;
    }
  };
  const open = clusters.filter(({ name }) => name !== claimed);
  const runs: ClassRun<C>[] = [];
  for (const cluster of open) {
    const size = cluster.classes.size;
    for (let index = 0; index + size <= tokens.length; index += 1) {
      const window = tokens.slice(index, index + size);
      const free = window.every((_, offset) => taken[index + offset] === false);
      if (free && new Set(window.map((token) => token.text)).size === size && window.every((token) => cluster.classes.has(token.text))) {
        claim(window.map((_, offset) => index + offset));
        runs.push(runOf(cluster, window));
        index += size - 1;
      }
    }
  }
  for (const size of [...new Set(open.map((cluster) => cluster.classes.size))]) {
    const sized = open.filter((cluster) => cluster.classes.size === size);
    for (let found = true; found; ) {
      const candidates = sized.flatMap((cluster) => {
        const indexes = scatteredIndexes(cluster, tokens, taken);
        return indexes === undefined ? [] : [{ cluster, indexes }];
      });
      const [best] = candidates.toSorted((left, right) => frontFirst(left.indexes, right.indexes));
      found = best !== undefined;
      if (best !== undefined) {
        claim(best.indexes);
        runs.push(
          runOf(
            best.cluster,
            best.indexes.flatMap((index) => tokens[index] ?? []),
          ),
        );
      }
    }
  }
  return runs.toSorted((left, right) => left.start - right.start);
}
