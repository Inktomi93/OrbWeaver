// Pins the env key spellings of the shipped container files, so it spells them instead of reading the production constants.
import type { SpawnSyncReturns } from "node:child_process";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { SERVER_NODE_FLAGS } from "@orb/server/entry/node-flags";
import { CLOUDFLARED_PIN } from "@orb/server/infra/relay";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { parse } from "yaml";
import { z } from "zod";
import { scaledBudget } from "./_load-budget.ts";

// ── the container surface's load-bearing shape (docker/README.md is the prose; these are the pins) ────
//
// The owner ruling retired the GPU all-in-one image + the vLLM sibling profile: ONE image, ONE
// compose service, engines are the deployer's own. What these pins hold is the part a careless edit would
// silently invert — the default port binding (loopback), the login-mode default (a credentialed mode, since
// single-user cannot work through a bridge-published port), and file secrets staying outside the original server environment.

function read(repoRoot: string, rel: string): string {
  return readFileSync(join(repoRoot, rel), "utf8");
}

test("the Dockerfile is a single app-only target: no corepack, no GPU stage, pnpm pinned from packageManager", ({ repoRoot }) => {
  const dockerfile = read(repoRoot, "Dockerfile");
  // node 26 ships without corepack — the line that broke the first real build.
  expect(dockerfile).not.toMatch(/^RUN .*corepack/mu);
  expect(dockerfile).toContain("require('./package.json').packageManager");
  expect(dockerfile).not.toMatch(/nvidia\/cuda|runtime-gpu|gpu-base|vllm==|vllm\/vllm-openai/iu);
  // exactly one final target, named `runtime`, and the source-build overlay builds that name
  expect(dockerfile.match(/^FROM .* AS runtime$/gmu)).toHaveLength(1);
  expect(read(repoRoot, "docker/compose.build.yaml")).toContain("target: runtime");
  // the runtime file set has ONE home and the Dockerfile delegates to it
  expect(dockerfile).toContain("docker/assemble-runtime.sh");
});

test("every container Node matches the Node the repository pins in engines.runtime", ({ repoRoot }) => {
  // Dependabot bumps base images on its own; a bump that leaves package.json behind would ship a Node that
  // development and CI never ran.
  const pinned = z
    .object({ engines: z.object({ runtime: z.object({ name: z.literal("node"), version: z.string() }) }) })
    .parse(JSON.parse(read(repoRoot, "package.json"))).engines.runtime.version;
  const major = pinned.split(".")[0];
  const images = (rel: string): string[] => [...read(repoRoot, rel).matchAll(/\bnode:(\d[^-@\s]*)/gu)].map((match) => match[1] ?? "");
  expect(images("Dockerfile").length).toBeGreaterThan(0);
  for (const tag of images("Dockerfile")) {
    expect(tag, "Dockerfile pins the exact engines.runtime Node").toBe(pinned);
  }
  for (const rel of ["docker/compose.dev.yaml", ".devcontainer/Dockerfile"]) {
    for (const tag of images(rel)) {
      expect(tag.split(".")[0], `${rel} runs the engines.runtime Node major`).toBe(major);
    }
  }
});

// The authoring release copies this manifest's `engines` into the tarball plugin authors install (scripts/release-plugin-authoring.ts).
const WORKSPACE_ENGINES_EXCEPTIONS: readonly string[] = ["packages/plugin-toolchain/package.json"];

test("the root engines floor is the pinned runtime Node and no workspace manifest declares engines", ({ repoRoot }) => {
  const root = z
    .object({ engines: z.object({ node: z.string(), runtime: z.object({ version: z.string() }) }) })
    .parse(JSON.parse(read(repoRoot, "package.json")));
  expect(root.engines.node).toBe(`>=${root.engines.runtime.version}`);
  const patterns = z.object({ packages: z.array(z.string()) }).parse(parse(read(repoRoot, "pnpm-workspace.yaml"))).packages;
  const manifests = patterns.flatMap((pattern) => globSync(`${pattern}/package.json`, { cwd: repoRoot }));
  expect(manifests.length, "the workspace globs reach manifests").toBeGreaterThan(1);
  const declaring = nonEmpty(manifests).filter(
    (rel) =>
      !WORKSPACE_ENGINES_EXCEPTIONS.includes(rel) &&
      z
        .object({ engines: z.unknown().optional() })
        .loose()
        .parse(JSON.parse(read(repoRoot, rel))).engines !== undefined,
  );
  expect(declaring, "the root package.json is the one home of the Node floor").toEqual([]);
});

test("the dev container installs the pinned pnpm and gives every workspace package its own node_modules volume", ({ repoRoot }) => {
  const packageManager = z.object({ packageManager: z.string() }).parse(JSON.parse(read(repoRoot, "package.json"))).packageManager;
  // Node 26 has no corepack; the sandbox installs pnpm with npm at the version package.json pins.
  expect(read(repoRoot, ".devcontainer/Dockerfile")).not.toMatch(/^RUN .*corepack/mu);
  const tools = z.object({ dependencies: z.record(z.string(), z.string()) }).parse(JSON.parse(read(repoRoot, ".devcontainer/tools/package.json")));
  expect(tools.dependencies["pnpm"]).toBe(packageManager.replace(/^pnpm@/u, "").replace(/\+.*/su, ""));
  // A package without a volume makes pnpm write its node_modules into the bind-mounted host checkout. The
  // importers are what pnpm reads: the root plus every directory a `packages:` glob of pnpm-workspace.yaml names.
  const config = read(repoRoot, ".devcontainer/devcontainer.json");
  const dockerfile = read(repoRoot, ".devcontainer/Dockerfile");
  const importers = workspaceImporters(repoRoot);
  expect(importers).toContain("tests/support");
  for (const dir of [".", ...importers]) {
    const target = join("/workspace", dir, "node_modules");
    expect(config, `${dir} has a node_modules volume`).toContain(`target=${target},type=volume`);
    // The image creates the mount point so the volume seeds node-owned; pnpm cannot write a root-owned one.
    expect(dockerfile, `${dir} has its mount point in the image`).toMatch(new RegExp(`^\\s+${target}(?: \\\\|$)`, "mu"));
  }
});

