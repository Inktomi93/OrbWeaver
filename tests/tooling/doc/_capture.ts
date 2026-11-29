// Run a doc command and keep what it printed: stdout lines and stderr lines apart, plus its exit code. A verb's
// output is what a caller reads, so a test asserts it through the real `runDocCommand`.
import { parseDocCommand, runDocCommand } from "../../../tooling/src/doc/index.ts";
import { installOutputSink } from "../../../tooling/src/floor/cli/log.ts";

export interface Captured {
  readonly code: number;
  readonly out: readonly string[];
  readonly err: readonly string[];
}

/** `pnpm doc <argv…>` against `root`, in process. */
export function runDoc(root: string, argv: readonly string[]): Captured {
  const out: string[] = [];
  const err: string[] = [];
  const release = installOutputSink({ line: (text) => out.push(text), warn: (text) => err.push(text) });
  try {
    return { code: runDocCommand(parseDocCommand(argv), root), out, err };
  } finally {
    release();
  }
}
