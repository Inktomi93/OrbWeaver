// What a bash script may run. Built-ins come from one closed record, and the host commands each answer to one agent
// action, which the host re-checks per call.
import type { AgentAction } from "@orb/contracts/identity";
import type { CommandName } from "just-bash";
import type { HostCommand } from "./contract/index.ts";

/** Interpreters a model reaches for that the workbench does not have; each answers with the JavaScript runtimes it does
 *  have, instead of the interpreter's own line about a bundle the workbench never ships. */
export const ABSENT_INTERPRETERS = ["python3", "python"] as const;

/** The command names the interpreter turns off: sqlite3 runs a second WASM runtime and stays out. */
type RefusedBuiltin = "sqlite3";

// A record, not a list: a just-bash bump that adds a built-in fails the typecheck here until someone decides on it.
const BUILTINS = {
  alias: true,
  awk: true,
  base64: true,
  basename: true,
  bash: true,
  cat: true,
  chmod: true,
  clear: true,
  column: true,
  comm: true,
  cp: true,
  cut: true,
  date: true,
  diff: true,
  dirname: true,
  du: true,
  echo: true,
  egrep: true,
  env: true,
  expand: true,
  expr: true,
  false: true,
  fgrep: true,
  file: true,
  find: true,
  fold: true,
  grep: true,
  gunzip: true,
  gzip: true,
  head: true,
  help: true,
  history: true,
  hostname: true,
  "html-to-markdown": true,
  join: true,
  jq: true,
  ln: true,
  ls: true,
  md5sum: true,
  mkdir: true,
  mktemp: true,
  mv: true,
  nl: true,
  od: true,
  paste: true,
  printenv: true,
  printf: true,
  pwd: true,
  readlink: true,
  rev: true,
  rg: true,
  rm: true,
  rmdir: true,
  sed: true,
  seq: true,
  sh: true,
  sha1sum: true,
  sha256sum: true,
  sleep: true,
  sort: true,
  split: true,
  stat: true,
  strings: true,
  tac: true,
  tail: true,
  tar: true,
  tee: true,
  time: true,
  timeout: true,
  touch: true,
  tr: true,
  tree: true,
  true: true,
  unalias: true,
  unexpand: true,
  uniq: true,
  wc: true,
  whoami: true,
  which: true,
  xan: true,
  xargs: true,
  yes: true,
  yq: true,
  zcat: true,
} as const satisfies Record<Exclude<CommandName, RefusedBuiltin>, true>;

/** The built-ins a script may run. */
export const BASH_BUILTINS: readonly Exclude<CommandName, RefusedBuiltin>[] = Object.keys(BUILTINS) as (keyof typeof BUILTINS)[];

/** The agent action each host command takes. */
export const HOST_COMMAND_ACTION = {
  js: "test-run",
  check: "build",
  build: "build",
  run: "test-run",
  git: "workspace-write",
  logs: "test-run",
} as const satisfies Record<HostCommand, AgentAction>;

/** The agent action a finished run takes to keep its /work changes, and the name its refusal line gives them. */
export const RUN_CHANGES = { action: "workspace-write", name: "/work changes" } as const satisfies { readonly action: AgentAction; readonly name: string };

/** Where a compile writes its output, relative to /work: the toolchain's own default output directory, which the
 *  compiler never reads as source. */
export const BUILD_OUTPUT_DIRECTORY = ".orb-plugin/build";

/** The `logs` argument that reads the user's installed plugin's log instead of a run's output. */
export const LOGS_PLUGIN_ARG = "plugin";

/** The names a script calls each host command by. `node` answers as `js`, since a model reaches for it first. */
export const HOST_COMMAND_NAMES = {
  js: ["js", "node"],
  check: ["check"],
  build: ["build"],
  run: ["run"],
  git: ["git"],
  logs: ["logs"],
} as const satisfies Record<HostCommand, readonly string[]>;