/** The workspace importer directories pnpm-workspace.yaml's `packages:` globs select, repository-relative. */
function workspaceImporters(repoRoot: string): readonly string[] {
  const globs = z.object({ packages: z.array(z.string()) }).parse(parse(read(repoRoot, "pnpm-workspace.yaml"))).packages;
  const exclude = globs.filter((glob) => glob.startsWith("!")).map((glob) => `${glob.slice(1)}/package.json`);
  const include = globs.filter((glob) => !glob.startsWith("!")).map((glob) => `${glob}/package.json`);
  return globSync(include, { cwd: repoRoot, exclude })
    .map((manifest) => dirname(manifest))
    .toSorted();
}

// Addresses the fake resolver answers; every other allowlisted domain resolves to the fallback.
const FIREWALL_ADDRESSES: Readonly<Record<string, string>> = { "api.github.com": "140.82.112.5", "example.com": "203.0.113.10" };
const FIREWALL_FALLBACK_ADDRESS = "192.0.2.10";
const GITHUB_META_RANGE = "140.82.112.0/20";
const FIREWALL_COMMANDS = ["iptables", "ip6tables", "iptables-save", "ipset", "curl", "dig", "aggregate"] as const;
const FIREWALL_FAMILIES = ["iptables", "ip6tables"] as const;
type FirewallFamily = (typeof FIREWALL_FAMILIES)[number];
const ALLOWED_SET = "allowed-domains";
const SSH_SET = "github-ssh";
const FIREWALL_CHAINS = ["INPUT", "OUTPUT", "FORWARD"] as const;
// An answer no resolver gives for an address record; the script must stop on it under DROP.
const JUNK_ANSWER = "not-an-address";

/**
 * Node sources for the commands init-firewall.sh drives. A destination answers only when the allowlist the script
 * built covers it. `iptables`, `ip6tables` and `ipset` write every call, in order, to one `calls` file, and each ipset
 * is also a file of entries. `dig-fail` names one domain whose lookup times out; `dig-junk` names one whose answer is
 * not an address.
 */
function firewallFakes(state: string): Readonly<Record<(typeof FIREWALL_COMMANDS)[number], string>> {
  const shared = `import { appendFileSync, existsSync, readFileSync } from "node:fs";
const state = ${JSON.stringify(state)};
const addresses = ${JSON.stringify(FIREWALL_ADDRESSES)};
const addressOf = (host) => addresses[host] ?? ${JSON.stringify(FIREWALL_FALLBACK_ADDRESS)};
const record = (command) => appendFileSync(state + "/calls", [command, ...process.argv.slice(2)].join(" ") + "\\n");
`;
  return {
    iptables: `${shared}record("iptables");\n`,
    ip6tables: `${shared}record("ip6tables");\n`,
    "iptables-save": "",
    aggregate: "process.stdin.pipe(process.stdout);\n",
    ipset: `${shared}record("ipset");
const [verb, set, entry] = process.argv.slice(2);
if (verb === "add") appendFileSync(state + "/set-" + set, entry + "\\n");
`,
    dig: `${shared}const domain = process.argv.at(-1);
if (existsSync(state + "/dig-fail") && readFileSync(state + "/dig-fail", "utf8") === domain) process.exit(9);
const junk = existsSync(state + "/dig-junk") && readFileSync(state + "/dig-junk", "utf8") === domain;
process.stdout.write(domain + ".\\t60\\tIN\\tA\\t" + (junk ? ${JSON.stringify(JUNK_ANSWER)} : addressOf(domain)) + "\\n");
`,
    curl: `${shared}import { BlockList } from "node:net";
const url = new URL(process.argv.slice(2).find((arg) => arg.startsWith("https://")));
const allowed = new BlockList();
const set = state + "/set-${ALLOWED_SET}";
const entries = existsSync(set) ? readFileSync(set, "utf8").split("\\n").filter(Boolean) : [];
for (const entry of entries) {
  const [address, prefix] = entry.split("/");
  if (prefix === undefined) allowed.addAddress(address);
  else allowed.addSubnet(address, Number(prefix));
}
// Every request runs under the DROP policy, so the meta fetch too needs its host in the allowlist first.
if (!allowed.check(addressOf(url.hostname))) process.exit(7);
if (url.pathname === "/meta") {
  if (!existsSync(state + "/meta")) process.exit(22);
  process.stdout.write(readFileSync(state + "/meta", "utf8"));
}
process.exit(0);
`,
  };
}

/** The IPv4 nameservers a resolv.conf names, the only DNS destinations the firewall may admit. */
function nameservers(): readonly string[] {
  return [...readFileSync("/etc/resolv.conf", "utf8").matchAll(/^nameserver\s+(\d{1,3}(?:\.\d{1,3}){3})\s*$/gmu)].map((match) => match[1] ?? "");
}

interface FirewallRun {
  readonly name: string;
  readonly meta: string | null;
  readonly digFail?: string;
  readonly digJunk?: string;
  /** The allowlist entry a started run must hold, or `null` for a run that must not start. */
  readonly allows: string | null;
}

/**
 * The closed list of INPUT and OUTPUT accepts each family may hold, each its chain and the rule as the script spells
 * it. OUTPUT: loopback, DNS to each resolver, HTTPS to the allowlist set and ssh to the GitHub set. INPUT: loopback and
 * replies. No host port is admitted either way, so a rule for the host network, or a destination of all addresses, is
 * a widening.
 */
function admittedAccepts(resolvers: readonly string[]): Readonly<Record<FirewallFamily, readonly string[]>> {
  return {
    iptables: [
      "INPUT -i lo -j ACCEPT",
      "INPUT -m state --state ESTABLISHED,RELATED -j ACCEPT",
      "OUTPUT -o lo -j ACCEPT",
      ...resolvers.flatMap((resolver) => [`OUTPUT -p udp -d ${resolver} --dport 53 -j ACCEPT`, `OUTPUT -p tcp -d ${resolver} --dport 53 -j ACCEPT`]),
      `OUTPUT -p tcp --dport 443 -m set --match-set ${ALLOWED_SET} dst -j ACCEPT`,
      `OUTPUT -p tcp --dport 22 -m set --match-set ${SSH_SET} dst -j ACCEPT`,
    ],
    ip6tables: ["INPUT -i lo -j ACCEPT", "OUTPUT -o lo -j ACCEPT"],
  };
}

