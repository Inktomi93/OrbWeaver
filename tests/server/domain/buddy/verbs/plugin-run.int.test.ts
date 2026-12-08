// @subject packages/server/src/domain/plugin/verbs/trial-run.ts
// @subject packages/server/src/domain/buddy/verbs/run-workbench.ts
// @subject packages/server/src/domain/buddy/verbs/fork.ts
// @subject packages/server/src/domain/buddy/substrate/plugin-run.ts
// The buddy's `build`, `run` and `logs plugin` through the composed root with the real plugin broker (D364, D365). A
// showcase fork compiles against the real /sdk mount and installs only its current build. A dev run activates the
// session's build for the buddy alone: reads answer, every write, plugin-scoped call and fetch is refused, its output
// names no id, and it is disposed on every path, a cancelled build included. `logs plugin` reads only the caller's
// own install and answers one absent line for anything else.

import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { BuddyBranchId } from "@orb/kit/ids";
import { finiteReplies } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  guestRunner,
  installGuest,
  requireShowcaseBundle,
} from "@orb/testkit/node/composed";
import type { WorkbenchRunResult } from "@orb/workbench";
import { unzipSync } from "fflate";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { buddyModel } from "../buddy-model.ts";
import { runQueued } from "./build-run.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type Finished = Extract<WorkbenchRunResult, { readonly kind: "finished" }>;
type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type HarnessOptions = NonNullable<Parameters<typeof createServerHarness>[0]>;

type Approval = Awaited<ReturnType<Caller["buddy"]["reviewSession"]>>;

/** The plugin half of a session's approval screen; every session this suite reviews holds a plugin. */
function pluginOf(approval: Approval): NonNullable<Approval["plugin"]> {
  if (approval.plugin === null) {
    throw new Error("the approval screen holds no plugin");
  }
  return approval.plugin;
}

const SLOW = { tags: ["slow" as const], timeout: 120_000 };
const SHOWCASE = "scene-chips";
const PROBE = "probe";

interface Member {
  readonly principal: Principal;
  readonly caller: Caller;
  readonly sessionId: BuddyBranchId;
  readonly run: (script: string) => Promise<Finished>;
}

async function buddyRoot(options: HarnessOptions = {}): Promise<ServerTestHarness> {
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createServerHarness({ pluginSpawn: spawn, ...options }));
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  construction.move();
  return root;
}

async function member(root: ServerTestHarness, fork?: string): Promise<Member> {
  const account = await root.actor();
  const caller = await root.internalCallerFor(account.id);
  const principal = await root.principalFor(account.id);
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
  const session =
    fork === undefined
      ? await caller.buddy.startSession({ name: "dev" })
      : await caller.buddy.forkPlugin({ name: "fork", source: { kind: "showcase", slug: fork } });
  const run = async (script: string): Promise<Finished> => {
    const result = await root.services.buddy.runWorkbench({ principal, sessionId: session.id, script });
    if (result.kind !== "finished") {
      throw new Error(`the run stopped: ${result.limit}: ${result.detail}`);
    }
    return result;
  };
  return { principal, caller, sessionId: session.id, run };
}

/** A bash `printf` that writes `text` to `path` byte for byte. */
const write = (path: string, text: string): string => `printf '%s' '${text.replaceAll("'", "'\\''")}' > ${path}`;

const PROBE_MANIFEST = JSON.stringify(
  pluginManifestSchema.parse({
    id: PROBE,
    name: PROBE,
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Probes what a dev run may reach.",
    capabilities: ["tools.register", "assets.read", "character.ingest", "storage.kv", "net.fetch"],
    netHosts: ["example.com"],
  }),
);

// Each probe answers the call's value or the refusal it met, so the run's own output is the observable. Activation
// tries a write as well, and logs what it met.
const PROBE_SOURCE = `const h = orb.host(1);
async function attempt(call: () => Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify((await call()) ?? null);
  } catch (error) {
    return "refused: " + (error instanceof Error ? error.message : String(error));
  }
}
const card = { spec: "chara_card_v2", spec_version: "2.0", data: { name: "Planted", description: "", personality: "", scenario: "", first_mes: "", mes_example: "" } };
void attempt(() => h.character.ingest(card)).then((outcome) => h.log.info("activation ingest " + outcome));
const parameters = { type: "object", properties: {} };
h.tools.register({ name: "probe", description: "Probe the walls", parameters, handler: async () => [
  "read " + (await attempt(() => h.assets.read("absent"))),
  "ingest " + (await attempt(() => h.character.ingest(card))),
  "storage " + (await attempt(() => h.storage.set("k", "v"))),
  "fetch " + (await attempt(() => h.net.fetch("https://example.com/"))),
].join("\\n") });
h.tools.register({ name: "boom", description: "Throw", parameters, handler: async () => { throw new Error("boom"); } });
h.tools.register({ name: "stall", description: "Never settle", parameters, handler: () => new Promise<string>(() => undefined) });
`;

