// orb-guard for OpenCode: the same rules as the Claude mod, judged at OpenCode's tool boundary. A refused command or
// code-mode script never runs; the model receives the refusal with the form to use instead.
//
// The rules have one home: the Claude mod's modules under ~/.claude/skills/orb-guard/hooks, read here by absolute
// path so the two guards cannot drift. This adapter owns only what OpenCode spells differently: the shell tool's
// `command` and `workdir`, Code Mode's `code`, a child session as the lane, and a `.git` pointer file for a worktree.
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { Plugin } from "@opencode/plugin";
import { classifyScript } from "/home/inktomi/.claude/skills/orb-guard/hooks/repl.ts";
import type { Repo, Script } from "/home/inktomi/.claude/skills/orb-guard/hooks/repo.ts";
import { addSpawned, runsOf } from "/home/inktomi/.claude/skills/orb-guard/hooks/repo.ts";
import { classify } from "/home/inktomi/.claude/skills/orb-guard/hooks/rules.ts";
import { resolvePath } from "/home/inktomi/.claude/skills/orb-guard/hooks/shell.ts";

/** OpenCode runs a shell command through its `shell` tool; Code Mode runs a script through `execute`. */
const SHELL_TOOLS: ReadonlySet<string> = new Set(["shell", "bash"]);
const CODE_TOOLS: ReadonlySet<string> = new Set(["execute"]);

/** A rule fired. Anything else a guard throws is the guard's own fault, and must not block work. */
class Refusal extends Error {}

/** Why a permission block refused, and the move. OpenCode's deny is final and skips `permission.evaluate`, so the
 *  refusal a lane sees is bare ("Permission denied: shell"); this note is the only place it can learn the reason. */
const LANE_PERMISSIONS = `Permission blocks in this checkout (a refusal reads "Permission denied: <action>" with no reason; this is the reason and the move):
- sudo, su, doas: the toolchain runs unprivileged. Say what needs installing; the owner runs it.
- rm -rf / or ~; mkfs, dd, shutdown, reboot, systemctl, apt, pacman, chown -R /, chmod -R 777 /: system changes are the owner's. Scratch is /tmp/opencode.
- git push --force / -f: a lane never pushes. Commit on your branch and report.
- curl | sh, wget | sh: download it, read it, then run it.
- grep -r / -R / --recursive: use rg; sed -n: use the read tool; sed -i, perl -i, awk -i inplace, tee, truncate: use the edit/write tool.
- bash, sh, python, node or perl with a /home/... path: run the tool through its package.json script.
- ~/.ssh, ~/.gnupg, ~/.aws, ~/.config/gh, keyrings, *id_rsa*, *id_ed25519*, *.env*: credentials and env files are out of bounds; ask the owner.
- the deja CLI and its MCP tool: denied for subagents; your report carries the facts.
- paths outside ~/inktomi-stack, ~/.claude, ~/.config/opencode, ~/.local/share/opencode, ~/.claude-b, ~/.agents, ~/.local/bin, ~/Downloads and /tmp/opencode: work in your worktree; ask before reaching out.
- webfetch and websearch: use the web MCP tools.
- docker compose config: \`docker compose config -q\`, or proj-containers.
- The shell guard's own refusals name their reason already; read it rather than retrying the same shape.`;

interface HookEvent {
  readonly tool: string;
  readonly sessionID: string;
  readonly agent: string;
  readonly input: unknown;
}

const text = (input: unknown, key: string): string | null => {
  if (typeof input !== "object" || input === null) {
    return null;
  }
  const value = (input as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
};

/** The directory this call runs in: the shell's `workdir` when it names one, else the session's checkout. */
const workdirOf = (input: unknown, root: string): string => {
  const workdir = text(input, "workdir");
  return workdir === null ? root : resolvePath(root, workdir);
};

/** Every manifest the guard reads: the root, then one per workspace directory. */
async function manifests(root: string): Promise<string[]> {
  const out = ["package.json"];
  for (const dir of ["packages", "tooling", "tests"]) {
    const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isDirectory()) {
        out.push(`${dir}/${entry.name}/package.json`);
      }
    }
  }
  return out;
}

const stampsOf = async (root: string, names: readonly string[]): Promise<string> => {
  const stamps = await Promise.all(
    names.map(async (name) => {
      const info = await stat(join(root, name)).catch(() => null);
      return info === null ? null : `${name}:${info.mtimeMs}`;
    }),
  );
  return stamps.filter((stamp): stamp is string => stamp !== null).join("|");
};

/** Fold the tools a script's entry file spawns into the script. */
async function foldEntry(root: string, dir: string, script: Script, bins: ReadonlySet<string>): Promise<void> {
  for (const run of [...script.runs]) {
    if (!/\.(?:[cm]?[jt]s|sh)$/.test(run)) {
      continue;
    }
    const path = dir === "" ? run : `${dir}/${run}`;
    script.runs.add(path);
    const entry = await readFile(join(root, path), "utf8").catch(() => null);
    if (entry !== null) {
      addSpawned(script, entry, new Set(bins));
    }
  }
}