// An appended or inserted INPUT or OUTPUT rule that accepts, in any spelling of the flags: its chain and the rule body.
const ACCEPT_RE = /^(?:-t filter )?(?:-A|--append|-I|--insert) (?<chain>INPUT|OUTPUT) (?:\d+ )?(?<body>.*(?:-j|--jump) ACCEPT.*)$/u;
// A call that creates a rule, a chain or a set; the DROP policies must already hold before the first one.
const CREATES_RE = /^(?:(?:-t \S+ )?(?:-A|--append|-I|--insert|-N|--new-chain) |create )/u;

/** Per family: did all three DROP policies land before its first rule or set, and which accepts fall outside the list. */
function sequenceVerdict(calls: readonly string[], resolvers: readonly string[]): Record<string, unknown> {
  const admitted = admittedAccepts(resolvers);
  return Object.fromEntries(
    FIREWALL_FAMILIES.map((family) => {
      const own = calls
        .filter((call) => call.startsWith(`${family} `) || (family === "iptables" && call.startsWith("ipset ")))
        .map((call) => call.slice(call.indexOf(" ") + 1));
      const firstCreate = own.findIndex((args) => CREATES_RE.test(args));
      const before = firstCreate === -1 ? own : own.slice(0, firstCreate);
      const dropFirst = FIREWALL_CHAINS.every((chain) => before.includes(`-P ${chain} DROP`));
      const strayAccepts = own.flatMap((args) => {
        const groups = ACCEPT_RE.exec(args)?.groups;
        return groups === undefined || admitted[family].includes(`${groups["chain"] ?? ""} ${groups["body"] ?? ""}`) ? [] : [args];
      });
      return [family, { dropFirst, strayAccepts }];
    }),
  );
}

/** Run the real script once over fresh fake state, and read back what it left: exit, self-test and every rule it set. */
function runFirewall(repoRoot: string, state: string, resolvers: readonly string[], run: FirewallRun): Record<string, unknown> {
  for (const file of ["calls", `set-${ALLOWED_SET}`, `set-${SSH_SET}`, "meta", "dig-fail", "dig-junk"]) {
    rmSync(join(state, file), { force: true });
  }
  const plant: readonly (readonly [string, string | null | undefined])[] = [
    ["meta", run.meta],
    ["dig-fail", run.digFail],
    ["dig-junk", run.digJunk],
  ];
  for (const [file, content] of plant) {
    if (typeof content === "string") {
      writeFileSync(join(state, file), content);
    }
  }
  const result = spawnSync("bash", [join(repoRoot, ".devcontainer/init-firewall.sh")], { encoding: "utf8", timeout: scaledBudget(30_000) });
  const calls = readFileSync(join(state, "calls"), "utf8").split("\n").filter(Boolean);
  const policies = calls.filter((call) => call.split(" ")[1] === "-P");
  const allowed = existsSync(join(state, `set-${ALLOWED_SET}`)) ? readFileSync(join(state, `set-${ALLOWED_SET}`), "utf8").split("\n") : [];
  const v4 = calls.filter((call) => call.startsWith("iptables ")).map((call) => call.slice("iptables ".length));
  // Each `-P` call replaces its chain's policy, so the map ends holding the policy the run left in force.
  const policyInForce = new Map<string, string>();
  for (const call of policies) {
    const [family, , chain, target] = call.split(" ");
    if (family !== undefined && chain !== undefined && target !== undefined) {
      policyInForce.set(`${family} ${chain}`, target);
    }
  }
  const started = result.status === 0;
  return {
    started,
    refusedUnlisted: result.stdout.includes("unable to reach https://example.com as expected"),
    allowlisted: run.allows === null ? null : allowed.includes(run.allows),
    acceptPolicies: policies.filter((call) => call.endsWith(" ACCEPT")),
    finalPolicies: FIREWALL_FAMILIES.flatMap((family) => FIREWALL_CHAINS.map((chain) => policyInForce.get(`${family} ${chain}`))),
    sequence: sequenceVerdict(calls, resolvers),
    // A run that failed may stop before either rule; only a started firewall owes both.
    admitsDns: started ? resolvers.every((resolver) => v4.includes(`-A OUTPUT -p udp -d ${resolver} --dport 53 -j ACCEPT`)) : null,
    admitsSsh: started
      ? v4.includes(`-A OUTPUT -p tcp --dport 22 -m set --match-set ${SSH_SET} dst -j ACCEPT`) && existsSync(join(state, `set-${SSH_SET}`))
      : null,
    log: `${result.stdout}${result.stderr}`,
  };
}

