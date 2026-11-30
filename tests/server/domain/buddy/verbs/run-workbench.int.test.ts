// @subject packages/server/src/domain/buddy/verbs/run-workbench.ts
// @subject packages/server/src/domain/buddy/verbs/set-grants.ts
// @subject packages/server/src/infra/plugin-host/process-runtime.ts
// The buddy's workbench run through the composed root, with the real plugin broker behind its `js` command (D60,
// D363). A `js` script runs in a guest with no grants, chat or host bridge: it holds no ambient authority, every host
// call and fetch is refused, and each guest limit stops it with that limit named. Every host command asks `canAgent`
// over the standing read when it runs, so a buddy without the grant runs nothing.

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import type { AgentAction } from "@orb/contracts/identity";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import type { HostCommand, WorkbenchRunResult } from "@orb/workbench";
import { z } from "zod";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { HOST_COMMAND_ACTION, RUN_CHANGES } from "#workbench/commands.ts";
import { hostRefusalText } from "#workbench/host-result.ts";
import { HOST_REFUSED_EXIT } from "#workbench/refusal-line.ts";
import { buddyModel } from "../buddy-model.ts";

type Finished = Extract<WorkbenchRunResult, { readonly kind: "finished" }>;
type RunScript = (script: string) => Promise<Finished>;

async function turnBuddyOn(root: ServerTestHarness, on: boolean): Promise<void> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: on } });
}

/** A run of one script for a new member who hatched a buddy and approved `grants` for it. */
async function buddyOf(root: ServerTestHarness, grants: readonly AgentAction[]): Promise<RunScript> {
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants, connectionId: await buddyModel(caller) });
  const session = await caller.buddy.startSession({ name: "scratch" });
  const principal = await root.principalFor(member.id);
  return async (script: string): Promise<Finished> => {
    const result = await root.services.buddy.runWorkbench({ principal, sessionId: session.id, script });
    if (result.kind !== "finished") {
      throw new Error(`the run stopped: ${result.limit}: ${result.detail}`);
    }
    return result;
  };
}

/** Pipe `source` to the `js` command, as the buddy's model would. */
const js = (source: string): string => `printf '%s' '${source}' | js`;

test("a js script holds no process, require or fetch, and its host call and fetch are refused", { tags: ["slow"], timeout: 60_000 }, async () => {
  await using root = await createServerHarness({ pluginSpawn: spawn });
  await turnBuddyOn(root, true);
  const run = await buddyOf(root, [HOST_COMMAND_ACTION.js]);

  // The guest ran: it sees the one name the realm installs, and nothing of the host's.
  expect(await run(js("console.log(typeof orb, typeof process, typeof require, typeof fetch)"))).toMatchObject({
    exitCode: 0,
    stdout: "object undefined undefined undefined\n",
  });
  const hostCall = await run(js('orb.host(1).variables.get("x")'));
  expect(hostCall).toMatchObject({ exitCode: 1, stdout: "" });
  expect(hostCall.stderr).toMatch(/^js: plugin capability not granted: /u);
  const fetched = await run(js('(async () => { await orb.host(1).net.fetch("https://example.com"); console.log("fetched"); })()'));
  expect(fetched).toMatchObject({ exitCode: 1, stdout: "", stderr: "js: plugin capability not granted: net.fetch\n" });
});

test("the guest heap, the CPU window and the settlement wall each stop a js script with that limit named", { tags: ["slow"], timeout: 90_000 }, async () => {
  await using root = await createServerHarness({ pluginSpawn: spawn });
  await turnBuddyOn(root, true);
  const run = await buddyOf(root, [HOST_COMMAND_ACTION.js]);

  const heap = await run(js("const held = []; for (;;) held.push(new Array(100000).fill(1.5));"));
  expect(heap).toMatchObject({ exitCode: 1, stdout: "" });
  expect(heap.stderr).toMatch(/^js: out of memory/u);
  const cpu = await run(js("for (;;) {}"));
  expect(cpu.stderr).toMatch(/^js: plugin host: the run passed its \d+ms CPU window/u);
  // A guest that throws the interrupt's own word is not mistaken for the host's limit.
  const forged = await run(js('throw new Error("interrupted")'));
  expect(forged.stderr).toMatch(/^js: interrupted/u);
  const wall = await run(js("(async () => { await new Promise(() => {}); })()"));
  expect(wall.stderr).toMatch(/^js: plugin host: invocation ended — it did not settle within its \d+ms wall\n$/u);
});

