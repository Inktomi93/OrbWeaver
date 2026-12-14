// The walks the build and the lenses share: a lens or a build fact that needs nodes takes them as a visitor on one walk
// of each file, never on a walk of its own.
import type { Node, SourceFile } from "@typescript/native/ast";
import type { NativeWorld } from "../native.ts";
import { eachDescendant } from "../native.ts";
import type { AskOrder } from "./options.ts";

/** A lens's share of the one walk of each merged-program file: pure Node, no compiler call. `enter` is called once per
 *  file, in the program's order, and returns the callback for every node below that file's root (parents before
 *  children, as {@link eachDescendant} visits them), or null to skip the file. */
export interface FileVisitor {
  readonly enter: (file: string) => ((node: Node) => void) | null;
}

/** A visitor that hands over what it kept once the walk is done. */
export interface LensVisitor<C> extends FileVisitor {
  readonly done: () => C;
}

/** The run a walk rides: `watched` runs a step as a named phase, which the run's heartbeat shows. */
export interface WalkRun {
  readonly watched: <R>(name: string, work: () => R) => R;
  /** Show `read`'s text as `name` on every heartbeat: a place a counter cannot carry. */
  readonly noted: (name: string, read: () => string) => void;
  /** Print `line` once, as a watch line, when it happens: a heartbeat shows only the state at its beat. */
  readonly warned: (line: string) => void;
  /** The order a pass runs its held asks in. */
  readonly askOrder: AskOrder;
}

/** A walk a lens rides: the build's walk where one runs, else a walk of its own over the merged program's files. */
export interface AnyWalk {
  readonly begin: (run: WalkRun, world: NativeWorld) => FileVisitor;
}

/** What one lens keeps from the walk, read back by the run that began it. A walk has one visitor per run, so sessions
 *  running side by side keep their own. */
export class LensWalk<C> implements AnyWalk {
  readonly #start: (world: NativeWorld, run: WalkRun) => LensVisitor<C>;
  readonly #visitors = new WeakMap<object, LensVisitor<C>>();
  readonly #kept = new WeakMap<object, { readonly value: C }>();

  constructor(start: (world: NativeWorld, run: WalkRun) => LensVisitor<C>) {
    this.#start = start;
  }

  begin(run: WalkRun, world: NativeWorld): FileVisitor {
    const visitor = this.#start(world, run);
    this.#visitors.set(run, visitor);
    return visitor;
  }

  /** What the run's visitor kept. @throws When the run never began this walk: its lens did not name it. */
  read(run: object): C {
    const kept = this.#kept.get(run);
    if (kept !== undefined) {
      return kept.value;
    }
    const visitor = this.#visitors.get(run);
    if (visitor === undefined) {
      throw new Error("a lens read a walk its run did not begin: name the walk in the lens's walks");
    }
    const value = visitor.done();
    this.#kept.set(run, { value });
    return value;
  }
}

/** The callback of every visitor that takes `file`, as one; null when none does. */
export function nodeVisits(visitors: readonly FileVisitor[], file: string): ((node: Node) => void) | null {
  const callbacks = visitors.flatMap((visitor) => visitor.enter(file) ?? []);
  if (callbacks.length === 0) {
    return null;
  }
  return (node): void => {
    for (const callback of callbacks) {
      callback(node);
    }
  };
}

/** Walk each file with every visitor, one traversal for all of them: a run that builds no graph walks for its lenses. */
export function walkVisitors(sources: readonly { readonly file: string; readonly source: SourceFile }[], visitors: readonly FileVisitor[]): void {
  for (const { file, source } of sources) {
    const visit = nodeVisits(visitors, file);
    if (visit !== null) {
      eachDescendant([source], visit);
    }
  }
}