// The GitHub range fetch is best effort, so a failed or junk answer must still leave a container whose start
// passes the script's own self-test. A good answer is the positive control: its ranges reach the allowlist. Every
// run, a lookup that times out and a hard failure mid-script included, must end with egress dropped and must never
// pass through an ACCEPT policy: the script runs at every start and through sudo at will.
test("the firewall starts and reaches GitHub whatever the range fetch answers, never opens egress, and fails closed", {
  timeout: scaledBudget(90_000),
}, async ({ fakeBin, repoRoot, scratch }) => {
  const state = join(scratch, "firewall");
  mkdirSync(state);
  const fakes = firewallFakes(state);
  for (const name of FIREWALL_COMMANDS) {
    await fakeBin(name, fakes[name]);
  }
  // The script flushes the host firewall; refuse to run it unless every command it drives is a fake.
  const resolved = spawnSync("bash", ["-c", `command -v ${FIREWALL_COMMANDS.join(" ")}`], { encoding: "utf8" })
    .stdout.trim()
    .split("\n");
  expect(resolved).toHaveLength(FIREWALL_COMMANDS.length);
  for (const path of resolved) {
    expect(path.startsWith(scratch), path).toBe(true);
  }

  const resolvers = nameservers();
  expect(resolvers.length, "this host's resolv.conf names no IPv4 nameserver").toBeGreaterThan(0);
  const goodMeta = JSON.stringify({ web: [GITHUB_META_RANGE], api: [GITHUB_META_RANGE], git: [GITHUB_META_RANGE] });
  const runs: readonly FirewallRun[] = [
    { name: "a failed fetch", meta: null, allows: FIREWALL_ADDRESSES["api.github.com"] ?? "" },
    { name: "a junk answer", meta: "<html>rate limited</html>", allows: FIREWALL_ADDRESSES["api.github.com"] ?? "" },
    { name: "a good answer", meta: goodMeta, allows: GITHUB_META_RANGE },
    { name: "a lookup that times out", meta: goodMeta, digFail: "sentry.io", allows: GITHUB_META_RANGE },
    { name: "a junk lookup answer mid-script", meta: goodMeta, digJunk: "sentry.io", allows: null },
  ];
  const lockedDown = {
    acceptPolicies: [],
    finalPolicies: FIREWALL_FAMILIES.flatMap(() => FIREWALL_CHAINS.map(() => "DROP")),
    sequence: Object.fromEntries(FIREWALL_FAMILIES.map((family) => [family, { dropFirst: true, strayAccepts: [] }])),
    log: expect.any(String),
  };
  for (const run of runs) {
    const outcome = runFirewall(repoRoot, state, resolvers, run);
    const started = run.allows !== null;
    expect(outcome, `${run.name}:\n${String(outcome["log"])}`).toEqual({
      ...lockedDown,
      started,
      refusedUnlisted: started,
      allowlisted: started ? true : null,
      admitsDns: started ? true : null,
      admitsSsh: started ? true : null,
    });
  }
});

test("the sandbox tools install from an integrity-locked dependency closure instead of mutable global packages", ({ repoRoot }) => {
  const manifest = z.object({ dependencies: z.record(z.string(), z.string()) }).parse(JSON.parse(read(repoRoot, ".devcontainer/tools/package.json")));
  const lock = z
    .object({
      packages: z.record(
        z.string(),
        z.object({
          version: z.string().optional(),
          resolved: z.string().optional(),
          integrity: z.string().optional(),
          dependencies: z.record(z.string(), z.string()).optional(),
        }),
      ),
    })
    .parse(JSON.parse(read(repoRoot, ".devcontainer/tools/package-lock.json")));
  for (const [name, version] of Object.entries(manifest.dependencies)) {
    expect(version).toMatch(/^\d+\.\d+\.\d+$/u);
    expect(lock.packages[`node_modules/${name}`]?.version, name).toBe(version);
  }
  expect(lock.packages[""]?.dependencies).toEqual(manifest.dependencies);
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (path === "") {
      continue;
    }
    expect(entry.resolved, path).toMatch(/^https:\/\/registry\.npmjs\.org\//u);
    expect(entry.integrity, path).toMatch(/^sha512-[A-Za-z0-9+/]+={0,2}$/u);
  }
  const dockerfile = read(repoRoot, ".devcontainer/Dockerfile");
  expect(dockerfile).toContain("COPY --chown=node:node tools/package.json tools/package-lock.json /usr/local/share/npm-global/");
  expect(dockerfile).toContain("RUN npm ci --prefix /usr/local/share/npm-global");
  expect(dockerfile).toContain("/usr/local/share/npm-global/node_modules/.bin");
  expect(dockerfile).not.toMatch(/npm install -g|CLAUDE_CODE_VERSION/u);
  expect(read(repoRoot, ".devcontainer/devcontainer.json")).not.toContain("CLAUDE_CODE_VERSION");
});

test("native npm ci executes a matching locked package but rejects altered integrity before its install script", {
  timeout: scaledBudget(30_000),
}, ({ scratch }) => {
  const source = join(scratch, "source");
  const install = join(scratch, "install");
  mkdirSync(source);
  mkdirSync(install);
  writeFileSync(
    join(source, "package.json"),
    JSON.stringify({
      name: "orb-integrity-control",
      version: "1.0.0",
      scripts: { postinstall: "node -e \"require('node:fs').writeFileSync('installed','yes')\"" },
    }),
  );
  const pack = spawnSync("npm", ["pack", "--ignore-scripts", "--pack-destination", scratch], { cwd: source, encoding: "utf8", timeout: scaledBudget(10_000) });
  expect(pack.status, pack.stdout + pack.stderr).toBe(0);
  const archive = join(scratch, "orb-integrity-control-1.0.0.tgz");
  const integrity = `sha512-${createHash("sha512").update(readFileSync(archive)).digest("base64")}`;
  const dependency = { "orb-integrity-control": `file:${archive}` };
  // npm 12 skips a dependency's install script unless the consumer's `allowScripts` names it, keyed by the resolved
  // identity (the `file:` archive, not the package name). The container's bundled npm 11 ignores the field and runs
  // the script. Approving it makes the marker measure integrity ordering under either npm, not the ambient default.
  writeFileSync(
    join(install, "package.json"),
    JSON.stringify({ name: "integrity-consumer", version: "1.0.0", dependencies: dependency, allowScripts: { [`file:${archive}`]: true } }),
  );
  const lock = (hash: string): void =>
    writeFileSync(
      join(install, "package-lock.json"),
      JSON.stringify({
        name: "integrity-consumer",
        version: "1.0.0",
        lockfileVersion: 3,
        packages: {
          "": { name: "integrity-consumer", version: "1.0.0", dependencies: dependency },
          "node_modules/orb-integrity-control": { version: "1.0.0", resolved: `file:${archive}`, integrity: hash, hasInstallScript: true },
        },
      }),
    );
  const run = (): SpawnSyncReturns<string> =>
    spawnSync("npm", ["ci", "--offline", "--cache", join(scratch, "cache"), "--prefix", install], { encoding: "utf8", timeout: scaledBudget(10_000) });
  lock(integrity);
  const positive = run();
  expect(positive.status, positive.stdout + positive.stderr).toBe(0);
  const marker = join(install, "node_modules/orb-integrity-control/installed");
  expect(readFileSync(marker, "utf8")).toBe("yes");
  lock(`sha512-${Buffer.alloc(64).toString("base64")}`);
  const refused = run();
  expect(refused.status, refused.stdout + refused.stderr).not.toBe(0);
  expect(refused.stderr).toContain("EINTEGRITY");
  expect(() => readFileSync(marker)).toThrow(expect.objectContaining({ code: "ENOENT" }));
});