test("a buddy without the grant runs no host command and names why, while its user's grant runs the same script", {
  tags: ["slow"],
  timeout: 60_000,
}, async () => {
  await using root = await createServerHarness({ pluginSpawn: spawn });
  await turnBuddyOn(root, true);
  const commands = ["check", "build", "run", "logs"] as const satisfies readonly HostCommand[];
  // `logs` reads the plugin log here, since the session holds no run output to name.
  const invocation = (command: (typeof commands)[number]): string => (command === "logs" ? "logs plugin" : command);
  const granted = await buddyOf(root, [...new Set(Object.values(HOST_COMMAND_ACTION))]);
  const ungranted = await buddyOf(root, []);
  const script = [`${js('console.log("ran")')}; echo js=$?`, ...commands.map((command) => `${invocation(command)} 2>/dev/null; echo ${command}=$?`)].join("; ");

  // The control: with its grants each command runs, so an empty /work answers its own failure and no refusal.
  const ran = await granted(script);
  expect(ran.stdout).toMatch(/^ran\njs=0\ncheck=1\nbuild=1\nrun=1\nlogs=1\n$/u);
  const refused = await ungranted(script.replaceAll(" 2>/dev/null", ""));
  const code = String(HOST_REFUSED_EXIT);
  expect(refused.stdout).toBe(`js=${code}\ncheck=${code}\nbuild=${code}\nrun=${code}\nlogs=${code}\n`);
  expect(refused.stderr).toBe(
    (["js", ...commands] as const)
      .map((command) => hostRefusalText(command, { cause: "agent", refusal: "not-granted", action: HOST_COMMAND_ACTION[command] }))
      .join(""),
  );
});

test("a buddy without workspace-write keeps no file its script wrote and names why, while the grant keeps them", async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root, true);
  const granted = await buddyOf(root, [RUN_CHANGES.action]);
  const ungranted = await buddyOf(root, []);
  const write = "printf kept > /work/kept.txt && echo wrote";
  const refusal = hostRefusalText(RUN_CHANGES.name, { cause: "agent", refusal: "not-granted", action: RUN_CHANGES.action });

  // The control: with the grant the run's write is committed, and the next run reads it back.
  expect(await granted(write)).toMatchObject({ exitCode: 0, stdout: "wrote\n", stderr: "" });
  expect(await granted("cat /work/kept.txt")).toMatchObject({ exitCode: 0, stdout: "kept" });

  const refused = await ungranted(write);
  expect(refused).toMatchObject({ exitCode: HOST_REFUSED_EXIT, stdout: "wrote\n", stderr: refusal, changes: { written: new Map(), removed: [] } });
  expect(await ungranted("test ! -e /work/kept.txt && echo absent")).toMatchObject({ exitCode: 0, stdout: "absent\n", stderr: "" });
});

const SDK = new URL("../../../../../packages/plugin-sdk/", import.meta.url);
const shipped = (path: string): Promise<string> => readFile(new URL(path, SDK), "utf8");

