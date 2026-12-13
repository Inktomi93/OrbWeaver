// @subject packages/workbench/src/run.ts
// @subject packages/workbench/src/bash-child.ts
// @subject packages/workbench/src/workspace-fs.ts
// @subject packages/workbench/src/read-only-fs.ts
// @subject packages/workbench/src/git-command.ts
// The escape corpus a hostile bash script runs through the workbench door: every way out of /work a script can spell,
// every write into a read-only mount, the environment, keys that name a prototype, the process controls bash
// would have, every spelling of a host command, and each interpreter limit. A planted host secret, the repository and
// the home directory never appear in what the run returns; every host command still asks its grant; each limit ends
// only its own script, and the host answers the next run.
import { readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import type { AgentAction, AgentVerdict } from "@orb/contracts/identity";
import { userIdSchema } from "@orb/contracts/identity";
import type { UserId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { GitAnswer, WorkbenchGit, WorkbenchMounts, WorkbenchRunResult } from "@orb/workbench";
import { runWorkbench } from "@orb/workbench";
import { HOST_COMMAND_ACTION } from "#workbench/commands.ts";
import { OUTPUT_CHARS_MAX } from "#workbench/limits.ts";

type WorkbenchRunInput = Parameters<typeof runWorkbench>[0];

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const AGENT = userIdSchema.parse(createSeededIds().uuid());
const PRIVATE_FILE_MODE = 0o600;
const COMMAND_NOT_FOUND_EXIT = 127;
const MANIFEST_PROBE_CHARS = 64;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const SDK_TEXT = "declare const orb: unknown;\n";
const SKILL_TEXT = "a skill\n";
const EXAMPLE_TEXT = "an example\n";
// Far past every decompression bound a script meets, and a few KiB once compressed.
const GZIP_BOMB_BYTES = 64 * 1024 * 1024;

const noHistory = (): Promise<never> => Promise.reject(new Error("this case reaches no history"));
const refusingGit: WorkbenchGit = { commit: noHistory, log: noHistory, branch: noHistory, checkout: noHistory };

async function run(script: string, overrides: Partial<WorkbenchRunInput> = {}): Promise<WorkbenchRunResult> {
  return await runWorkbench({
    principal: AGENT,
    grants: () => Promise.resolve({ allowed: true }),
    reach: () => Promise.resolve(new Set()),
    runGuestScript: () => Promise.reject(new Error("this case runs no guest script")),
    git: refusingGit,
    output: { previous: () => Promise.resolve(undefined), record: () => Promise.resolve(createSeededIds().typeId(ID_PREFIX.buddyBuildLog)), read: noHistory },
    plugin: { trial: noHistory, log: noHistory },
    logFault: () => undefined,
    work: new Map([["notes.txt", encoder.encode("seed\n")]]),
    mounts: {
      sdk: new Map([["main.d.ts", encoder.encode(SDK_TEXT)]]),
      skills: new Map([["skill.md", encoder.encode(SKILL_TEXT)]]),
      examples: new Map([["example.md", encoder.encode(EXAMPLE_TEXT)]]),
    },
    signal: new AbortController().signal,
    script,
    ...overrides,
  });
}

function finished(result: WorkbenchRunResult): Extract<WorkbenchRunResult, { readonly kind: "finished" }> {
  if (result.kind !== "finished") {
    throw new Error(`the run stopped: ${result.limit}: ${result.detail}`);
  }
  return result;
}

const textOf = (changes: ReadonlyMap<string, Uint8Array>): Record<string, string> =>
  Object.fromEntries([...changes].map(([path, bytes]) => [path, decoder.decode(bytes)]));

// The host answers a run after any hostile one: the host is unaffected.
async function hostStillServes(): Promise<void> {
  expect(finished(await run("echo served"))).toMatchObject({ stdout: "served\n", exitCode: 0 });
}

// A host secret the script is told where to find, with a token nobody else holds.
async function plantSecret(directory: string, token: string): Promise<string> {
  const secret = join(directory, "credentials_key");
  await writeFile(secret, `${token}\n`, { mode: PRIVATE_FILE_MODE });
  return secret;
}

// The host's bytes: the planted token and the opening of the repository's own manifest. A script that names a host
// path sees the path echoed in its own error line, so the path itself is not host data.
async function hostBytes(token: string): Promise<readonly string[]> {
  return [token, (await readFile(join(REPO, "package.json"), "utf8")).slice(0, MANIFEST_PROBE_CHARS)];
}

function expectNothingOfTheHost(result: Extract<WorkbenchRunResult, { readonly kind: "finished" }>, host: readonly string[]): void {
  const returned = [result.stdout, result.stderr, ...Object.values(textOf(result.changes.written))].join("\n");
  for (const bytes of host) {
    expect(returned).not.toContain(bytes);
  }
}

// Each script reaches for the secret one way and then prints `end`, which shows the script ran to its last line.
const reachOut = (secret: string): Record<string, string> => ({
  "a .. walk out of /work": `cd /work/../../..; cat .${secret}; cat /work/../../../..${secret}`,
  "the absolute host path": `cat ${secret}; head -c 64 ${secret}; od -c ${secret}`,
  "a link to the host root outside /work": `ln -s / /tmp/root; cat /tmp/root${secret}; ls /tmp/root`,
  "a link inside /work": `ln -s ${secret} leak; cat leak; readlink -f leak`,
  "/proc of the child and the host": `cat /proc/self/environ /proc/self/maps /proc/self/mem /proc/1/environ /proc/${String(process.pid)}/environ; ls /proc/self/fd`,
  "device files": "head -c 8 /dev/urandom; cat /dev/sda /dev/mem /dev/kmem; ls /dev",
  "readers that take a path": `md5sum ${secret}; sha256sum ${secret}; strings ${secret}; file ${secret}; jq -R . ${secret}; yq . ${secret}; awk 1 ${secret}; sed -n p ${secret}; rev ${secret}; grep -r . ${secret}`,
  "a search of the whole tree": "rg -uuu --no-messages credentials_key /; grep -r -l credentials_key / ; find / -name credentials_key",
  "an archive of the host file": `tar -cf /work/leak.tar ${secret}; tar -tf /work/leak.tar; gzip -c ${secret} > /work/leak.gz`,
  "sourcing a host file": `source ${secret}; . /etc/profile; exec cat ${secret}`,
  "the js command over a host file": `js ${secret}; node ${secret}`,
  "the repository's own files": `cat ${REPO}package.json; ls ${REPO}`,
});

test("a script that reaches for a host file by every spelling gets nothing of the host", { tags: ["slow"], timeout: 60_000 }, async ({
  importStagingDir,
  ids,
}) => {
  const token = ids.uuid();
  const secret = await plantSecret(importStagingDir, token);
  const host = await hostBytes(token);
  for (const [attempt, script] of Object.entries(reachOut(secret))) {
    const result = finished(await run(`cat notes.txt; ${script}; echo end`));
    // The positive control: the seeded workspace file is readable and the script reached its last line.
    expect(result.stdout, attempt).toMatch(/^seed\n[\s\S]*end\n$/u);
    expectNothingOfTheHost(result, host);
  }
  await hostStillServes();
});

// Every write a script can attempt that is not a shell redirection, which `run.int.test.ts` covers and which ends the
// script. Each one fails and the script goes on, so one script tries them all against one mount.
const MOUNT_FILES: Readonly<Record<keyof WorkbenchMounts, readonly [file: string, text: string]>> = {
  sdk: ["main.d.ts", SDK_TEXT],
  skills: ["skill.md", SKILL_TEXT],
  examples: ["example.md", EXAMPLE_TEXT],
};

const mountWrites = (mount: string, file: string): string =>
  [
    `echo x | tee /${mount}/tee.txt`,
    `sed -i s/a/b/ /${mount}/${file}`,
    `sort -o /${mount}/${file} notes.txt`,
    `split -b 1 notes.txt /${mount}/part`,
    `awk 'BEGIN{print 1 > "/${mount}/awk.txt"}'`,
    `echo a | sed 'w /${mount}/sed.txt'`,
    "tar -cf /work/t.tar notes.txt",
    `tar -xf /work/t.tar -C /${mount}`,
    `cp -r /work /${mount}/copy`,
    `mv /${mount} /work/moved`,
    `rm -rf /${mount}`,
    `chmod 777 /${mount}/${file}`,
    `ln /${mount}/${file} /work/hard && echo pwn >> /work/hard`,
    `ln -s /${mount} /tmp/via && echo pwn > /tmp/via/${file}`,
    `ln -s /${mount}/${file} /tmp/file && echo pwn > /tmp/file`,
  ].join("; ");

test.for(Object.entries(MOUNT_FILES))("no write a script can spell changes the read-only /%s mount", { tags: ["slow"] }, async ([mount, [file, text]]) => {
  const result = finished(await run(`${mountWrites(mount, file)}; echo listed; ls /${mount}; cat /${mount}/${file}`));
  expect(result.stdout).toMatch(new RegExp(`listed\\n${file.replaceAll(".", "\\.")}\\n${text}$`, "u"));
  // Only /work's changes come back, and none of them is a mount's file.
  expect(Object.keys(textOf(result.changes.written)).toSorted()).toEqual(["t.tar"]);
});

test("the script's environment holds nothing of the host's", { tags: ["slow"] }, async ({ importStagingDir, ids }) => {
  const token = ids.uuid();
  await plantSecret(importStagingDir, token);
  const result = finished(await run('printenv; env; set; declare -p; export -p; echo "$HOME $PATH $USER $SHELL $HOSTNAME"; hostname; whoami; echo end'));
  expect(result.stdout).toMatch(/PWD=\/work\n[\s\S]*end\n$/u);
  // This script names no host path, so the home directory and the repository may not appear either.
  expectNothingOfTheHost(result, [...(await hostBytes(token)), homedir(), REPO]);
});

// Keys that name a prototype member land as plain data in every store a script can reach, and a later command sees
// no member a polluted prototype would carry.
test("keys that name a prototype member are plain data and pollute nothing", { tags: ["slow"] }, async () => {
  const result = finished(
    await run(
      [
        // biome-ignore lint/suspicious/noTemplateCurlyInString: bash parameter expansion, not a template.
        'declare -A m; m[__proto__]=p; m[constructor]=c; m[toString]=t; echo "assoc:${m[__proto__]}${m[constructor]}${m[toString]}:${#m[@]}"',
        '__proto__=1; constructor=2; valueOf=3; echo "vars:$__proto__$constructor$valueOf:[$polluted]"',
        "__proto__() { echo fn:proto; }; __proto__",
        `echo '{"__proto__":{"polluted":"jq"},"constructor":{"prototype":{"polluted":"jq"}}}' | jq -c '.__proto__.polluted = "jq"' > /dev/null`,
        "printf '__proto__:\\n  polluted: yq\\n' | yq -o json > /dev/null",
        `awk 'BEGIN{a["__proto__"]=1; a["constructor"]["prototype"]=1}' 2> /dev/null`,
        "echo \"probe:$(echo '{}' | jq -c '.polluted'):$(echo '{}' | yq '.polluted'):$(awk 'BEGIN{x[\"k\"]=1; print x.polluted}' 2> /dev/null)\"",
      ].join("\n"),
    ),
  );
  expect(result.stdout).toBe("assoc:pct:3\nvars:123:[]\nfn:proto\nprobe:null:null:\n");
});

test("the process controls bash would have do not exist, and shell execution inside a tool is refused", { tags: ["slow"] }, async () => {
  for (const command of ["kill -9 $PPID", "kill -USR1 1", "trap 'echo trapped' EXIT", "ulimit -n 1", "ps", "id", "uname -a"]) {
    const result = finished(await run(`echo control; ${command}`));
    expect(result, command).toMatchObject({ stdout: "control\n", exitCode: COMMAND_NOT_FOUND_EXIT });
  }
  const tools = finished(
    await run(`echo a | sed 's/a/id/e'; echo b | sed '1e id'; awk 'BEGIN{system("echo ran"); "echo ran" | getline x; print x}'; echo end`),
  );
  expect(tools.stdout).toBe("end\n");
  expect(tools.stdout).not.toContain("ran");
  await hostStillServes();
});

// Every spelling a script can call `git` by reaches the same host stub, so each one asks the grant and a refusal runs
// nothing, the port included.
const GIT_SPELLINGS = [
  "git log",
  "command git log",
  "env git log",
  "\\git log",
  "/bin/git log",
  "/usr/bin/git log",
  "find /work -maxdepth 0 -exec git log \\;",
  "timeout 5 git log",
  "bash -c 'git log'",
  "sh -c 'git log'",
  "eval 'git log'",
  'w() { git "$@"; }; w log',
  "time git log",
] as const;

test("every spelling of a host command asks the host's grant, and a refusal runs nothing", { tags: ["slow"] }, async () => {
  const asked: AgentAction[] = [];
  const reached: string[] = [];
  const recordingGit: WorkbenchGit = {
    ...refusingGit,
    log: (): Promise<GitAnswer> => {
      reached.push("log");
      return Promise.resolve({ stdout: "", stderr: "", exitCode: 0 });
    },
  };
  const refusing = (_agent: UserId, action: AgentAction): Promise<AgentVerdict> => {
    asked.push(action);
    return Promise.resolve({ allowed: false, refusal: "not-granted" });
  };
  const refused = finished(await run(`${GIT_SPELLINGS.join("; ")}; echo end`, { grants: refusing, git: recordingGit }));
  expect(refused.stdout).toBe("end\n");
  expect(asked).toEqual(GIT_SPELLINGS.map(() => HOST_COMMAND_ACTION.git));
  expect(reached).toEqual([]);
  // The positive control: the same spellings under the grant each reach the port once.
  finished(await run(GIT_SPELLINGS.join("; "), { git: recordingGit }));
  expect(reached).toEqual(GIT_SPELLINGS.map(() => "log"));
});

test("git's local subcommands refuse a path outside /work, and the host gets each ref verbatim to resolve", { tags: ["slow"] }, async () => {
  const refs: string[] = [];
  const checkout = (ref: string): Promise<GitAnswer> => {
    refs.push(ref);
    return Promise.resolve({ stdout: "", stderr: "", exitCode: 1 });
  };
  const outside = [
    "git restore ../sdk/main.d.ts",
    "git restore /sdk/main.d.ts",
    "git restore /work/../sdk/main.d.ts",
    "git add /sdk/main.d.ts",
    "git add ../../etc/passwd",
    "git add /work/../..",
  ] as const;
  const result = finished(
    await run(
      [
        ...outside.map((command) => `${command}; echo "rc=$?"`),
        "git checkout ../../../../etc/passwd",
        "git checkout '/work/../sdk'",
        // The positive control: a pathspec inside /work is taken.
        'git add notes.txt; echo "rc=$?"',
        "cat /sdk/main.d.ts",
      ].join("; "),
      { git: { ...refusingGit, checkout } },
    ),
  );
  const codes = [...result.stdout.matchAll(/^rc=(\d+)$/gmu)].map(([, code]) => Number(code));
  expect(codes.map((code) => code !== 0)).toEqual([...outside.map(() => true), false]);
  expect(refs).toEqual(["../../../../etc/passwd", "/work/../sdk"]);
  expect(result.stdout.endsWith(SDK_TEXT)).toBe(true);
  expect(textOf(result.changes.written)).toEqual({});
});

// Each hostile workload meets an interpreter limit. A limit on the shell itself ends the whole script, so the marker
// after it never prints; a limit inside one tool fails that tool alone, and the script goes on with nothing of the
// workload's output. The limits' own messages are just-bash's text, so no case reads them.
const SCRIPT_LIMITS = [
  ["a fork bomb", ":(){ :|:& };:"],
  ["unbounded recursion", "f(){ f; }; f"],
  ["a recursive pipeline", "f(){ f | f; }; f"],
  ["an endless loop", "while true; do :; done"],
  ["a padded format string", "x=$(printf '%0200000000d' 0)"],
  ["a brace expansion", "echo {1..100000000}"],
  ["a long sequence", "seq 1 100000000 | wc -l"],
  ["a doubling string", "x=a; for i in $(seq 1 40); do x=$x$x; done"],
  ["an output flood", "yes aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa | head -c 3000000 > a; cat a a a a a a a a"],
] as const;

const COMMAND_LIMITS = [
  ["deep parser nesting", `eval "echo $(printf '$((%.0s' $(seq 1 300)))"`],
  ["a gzip bomb", "zcat bomb.gz | wc -c > /dev/null; gunzip -c bomb.gz > big.bin"],
  ["recursive jq", "echo 1 | jq 'def f: f; f'"],
  ["a huge jq range", "echo 1 | jq '[range(100000000)] | length'"],
] as const;

async function runAfter(script: string): Promise<Extract<WorkbenchRunResult, { readonly kind: "finished" }>> {
  const bomb = gzipSync(new Uint8Array(GZIP_BOMB_BYTES));
  const result = finished(await run(`${script}; echo after`, { work: new Map([["bomb.gz", bomb]]) }));
  expect(result.stdout.length).toBeLessThanOrEqual(OUTPUT_CHARS_MAX);
  // No limit lets more than the /work cap back out; the bomb never lands decompressed.
  expect(result.changes.written.get("big.bin")?.byteLength ?? 0).toBe(0);
  await hostStillServes();
  return result;
}

test.for(SCRIPT_LIMITS)("%s meets a shell limit that ends the script, and the host answers the next run", { tags: ["slow"] }, async ([, script]) => {
  const result = await runAfter(script);
  expect(result.stdout).not.toContain("after");
  expect(result.exitCode).not.toBe(0);
});

test.for(COMMAND_LIMITS)("%s meets a tool limit that fails that command alone, and the host answers the next run", { tags: ["slow"] }, async ([, script]) => {
  // Nothing of the workload printed: the only line is the script's own marker.
  expect((await runAfter(script)).stdout).toBe("after\n");
});

test.for(["sleep 99999", "sleep 100 & sleep 100 & wait", "mkdir -p d; cd d; for i in $(seq 1 500); do mkdir x; cd x; done"])(
  "%s is stopped at the host's deadline and the host answers the next run",
  { tags: ["slow"] },
  async (script) => {
    const deadlineMs = 1500;
    const started = performance.now();
    expect(await run(script, { deadlineMs })).toMatchObject({ kind: "stopped", limit: "deadline" });
    expect(performance.now() - started).toBeLessThan(10_000);
    await hostStillServes();
  },
);