test("the client build excludes stamp-only git refs while the assembler keeps its separate ref mount", ({ repoRoot }) => {
  const dockerfile = read(repoRoot, "Dockerfile");
  const build = dockerfile.split(/^FROM deps AS build$/mu)[1]?.split(/^FROM .* AS runtime$/mu)[0];
  const contextCopy = build?.match(/^COPY (?:[^\n]*\\\n)*[^\n]* \. \.$/mu)?.[0];
  // A ref-only .git is not a repository; pnpm's pre-run reinstall must take prepare's archive path.
  expect(contextCopy).toMatch(/(?:^|\s)--exclude=\.git(?:\s|$)/u);
  expect(dockerfile).toMatch(/^FROM scratch AS git-refs\nCOPY \.gi\[t\] \/$/mu);
  expect(build).toContain("--mount=type=bind,from=git-refs,target=/app/.git-refs");
  expect(read(repoRoot, ".dockerignore")).toMatch(/^!\.git\/HEAD$/mu);
  expect(read(repoRoot, ".dockerignore")).toMatch(/^!\.git\/refs\/heads\/\*\*$/mu);
  expect(read(repoRoot, ".dockerignore")).toMatch(/^!\.git\/refs\/tags\/\*\*$/mu);
  expect(read(repoRoot, ".dockerignore")).toMatch(/^!\.git\/packed-refs$/mu);
});

test("the runtime assembler invokes the checked version-stamp entry without pnpm chatter in version.json", ({ repoRoot }) => {
  const assembler = read(repoRoot, "docker/assemble-runtime.sh");
  const manifest = z.looseObject({ scripts: z.record(z.string(), z.string()).optional() }).parse(JSON.parse(read(repoRoot, "package.json")));
  expect(manifest.scripts?.["build:version-stamp"]).toBe("node scripts/build-version-stamp.ts");
  // After the hoisted `--prod` deploy rewrote the root workspace state, pnpm's dep check would try a
  // TTY-only reinstall and abort the image build; the stamp call must opt out of it.
  expect(assembler).toContain('pnpm --config.verify-deps-before-run=false --silent --dir "$src" run build:version-stamp');
  expect(assembler).not.toContain("node --input-type=module -e");
});

test("the runtime installs system certificate authorities for the pinned relay's verified TLS", ({ repoRoot }) => {
  const dockerfile = read(repoRoot, "Dockerfile");
  const runtime = dockerfile.split(/^FROM .* AS runtime$/mu)[1];
  expect(runtime).toMatch(/apt-get install[^\n]+\bca-certificates\b/u);
});

test("the runtime drops the base image's npm, which neither the entrypoint nor the command runs", ({ repoRoot }) => {
  const runtime = read(repoRoot, "Dockerfile").split(/^FROM .* AS runtime$/mu)[1] ?? "";
  expect(runtime).toMatch(/^RUN rm -rf \/usr\/local\/lib\/node_modules\/npm \/usr\/local\/bin\/npm \/usr\/local\/bin\/npx$/mu);
  const launch = [...runtime.matchAll(/^(?:ENTRYPOINT|CMD|HEALTHCHECK[^\n]*\n\s*CMD) (.+)$/gmu)].map(([, command]) => command);
  expect(launch).toHaveLength(3);
  for (const source of [...launch, read(repoRoot, "docker/entrypoint.sh")]) {
    expect(source).not.toMatch(/\b(?:npm|npx|corepack)\b/u);
  }
});

test("the image's health probe carries the app's Node flags, so the probe cannot open an inspector either", ({ repoRoot }) => {
  const runtime = read(repoRoot, "Dockerfile").split(/^FROM .* AS runtime$/mu)[1] ?? "";
  const probe = /^HEALTHCHECK[^\n]*\n\s*CMD (\[.+\])$/mu.exec(runtime)?.[1];
  if (probe === undefined) {
    throw new Error("test: the runtime has no exec-form health probe");
  }
  const argv = z.array(z.string()).parse(JSON.parse(probe));
  expect(argv.slice(0, 1 + SERVER_NODE_FLAGS.length)).toStrictEqual(["node", ...SERVER_NODE_FLAGS]);
  expect(argv).toContain("-e");
});