/** One manifest's scripts, with the tools each entry file spawns folded in. */
async function scriptsFrom(root: string, manifest: string, body: string, bins: ReadonlySet<string>): Promise<Script[]> {
  const pkg = JSON.parse(body) as { name?: string; scripts?: Record<string, string> };
  const dir = manifest.replace(/\/?package\.json$/, "");
  const scripts: Script[] = [];
  for (const [name, cmd] of Object.entries(pkg.scripts ?? {})) {
    const script: Script = { pkg: manifest === "package.json" ? null : (pkg.name ?? dir), name, cmd, runs: runsOf(cmd) };
    await foldEntry(root, dir, script, bins);
    scripts.push(script);
  }
  return scripts;
}

const repos = new Map<string, Repo>();
const EMPTY_REPO: Repo = { scripts: [], bins: new Set(), stamp: "" };

/** What the repo says about how its tools run: every workspace script and what it executes. Re-read on a manifest edit. */
async function loadRepo(root: string): Promise<Repo> {
  const names = await manifests(root);
  const stamp = await stampsOf(root, names);
  const cached = repos.get(root);
  if (cached !== undefined && cached.stamp === stamp) {
    return cached;
  }
  const bins = new Set((await readdir(join(root, "node_modules/.bin")).catch(() => [])).map(String));
  const perManifest = await Promise.all(
    names.map(async (name) => {
      const body = await readFile(join(root, name), "utf8").catch(() => null);
      return body === null ? [] : scriptsFrom(root, name, body, bins);
    }),
  );
  const repo: Repo = { scripts: perManifest.flat(), bins, stamp };
  repos.set(root, repo);
  return repo;
}

interface Checkout {
  /** The checkout root found above the judged directory. */
  root: string;
  inMain: boolean;
  mainRoot?: string;
}

const parentOf = (dir: string): string => {
  const cut = dir.replace(/\/[^/]+\/?$/, "");
  return cut === "" ? "/" : cut;
};

/** The checkout whose root is exactly `root`, or null when this directory is not one. */
async function checkoutAtRoot(root: string): Promise<Checkout | null> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const dot = entries.find((entry) => entry.name === ".git");
  if (dot === undefined) {
    return null;
  }
  if (dot.isDirectory()) {
    return { root, inMain: true, mainRoot: root };
  }
  const pointer = await readFile(join(root, ".git"), "utf8").catch(() => null);
  const found = pointer === null ? null : /gitdir:\s*(\S+)/.exec(pointer);
  const mainRoot = found === null ? undefined : found[1].replace(/\/\.git\/worktrees\/[^/]+$/, "");
  return { root, inMain: false, ...(mainRoot === undefined ? {} : { mainRoot }) };
}

const MAX_WALK = 40;

/** The checkout containing `dir`: main's `.git` is a directory, a worktree's is a pointer file. The pointer names
 *  main's root, so `git -C <main>` typed from a worktree is judged as main too. */
async function checkoutAt(dir: string): Promise<Checkout> {
  let at = dir;
  for (let depth = 0; depth < MAX_WALK; depth++) {
    const found = await checkoutAtRoot(at);
    if (found !== null) {
      return found;
    }
    const parent = parentOf(at);
    if (parent === at) {
      break;
    }
    at = parent;
  }
  return { root: at, inMain: false };
}

async function judgeCommand(event: HookEvent, command: string, dir: string, lane: string | undefined): Promise<void> {
  const checkout = await checkoutAt(dir);
  const repo = await loadRepo(checkout.root).catch(() => EMPTY_REPO);
  // OpenCode's shell carries no timeout, so the guard's Claude-only "raise the timeout" rule is moot here.
  const verdict = classify(command, { agentId: lane, background: false, timeout: 1, repo, cwd: dir, ...checkout });
  if (verdict.kind === "rewrite") {
    // The rewrite is the mod's behaviour: the filters read a log so the script's real exit code survives.
    if (typeof event.input === "object" && event.input !== null) {
      (event.input as { command?: string }).command = verdict.command;
    }
    return;
  }
  if (verdict.kind !== "pass") {
    // An `ask` has no interactive path from this hook, so it is refused with the reason the person would have read.
    throw new Refusal(`orb-guard: ${verdict.reason}`);
  }
}

function judgeCode(code: string, lane: string | undefined): void {
  const verdict = classifyScript(code, { agentId: lane });
  if (verdict.kind === "deny") {
    throw new Refusal(`orb-guard: ${verdict.reason}`);
  }
}

export default Plugin.define({
  id: "orb-guard",
  async setup(ctx) {
    // A lane's requests carry the permission blocks and their reasons; a configured deny cannot explain itself.
    await ctx.session.hook("context", async (event) => {
      const session = await ctx.session.get({ sessionID: event.sessionID }).catch(() => null);
      if (session === null || session.parentID === undefined) {
        return;
      }
      event.system.push({ type: "text", text: LANE_PERMISSIONS });
    });

    await ctx.tool.hook("execute.before", async (event) => {
      try {
        const session = await ctx.session.get({ sessionID: event.sessionID });
        const lane = session.parentID === undefined ? undefined : event.agent;
        const command = SHELL_TOOLS.has(event.tool) ? text(event.input, "command") : null;
        const code = CODE_TOOLS.has(event.tool) ? text(event.input, "code") : null;
        if (command !== null) {
          await judgeCommand(event, command, workdirOf(event.input, session.location.directory), lane);
        }
        if (code !== null) {
          judgeCode(code, lane);
        }
      } catch (error) {
        if (error instanceof Refusal) {
          throw error;
        }
        // A guard fault must never block work: the tool runs unjudged, the way the mod's hooks fail open.
      }
    });
  },
});