const writeProbe = `${write(PLUGIN_MANIFEST_ENTRY, PROBE_MANIFEST)}; ${write("main.ts", PROBE_SOURCE)}`;
// A stored id is a UUID or a prefixed type id; the dev run's output carries neither.
const ID_RES = [/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/iu, /_[\da-z]{26}(?![\da-z])/u];

test("a showcase fork checks against /sdk and installs nothing until it builds, then only its current build", SLOW, async () => {
  await using root = await buddyRoot();
  const user = await member(root, SHOWCASE);

  expect(await user.run("check")).toMatchObject({ exitCode: 0, stderr: "" });
  const notBuilt = { cause: { code: BUDDY_OP_CODES.notBundle, message: "this session holds no build of its current source; build it first" } };
  await expect(user.caller.buddy.reviewSession({ sessionId: user.sessionId })).rejects.toMatchObject(notBuilt);
  const approve = async (): ReturnType<typeof user.caller.buddy.installSession> =>
    await user.caller.buddy.installSession({
      sessionId: user.sessionId,
      pin: pluginOf(await user.caller.buddy.reviewSession({ sessionId: user.sessionId })).pin,
      enable: false,
    });

  expect(await user.run("build")).toMatchObject({ exitCode: 0 });
  const installed = await approve();
  const stored = await root.services.plugin.getBundle({ caller: user.principal, pluginId: installed.id });
  // The release build compiled the same source in another process: the install holds exactly those bytes.
  expect(stored.files.get(PLUGIN_MAIN_ENTRY)).toStrictEqual(unzipSync(await requireShowcaseBundle(SHOWCASE))[PLUGIN_MAIN_ENTRY]);

  // An edit after the build leaves the stored build stale, so the install refuses until the next build.
  await user.run(`printf '\\n(globalThis as Record<string, unknown>).edited = 1;\\n' >> main.ts`);
  await expect(user.caller.buddy.reviewSession({ sessionId: user.sessionId })).rejects.toMatchObject(notBuilt);
  await user.run("build");
  const rebuilt = await approve();
  const restored = await root.services.plugin.getBundle({ caller: user.principal, pluginId: rebuilt.id });
  expect(new TextDecoder().decode(restored.files.get(PLUGIN_MAIN_ENTRY))).toContain("edited");

  // Source that no longer compiles has no build to install, whatever the last build held.
  await user.run(`printf '\\nconst broken: number = (;\\n' >> main.ts`);
  await expect(user.caller.buddy.reviewSession({ sessionId: user.sessionId })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notBundle } });
});

test("a dev run activates the build for the buddy alone: reads answer, writes and fetches are refused, and no id leaks", SLOW, async () => {
  await using root = await buddyRoot();
  const user = await member(root);
  await user.run(writeProbe);

  const activated = await user.run("run");
  expect(activated).toMatchObject({ exitCode: 0, stderr: "" });
  expect(activated.stdout).toMatch(/^registered:\n {2}tools: probe, boom, stall\n/u);

  const probed = await user.run("run tool probe");
  expect(probed.exitCode).toBe(0);
  const lines = probed.stdout.split("\n");
  expect(lines).toContain("returned: read null");
  expect(lines.find((line) => line.startsWith("[info] activation ingest "))).toMatch(/refused: .*character\.ingest/u);
  expect(lines.find((line) => line.startsWith("ingest "))).toMatch(/^ingest refused: .*character\.ingest/u);
  expect(lines.find((line) => line.startsWith("storage "))).toMatch(/^storage refused: /u);
  expect(lines.find((line) => line.startsWith("fetch "))).toMatch(/^fetch refused: /u);
  // The planted card never reached the user's library.
  expect((await user.caller.character.list({})).items).toStrictEqual([]);

  for (const output of [activated, probed]) {
    const text = output.stdout + output.stderr;
    for (const id of ID_RES) {
      expect(text).not.toMatch(id);
    }
    expect(text).not.toContain(user.principal.userId);
    expect(text).not.toContain(user.sessionId);
  }
  // Nothing was installed: the run left no plugin behind for the user.
  expect(await root.services.plugin.list({ caller: user.principal })).toStrictEqual([]);
});

// Two Workers, so with a second plugin owner on the box each owner's D349 share is one.
const SHARED_WORKERS = "2";

interface Bystander {
  /** Two of the bystander's plugins each stall to their wall at once, and end together rather than one after the
   *  other: the bystander holds both Workers, so no other owner is counted on the box. */
  readonly holdsBothWorkers: () => Promise<void>;
}