test("compose publishes on loopback by default, ships a credentialed login mode, and keeps secrets out of the tracked env file", ({ repoRoot }) => {
  const compose = read(repoRoot, "docker-compose.yaml");
  const env = read(repoRoot, "docker/orbweaver.env");
  // ONE service; loopback unless the deployer interpolates ORB_BIND; never a bare "8788:8788"
  expect(compose.match(/^ {2}[a-z][\w-]*:$/gmu)).toEqual(["  orbweaver:"]);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  expect(compose).toContain('"${ORB_BIND:-127.0.0.1}:${ORB_PORT:-8788}:8788"');
  expect(compose).not.toMatch(/^[ \t]*- "8788:8788"/mu);
  // the tracked defaults: no-login single-user, safe ONLY because the port is loopback-published — the
  // trusted bridge ranges are the docker-NAT counterpart of a loopback peer, and the entrypoint refuses the
  // mode on a non-loopback ORB_BIND (pinned below). The fallback stays unset, so `AUTH_MODE=local` alone resolves it
  // to deny (tests/server/entry/auth/docker-login-switch.repo.int.test.ts).
  expect(env).toMatch(/^AUTH_MODE=single-user$/mu);
  expect(env).not.toMatch(/^AUTH_FALLBACK=/mu);
  expect(env).toMatch(/^AUTH_FALLBACK_TRUSTED_PEERS=172\.16\.0\.0\/12,/mu);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  expect(compose).toContain("ORB_BIND: ${ORB_BIND:-127.0.0.1}");
  // single-user binds loopback unless told otherwise; inside the container the published port needs every
  // interface, which the declared bridge ranges above make legal (the resolved shapes are pinned below).
  expect(compose).toMatch(/^ {6}BIND_HOST: 0\.0\.0\.0(?:\s|$)/mu);
  // The cookie transport is decided per request now; the deleted knob must not be offered as a setting.
  expect(env).not.toContain("SESSION_COOKIE_INSECURE");
  // no secret VALUE is assigned in the tracked file (commented examples are fine)
  for (const key of ["SESSION_SECRET", "LOCAL_INITIAL_PASSWORD", "OIDC_CLIENT_SECRET", "OPENROUTER_API_KEY", "CREDENTIALS_KEY", "DEBUG_TOKEN"]) {
    expect(env, `${key} must not be assigned in the tracked env file`).not.toMatch(new RegExp(`^${key}=`, "mu"));
  }
  // the deployer's file is read after the defaults and is gitignored
  expect(compose).toContain("./docker/orbweaver.local.env");
  expect(read(repoRoot, ".gitignore")).toMatch(/^docker\/orbweaver\.local\.env$/mu);
});

// The service a compose file declares, with every key it carries: the hardening pins read each key, and a control plants
// the file back with one removed.
const orbweaverComposeSchema = z.looseObject({ services: z.looseObject({ orbweaver: z.record(z.string(), z.unknown()) }) });
const loggingSchema = z.object({ driver: z.unknown().optional(), options: z.record(z.string(), z.unknown()).optional() });

// The runtime hardening lives in compose, not the image, so every key of it is pinned here. Each entry names the
// key and says whether the parsed `orbweaver` service still carries the shipped value.
const COMPOSE_HARDENING: readonly (readonly [string, (service: Record<string, unknown>) => boolean])[] = [
  ["read_only", (s): boolean => s["read_only"] === true],
  ["tmpfs", (s): boolean => Array.isArray(s["tmpfs"]) && ["/tmp", "/app/.cache"].every((path) => (s["tmpfs"] as unknown[]).includes(path))],
  ["cap_drop", (s): boolean => JSON.stringify(s["cap_drop"]) === JSON.stringify(["ALL"])],
  // Exactly what the entrypoint's one-time chown and privilege drop use as root; nothing else comes back.
  ["cap_add", (s): boolean => Array.isArray(s["cap_add"]) && (s["cap_add"] as string[]).toSorted().join() === "CHOWN,DAC_OVERRIDE,FOWNER,SETGID,SETUID"],
  ["security_opt", (s): boolean => Array.isArray(s["security_opt"]) && s["security_opt"].includes("no-new-privileges:true")],
  ["init", (s): boolean => s["init"] === true],
  ["restart", (s): boolean => s["restart"] === "unless-stopped"],
  [
    "logging",
    (s): boolean => {
      const { data: logging } = loggingSchema.safeParse(s["logging"]);
      return logging?.driver === "json-file" && logging.options?.["max-size"] !== undefined && logging.options["max-file"] !== undefined;
    },
  ],
];

function hardeningMisses(composeText: string): string[] {
  const service = orbweaverComposeSchema.parse(parse(composeText)).services.orbweaver;
  return COMPOSE_HARDENING.filter(([, holds]) => !holds(service)).map(([key]) => key);
}

test("the shipped compose carries every runtime hardening key, and dropping any one of them is caught", ({ repoRoot }) => {
  const compose = read(repoRoot, "docker-compose.yaml");
  expect(hardeningMisses(compose)).toEqual([]);
  // Control: a copy with each key removed in turn must be flagged for exactly that key.
  for (const [key] of COMPOSE_HARDENING) {
    const doc = orbweaverComposeSchema.parse(parse(compose));
    // JSON.stringify drops an undefined value, so the key is absent from the serialized compose.
    doc.services.orbweaver[key] = undefined;
    expect(hardeningMisses(JSON.stringify(doc)), key).toEqual([key]);
  }
});

test("the entrypoint exports generated file paths, keeps the data volume private, and fills the zero-config values", ({ repoRoot }) => {
  const shim = read(repoRoot, "docker/entrypoint.sh");
  expect(shim).not.toContain("load_secret");
  expect(shim).not.toMatch(/export (?:SESSION_SECRET|LOCAL_INITIAL_PASSWORD)(?:=|\s|$)/mu);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  expect(shim).toContain('export SESSION_SECRET_FILE="${secrets_dir}/session_secret"');
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  expect(shim).toContain('export LOCAL_INITIAL_PASSWORD_FILE="${secrets_dir}/initial_password"');
  // A bind-mounted ./data is a host directory: files the app creates must not be readable by other host users.
  expect(shim).toMatch(/^umask 077$/mu);
  // …and the data root is closed on every boot, which covers files written before the mask.
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  expect(shim).toContain('chmod go-rwx "${data_dir}"');
  // The privilege drop takes numeric ids (the rootfs is read-only, so /etc/passwd cannot be edited for another
  // PUID) and sets no_new_privs itself, so a bare `docker run` without compose's security_opt still gets it.
  expect(shim).toMatch(/^[ \t]*exec setpriv --reuid="\$\{puid\}" --regid="\$\{pgid\}" --clear-groups --no-new-privs --inh-caps=-all /mu);
  expect(shim).not.toMatch(/^[ \t]*(groupmod|usermod)\b/mu);
  // single-user's only credential is the owner fallback; the schema refuses the deny pairing
  expect(shim).toContain("export AUTH_FALLBACK=owner");
  // the no-login default must not survive a non-loopback publication
  expect(shim).toContain("REFUSING to boot");
  expect(shim).toMatch(/case "\$\{ORB_BIND:-127\.0\.0\.1\}" in/u);
  // local mode: generated + kept, under the data volume, never printed on later boots
  expect(shim).toContain("keep_generated session_secret");
  expect(shim).toContain("keep_generated initial_password");
});