test("a run reads the SDK, loads a skill by name from /skills and reads /examples, and none of the three takes a write", {
  tags: ["slow"],
  timeout: 60_000,
}, async () => {
  await using root = await createServerHarness();
  await turnBuddyOn(root, true);
  const run = await buddyOf(root, [RUN_CHANGES.action]);

  expect((await run("ls /sdk")).stdout).toBe("README.md\nframe.d.ts\nmain.d.ts\nshared.d.ts\nui.d.ts\n");
  expect((await run("cat /skills/README.md")).stdout).toBe(await shipped("skills/README.md"));
  expect((await run("cat /skills/prompt-transforms.md")).stdout).toBe(await shipped("skills/prompt-transforms.md"));
  expect((await run("cat /examples/oracle-deck/manifest.json")).stdout).toBe(
    await readFile(new URL("../../../../../packages/showcase-plugins/bundles/oracle-deck/manifest.json", import.meta.url), "utf8"),
  );

  // A refused redirection ends its script, so each mount takes its own run. The control: the /work write before it
  // comes back, and nothing else does.
  for (const script of ["echo kept > notes.txt; echo x > /skills/planted.md", "echo y >> /sdk/main.d.ts", "rm /examples/oracle-deck/manifest.json"]) {
    const refused = await run(script);
    expect(refused.stderr).toContain("read-only file system");
    expect([...refused.changes.written.keys(), ...refused.changes.removed]).toEqual(script.startsWith("echo kept") ? ["notes.txt"] : []);
  }

  // The next run is seeded from the session's head: the /work file is there, and no mount write is.
  const next = await run("cat notes.txt; ls /skills/planted.md; echo planted=$?; grep -c '^y$' /sdk/main.d.ts; find . -type f");
  expect(next.stdout).toMatch(/^kept\nplanted=[1-9]\d*\n0\n\.\/notes\.txt\n$/u);
});

test("a run and a grant change are refused before hatch and while the instance switch is off", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  const principal = await root.principalFor(member.id);
  const sessionId = root.idSource.typeId(ID_PREFIX.buddyBranch);
  await turnBuddyOn(root, true);

  await expect(caller.buddy.setGrants({ actions: [HOST_COMMAND_ACTION.js] })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notHatched } });
  await expect(root.services.buddy.runWorkbench({ principal, sessionId, script: "true" })).rejects.toMatchObject({ code: BUDDY_OP_CODES.notHatched });
  await caller.buddy.hatch({ grants: [HOST_COMMAND_ACTION.js], connectionId: await buddyModel(caller) });

  await turnBuddyOn(root, false);
  await expect(caller.buddy.setGrants({ actions: [] })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.disabled } });
  await expect(root.services.buddy.runWorkbench({ principal, sessionId, script: "true" })).rejects.toMatchObject({ code: BUDDY_OP_CODES.disabled });
});

const LOG_SCAN_LIMIT = 500;
const stopRecordSchema = z.looseObject({ level: z.string(), sessionId: typeIdSchema(ID_PREFIX.buddyBranch).optional(), limit: z.string().optional() });
// Each flat 8 MiB copy stays under just-bash's string limit; sixty of them pass the bash child's heap.
const HEAP_FILL = `x=a; for i in $(seq 23); do x=$x$x; done; for i in $(seq 60); do declare "v$i=\${x/a/$i}"; done; echo filled`;

test("the host logs each stopped run with its stop code and session, and no finished one", { tags: ["slow"], timeout: 60_000 }, async () => {
  await using root = await createServerHarness({ logLevel: "warn" });
  await turnBuddyOn(root, true);
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  const session = await caller.buddy.startSession({ name: "scratch" });
  const principal = await root.principalFor(member.id);
  const stops = (): readonly z.infer<typeof stopRecordSchema>[] =>
    root.observability
      .logLines(LOG_SCAN_LIMIT)
      .map((line) => stopRecordSchema.parse(JSON.parse(line)))
      .filter((record) => record.sessionId === session.id && record.limit !== undefined);

  expect(await root.services.buddy.runWorkbench({ principal, sessionId: session.id, script: "echo honest" })).toMatchObject({ kind: "finished" });
  expect(stops()).toStrictEqual([]);
  expect(await root.services.buddy.runWorkbench({ principal, sessionId: session.id, script: HEAP_FILL })).toMatchObject({ kind: "stopped", limit: "heap" });
  expect(stops()).toStrictEqual([expect.objectContaining({ level: "warn", limit: "heap" })]);
});