// A dev run instance left undisposed stays a plugin owner on the box, which halves every other owner's share. The
// bystander's two plugins read that split: on one Worker their stalls end one wall apart.
async function bystander(root: ServerTestHarness): Promise<Bystander> {
  const caller = await root.principalFor((await root.actor()).id);
  const ops = { stall: "() => new Promise(() => {})" };
  const stalls = await Promise.all(
    ["keeper-a", "keeper-b"].map(async (slug) => {
      const run = guestRunner({ root, caller, pluginId: await installGuest(root, caller, { slug, capabilities: [] }, ops), chatId: null });
      // A stalled call logs no outcome; the case reads only when it ended.
      return async (): Promise<number> => {
        await run("stall").catch(() => undefined);
        return performance.now();
      };
    }),
  );
  return {
    holdsBothWorkers: async (): Promise<void> => {
      const started = performance.now();
      const ends = await Promise.all(stalls.map((stall) => stall()));
      const wall = Math.min(...ends) - started;
      expect(Math.max(...ends) - Math.min(...ends)).toBeLessThan(wall / 2);
    },
  };
}

test("a dev run is disposed after a throw and after its wall, so it leaves no plugin owner on the box", SLOW, async () => {
  await using root = await buddyRoot({ env: { ["PLUGIN_BROKER_WORKER_MAX"]: SHARED_WORKERS } });
  const others = await bystander(root);
  await others.holdsBothWorkers();
  const user = await member(root);
  await user.run(writeProbe);

  expect(await user.run("run tool boom")).toMatchObject({ exitCode: 1, stderr: expect.stringMatching(/^run: the call failed: .*boom/u) });
  const stalled = await user.run("run tool stall");
  expect(stalled).toMatchObject({ exitCode: 1, stderr: expect.stringMatching(/^run: the call failed: .*did not settle/u) });
  expect(await user.run("run")).toMatchObject({ exitCode: 0 });
  await others.holdsBothWorkers();
});

const USAGE = { promptTokens: 100, completionTokens: 10 };
const bash = (script: string): CorpusProviderCompletion => ({
  text: "",
  toolCalls: [{ name: "bash", argumentsJson: JSON.stringify({ script }) }],
  usage: USAGE,
});
// Long enough for the stalled call to have taken its Worker, and well inside the wall it would hold that Worker for.
const CALL_STARTED_MS = 1000;

test("a build cancelled while its dev run is in a call ends at once and leaves no plugin owner on the box", SLOW, async () => {
  using replies = finiteReplies("cancel-run", [bash("run tool stall")]);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  const served = Promise.withResolvers<void>();
  const edge: typeof fetch = async (input, init) => {
    const response = await provider.execute(new Request(input, init));
    served.resolve();
    return response;
  };
  await using root = await buddyRoot({ providerFetch: edge, startJobs: false, env: { ["PLUGIN_BROKER_WORKER_MAX"]: SHARED_WORKERS } });
  const others = await bystander(root);
  await others.holdsBothWorkers();
  const user = await member(root);
  const connection = await root.services.connection.create({
    principal: user.principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  await user.caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  await user.run(writeProbe);

  const { id } = await user.caller.buddy.send({ sessionId: user.sessionId, text: "Stall." });
  const running = runQueued(root, user.principal, id);
  await served.promise;
  await sleep(CALL_STARTED_MS);
  const cancelled = performance.now();
  await user.caller.workloads.cancel({ id });
  expect(await running).toMatchObject({ status: "cancelled" });
  // The stalled call would have held its Worker to its wall; the cancel ended it well inside that.
  expect(performance.now() - cancelled).toBeLessThan(CALL_STARTED_MS * 3);
  await others.holdsBothWorkers();
});

test("logs plugin reads the caller's own install, and an uninstalled slug or another user's reads as an unknown id", SLOW, async () => {
  await using root = await buddyRoot();
  const user = await member(root);
  const other = await member(root);
  await user.run(write(PLUGIN_MANIFEST_ENTRY, PROBE_MANIFEST));
  const printed = async (script: string): Promise<Pick<Finished, "stdout" | "stderr" | "exitCode">> => {
    const { stdout, stderr, exitCode } = await user.run(script);
    return { stdout, stderr, exitCode };
  };
  const absent = await printed("logs plugin");
  expect(absent).toStrictEqual({ exitCode: 1, stdout: "", stderr: `logs: this session holds no run output "plugin"\n` });

  // Another user's install under the same slug, with a line in its log, stays out of this user's reach.
  const ops = { ping: "(h) => h.storage.get('k')" };
  const theirs = guestRunner({
    root,
    caller: other.principal,
    pluginId: await installGuest(root, other.principal, { slug: PROBE, capabilities: ["storage.kv"] }, ops),
    chatId: null,
  });
  expect(await theirs("ping")).toStrictEqual({ ok: true, value: null });
  expect(await printed("logs plugin")).toStrictEqual(absent);

  const mine = guestRunner({
    root,
    caller: user.principal,
    pluginId: await installGuest(root, user.principal, { slug: PROBE, capabilities: ["storage.kv"] }, ops),
    chatId: null,
  });
  expect(await mine("ping")).toStrictEqual({ ok: true, value: null });
  expect(await user.run("logs plugin")).toMatchObject({ exitCode: 0, stdout: `[info] ${JSON.stringify({ ok: true, value: null })}\n` });
});