// The entrypoint's stderr IS the container log (`docker compose logs`), and the bug-report guidance has users
// paste that log into public issues. So the generated owner password must never be written there, on the
// first boot or any later one. Runs the REAL script as the current (non-root) user against a scratch data
// dir: as non-root it skips the chown/setpriv drop and goes straight to the secret generation under test.
test("a generated first-boot password never reaches the container log", ({ repoRoot, scratch, skip }) => {
  if (process.getuid?.() === 0) {
    skip("running as root would exercise the privilege drop to PUID 1000, which cannot write this scratch dir");
  }
  const dataDir = join(scratch, "data");
  // A non-root start skips the entrypoint's own `mkdir` (that is the root arm's job) and refuses a data dir
  // that does not exist, so the harness provides it — writable by this uid, as a bind mount would be.
  mkdirSync(dataDir, { recursive: true });
  // ONLY these keys: an inherited LOCAL_INITIAL_PASSWORD or SESSION_SECRET would skip the generation under test.
  // biome-ignore-start lint/style/noProcessEnv: the child's environment IS the subject; it needs this process's PATH to find `node`.
  // biome-ignore-start lint/style/useNamingConvention: environment variable names are the entrypoint's fixed upper-case keys.
  const childEnv = { PATH: process.env["PATH"] ?? "", AUTH_MODE: "local", DATA_DIR: dataDir };
  // biome-ignore-end lint/style/useNamingConvention: end of the block above
  // biome-ignore-end lint/style/noProcessEnv: end of the block above
  const boot = (): SpawnSyncReturns<string> => spawnSync("sh", [join(repoRoot, "docker/entrypoint.sh"), "true"], { env: childEnv, encoding: "utf8" });
  const passwordFile = join(dataDir, "secrets", "initial_password");

  const first = boot();
  expect(first.status, first.stderr).toBe(0);
  const password = readFileSync(passwordFile, "utf8");
  expect(password.length).toBeGreaterThanOrEqual(20);
  const firstLog = `${first.stdout}${first.stderr}`;
  // Positive control: the first-boot banner DID print, and it names where the password is read from.
  expect(firstLog).toContain("FIRST BOOT");
  expect(firstLog).toContain(passwordFile);
  expect(firstLog).not.toContain(password);

  const later = boot();
  expect(later.status, later.stderr).toBe(0);
  expect(readFileSync(passwordFile, "utf8")).toBe(password);
  expect(`${later.stdout}${later.stderr}`).not.toContain(password);
});

// What `docker compose config --format json` resolves: an environment value is a string, or null for a key the file leaves unset.
const resolvedOrbweaverSchema = z.object({ services: z.object({ orbweaver: z.object({ environment: z.record(z.string(), z.string().nullable()) }) }) });
const resolvedServicesSchema = z.object({
  services: z.record(
    z.string(),
    z.object({ ports: z.array(z.record(z.string(), z.unknown())).optional(), environment: z.record(z.string(), z.string().nullable()).optional() }),
  ),
});

