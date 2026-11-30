// @subject packages/server/src/domain/buddy/verbs/sessions.ts
// @subject packages/server/src/domain/buddy/verbs/sessions.ts
// What the buddy's session list says of a fork's source, and the shipped examples a session can fork (D365), through the
// composed root and the tRPC door. The Den offers Merge only on a fork and names its source from this read.

import type { Principal } from "@orb/contracts/identity";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { SHOWCASE_PLUGIN_SLUGS } from "@orb/showcase-plugins";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makePluginBundle, requireShowcaseManifest } from "@orb/testkit/node/composed";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { buddyModel } from "../buddy-model.ts";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

const SHOWCASE = "scene-chips";
const INSTALL_NAME = "The Forked One";

interface User {
  readonly principal: Principal;
  readonly caller: Caller;
}

async function buddyRoot(): Promise<ServerTestHarness> {
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createServerHarness());
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  construction.move();
  return root;
}

async function hatchedUser(root: ServerTestHarness): Promise<User> {
  const account = await root.actor();
  const caller = await root.internalCallerFor(account.id);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  return { principal: await root.principalFor(account.id), caller };
}

function installBytes(root: ServerTestHarness, version: string): Uint8Array {
  const manifest = pluginManifestSchema.parse({
    id: "forked",
    name: INSTALL_NAME,
    version,
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "A plugin a familiar forks.",
    capabilities: [],
  });
  return makePluginBundle(manifest, "// v1\n", root.clock.now());
}

test("a listed session names its fork's source and version; a plain session lists none", async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const installed = await root.services.plugin.install({ caller: user.principal, bundle: installBytes(root, "1.0.0"), grant: [] });
  const plain = await user.caller.buddy.startSession({ name: "plain" });
  const fromInstall = await user.caller.buddy.forkPlugin({ name: "from install", source: { kind: "install", pluginId: installed.id } });
  const fromExample = await user.caller.buddy.forkPlugin({ name: "from example", source: { kind: "showcase", slug: SHOWCASE } });

  const forks = new Map((await user.caller.buddy.listSessions()).map((session) => [session.id, session.fork]));
  expect(forks.get(plain.id)).toBeNull();
  expect(forks.get(fromInstall.id)).toEqual({ sourceKind: "install", sourceName: INSTALL_NAME, version: "1.0.0" });
  const shipped = await requireShowcaseManifest(SHOWCASE);
  expect(forks.get(fromExample.id)).toEqual({ sourceKind: "showcase", sourceName: shipped.name, version: shipped.version });
});

test("a fork reads the version its newest upstream import brought, and an uninstalled source still reads by name", async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);
  const installed = await root.services.plugin.install({ caller: user.principal, bundle: installBytes(root, "1.0.0"), grant: [] });
  const session = await user.caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId: installed.id } });

  await root.services.plugin.upgrade({ caller: user.principal, pluginId: installed.id, bundle: installBytes(root, "1.1.0") });
  expect(await user.caller.buddy.mergeUpstream({ sessionId: session.id })).toMatchObject({ kind: "merged", toVersion: "1.1.0" });
  expect((await user.caller.buddy.listSessions()).find((listed) => listed.id === session.id)?.fork).toEqual({
    sourceKind: "install",
    sourceName: INSTALL_NAME,
    version: "1.1.0",
  });

  await root.services.plugin.uninstall({ caller: user.principal, pluginId: installed.id });
  expect((await user.caller.buddy.listSessions()).find((listed) => listed.id === session.id)?.fork).toMatchObject({ sourceName: INSTALL_NAME });
});

test("another user's forks never appear in a caller's list", async () => {
  await using root = await buddyRoot();
  const owner = await hatchedUser(root);
  const other = await hatchedUser(root);
  await owner.caller.buddy.forkPlugin({ name: "mine", source: { kind: "showcase", slug: SHOWCASE } });

  expect((await owner.caller.buddy.listSessions()).map((session) => session.fork?.sourceKind)).toEqual(["showcase"]);
  expect(await other.caller.buddy.listSessions()).toEqual([]);
});

test("the examples door lists every shipped showcase plugin, named by its manifest, and a caller with no buddy is refused", async () => {
  await using root = await buddyRoot();
  const user = await hatchedUser(root);

  const listed = await user.caller.buddy.examples();
  expect(listed.map((example) => example.slug)).toEqual([...SHOWCASE_PLUGIN_SLUGS]);
  for (const example of listed) {
    expect(example.name).toBe((await requireShowcaseManifest(example.slug)).name);
  }
  // Each listed slug is one the fork door takes.
  const first = listed[0];
  expect(first).toBeDefined();
  await expect(user.caller.buddy.forkPlugin({ name: "from the list", source: { kind: "showcase", slug: first?.slug ?? "" } })).resolves.toMatchObject({
    name: "from the list",
  });

  const bare = await root.internalCallerFor((await root.actor()).id);
  await expect(bare.buddy.examples()).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notHatched } });
});