test("every compose shape resolves (the base and every overlay)", ({ repoRoot, scratch, skip }) => {
  const probe = spawnSync("docker", ["compose", "version"], { encoding: "utf8" });
  if (probe.status !== 0) {
    // A LOUD skip, never a silent pass: without compose on the host these shapes were not validated here.
    skip("docker compose is not available on this host — the compose shapes were not validated here");
  }
  // The secrets overlay interpolates ORB_SECRETS_DIR and refuses a missing file, so the probe points it at a
  // scratch dir of empty files through compose's own --env-file (interpolation input, never the container env).
  const secretsDir = join(scratch, "secrets");
  mkdirSync(secretsDir, { recursive: true });
  for (const f of ["session_secret", "local_initial_password", "oidc_client_secret", "credentials_key", "openrouter_api_key"]) {
    writeFileSync(join(secretsDir, f), "");
  }
  const interpolation = join(scratch, "compose.env");
  // The tunnel overlay refuses to resolve without a token; a placeholder proves the shape, never a tunnel.
  writeFileSync(interpolation, `ORB_SECRETS_DIR=${secretsDir}\nCLOUDFLARE_TUNNEL_TOKEN=placeholder-token\n`);
  const run = (files: readonly string[], profiles: readonly string[] = []): SpawnSyncReturns<string> =>
    spawnSync(
      "docker",
      ["compose", "--env-file", interpolation, ...files.flatMap((f) => ["-f", f]), ...profiles.flatMap((p) => ["--profile", p]), "config", "--quiet"],
      { cwd: repoRoot, encoding: "utf8" },
    );
  const shapes: readonly (readonly [readonly string[], readonly string[]])[] = [
    [["docker-compose.yaml"], []],
    [["docker-compose.yaml", "docker/compose.build.yaml"], []],
    [["docker-compose.yaml", "docker/compose.host-network.yaml"], []],
    [["docker-compose.yaml", "docker/compose.secrets.yaml"], []],
    [["docker-compose.yaml", "docker/compose.dev.yaml"], []],
    [["docker-compose.yaml", "docker/compose.cloudflared.yaml"], []],
  ];
  for (const [files, profiles] of shapes) {
    const result = run(files, profiles);
    expect(result.status, `${files.join(" + ")} ${profiles.join(",")}: ${result.stderr}`).toBe(0);
  }

  // The RESOLVED container environment, after compose merges env_file and every overlay's `environment:`.
  // single-user resolves an unset BIND_HOST to loopback (foundation/env/bind.ts), so the base shape must bind
  // every interface INSIDE the container or the published port reaches nothing; the host-network shape must
  // drop the widened peer set so the app refuses ORB_BIND=0.0.0.0 there; the dev shape must not inherit the
  // container bind, because a development build refuses a non-loopback BIND_HOST.
  const resolvedEnv = (files: readonly string[]): Readonly<Record<string, string | null>> => {
    const result = spawnSync("docker", ["compose", "--env-file", interpolation, ...files.flatMap((f) => ["-f", f]), "config", "--format", "json"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(result.status, result.stderr).toBe(0);
    return resolvedOrbweaverSchema.parse(JSON.parse(result.stdout)).services.orbweaver.environment;
  };
  const base = resolvedEnv(["docker-compose.yaml"]);
  expect(base["BIND_HOST"]).toBe("0.0.0.0");
  expect(base["AUTH_FALLBACK_TRUSTED_PEERS"]).toMatch(/^172\.16\.0\.0\/12,/u);
  const hostNetwork = resolvedEnv(["docker-compose.yaml", "docker/compose.host-network.yaml"]);
  expect(hostNetwork["BIND_HOST"]).toBe("127.0.0.1");
  expect(hostNetwork["AUTH_FALLBACK_TRUSTED_PEERS"]).toBe("");
  // Neither shape states the fallback, so switching AUTH_MODE alone moves it with the mode.
  expect(base).not.toHaveProperty("AUTH_FALLBACK");
  expect(hostNetwork).not.toHaveProperty("AUTH_FALLBACK");
  expect(resolvedEnv(["docker-compose.yaml", "docker/compose.dev.yaml"])).not.toHaveProperty("BIND_HOST");

  // The tunnel container only dials OUT to Cloudflare and reaches the app over the project network: it publishes
  // nothing, and the app's own publication stays on loopback.
  const tunnel = spawnSync(
    "docker",
    ["compose", "--env-file", interpolation, "-f", "docker-compose.yaml", "-f", "docker/compose.cloudflared.yaml", "config", "--format", "json"],
    { cwd: repoRoot, encoding: "utf8" },
  );
  expect(tunnel.status, tunnel.stderr).toBe(0);
  const { services } = resolvedServicesSchema.parse(JSON.parse(tunnel.stdout));
  expect(services["cloudflared"]?.ports ?? []).toEqual([]);
  expect(services["cloudflared"]?.environment?.["TUNNEL_TOKEN"]).toBe("placeholder-token");
  expect(services["orbweaver"]?.ports?.map((port) => port["host_ip"])).toEqual(["127.0.0.1"]);
});

// The tunnel overlay's image and the share relay's download are two artifacts of one cloudflared release. A pin moved
// on one side alone leaves the other on the older release, so the image tag must name the relay pin's version, and the
// image stays pinned by digest.
test("the tunnel overlay runs the cloudflared release the share relay pins", ({ repoRoot }) => {
  const overlay = z
    .object({ services: z.object({ cloudflared: z.object({ image: z.string() }) }) })
    .parse(parse(read(repoRoot, "docker/compose.cloudflared.yaml")));
  const image = /^cloudflare\/cloudflared:(?<tag>[^@]+)@sha256:[0-9a-f]{64}$/u.exec(overlay.services.cloudflared.image);
  expect(image?.groups?.["tag"], overlay.services.cloudflared.image).toBe(CLOUDFLARED_PIN.version);
});

// The sandbox is PERMISSIVE by owner ruling: the point of the dev container is to run without prompts, and its
// firewall stops accidental egress, not a steered agent (.devcontainer/README.md). These pins keep
// the bypass CONTAINER-ONLY — the launcher and the devcontainer's own config carry it; the committed project
// settings carry no mode at all, because a project-level pin overrides the owner's user-level `auto` in
// every host session (that override was the whole pain the ruling settled).
test("the sandbox launcher starts Claude permissive and passes extra args through", async ({ fakeBin, repoRoot, scratch }) => {
  const callsPath = join(scratch, "npx-calls");
  await fakeBin(
    "npx",
    `import { appendFileSync } from "node:fs";
const lines = ["--- call ---", ...process.argv.slice(2).map((argument) => \`<\${argument}>\`), ""];
appendFileSync(${JSON.stringify(callsPath)}, lines.join("\\n"));
`,
  );

  const run = (...args: readonly string[]): SpawnSyncReturns<string> =>
    spawnSync("bash", [join(repoRoot, "scripts/dev/sandbox.sh"), "--here", ...args], {
      cwd: repoRoot,
      encoding: "utf8",
    });

  const bare = run();
  expect(bare.status).toBe(0);
  expect(readFileSync(callsPath, "utf8")).toContain("<claude --dangerously-skip-permissions; exec zsh -l>");

  const passthrough = run("--", "--resume");
  expect(passthrough.status).toBe(0);
  expect(readFileSync(callsPath, "utf8")).toContain("<claude --dangerously-skip-permissions --resume; exec zsh -l>");

  const shell = run("--shell");
  expect(shell.status).toBe(0);
  expect(readFileSync(callsPath, "utf8")).toContain("<exec zsh -l>");
});

const projectSettingsSchema = z.looseObject({ permissions: z.looseObject({ defaultMode: z.string().optional() }).optional() });

test("the devcontainer persists bypass in the container only, never in project settings", ({ repoRoot }) => {
  const config = readFileSync(join(repoRoot, ".devcontainer/devcontainer.json"), "utf8");
  const readme = readFileSync(join(repoRoot, ".devcontainer/README.md"), "utf8");
  const projectSettings = projectSettingsSchema.parse(JSON.parse(readFileSync(join(repoRoot, ".claude/settings.json"), "utf8")));

  // the extension inside the container boots permissive…
  expect(config).toContain('"claudeCode.allowDangerouslySkipPermissions": true');
  expect(config).toContain('"claudeCode.initialPermissionMode": "bypassPermissions"');
  // …and so does a bare `claude` in its terminal: the container's OWN settings volume is seeded.
  expect(config).toContain("defaultMode:'bypassPermissions'");
  expect(config).toContain("skipDangerousModePermissionPrompt=true");
  // the host is untouched: no mode pinned in the committed project file
  expect(projectSettings.permissions?.defaultMode).toBeUndefined();
  expect(readme).toContain("claude --dangerously-skip-permissions");
  expect(readme).not.toContain("--unsafe-bypass-permissions");
});
