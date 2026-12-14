// Every plugin verb that fetches a bundle from a URL takes its caller's cancel: aborting the call ends the held
// download on the wire at once, rather than when the fetch deadline runs out.
// @subject packages/server/src/infra/network/egress.ts
// @subject packages/server/src/domain/plugin/context.ts

import type { Principal } from "@orb/contracts/identity";
import type { PluginBundleHash, PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { PluginId } from "@orb/kit/ids";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makePluginBundle } from "@orb/testkit/node/composed";

const BUNDLE_URL = "https://plugins.example.test/ledger.zip";
const SOURCE = 'orb.host(1).ui.registerCommand({ name: "note", describe: "Note a line", onRun: () => {} });';
// Under the case budget, so a cancel that never reaches the held download fails here with its own message.
const POLL = { timeout: 3000, interval: 10 } as const;

function manifest(version: string): PluginManifest {
  return pluginManifestSchema.parse({
    id: "ledger",
    name: "Ledger",
    version,
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Keeps a ledger.",
    capabilities: ["ui.surface"],
  });
}

interface Fetching {
  readonly plugin: ServerTestHarness["services"]["plugin"];
  readonly caller: Principal;
  readonly pluginId: PluginId;
  readonly bundleHash: PluginBundleHash;
  readonly signal: AbortSignal;
}

interface Verb {
  readonly name: string;
  readonly call: (args: Fetching) => Promise<unknown>;
}

const VERBS: readonly Verb[] = [
  { name: "previewFromUrl", call: ({ plugin, signal }) => plugin.previewFromUrl({ url: BUNDLE_URL, signal }) },
  {
    name: "installFromUrl",
    call: ({ plugin, caller, bundleHash, signal }) => plugin.installFromUrl({ caller, url: BUNDLE_URL, expectedBundleHash: bundleHash, grant: [], signal }),
  },
  { name: "checkForUpdates", call: ({ plugin, caller, signal }) => plugin.checkForUpdates({ caller, signal }) },
  { name: "previewStoredUpgrade", call: ({ plugin, caller, pluginId, signal }) => plugin.previewStoredUpgrade({ caller, pluginId, signal }) },
  {
    name: "upgradeFromStoredUrl",
    call: ({ plugin, caller, pluginId, bundleHash, signal }) => plugin.upgradeFromStoredUrl({ caller, pluginId, expectedBundleHash: bundleHash, signal }),
  },
];

test.for(VERBS)("cancelling $name ends its held bundle download", async ({ call }) => {
  const bundle = makePluginBundle(manifest("1.0.0"), SOURCE, 0);
  let hold: PromiseWithResolvers<AbortSignal> | null = null;
  // A held download the verb never aborts is let go at disposal, so a failed case does not hang the root's teardown.
  const released = Promise.withResolvers<void>();
  await using construction = new AsyncDisposableStack();
  construction.defer(() => released.resolve());
  const root = construction.use(
    await createServerHarness({
      networkExecution: {
        resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]),
        fetch: async (input, init) => {
          const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
          const armed = hold;
          if (armed !== null && signal !== null) {
            hold = null;
            armed.resolve(signal);
            await Promise.race([new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true })), released.promise]);
            signal.throwIfAborted();
          }
          return new Response(Uint8Array.from(bundle), { status: 200, headers: { "content-type": "application/zip" } });
        },
      },
    }),
  );
  const caller = await root.requestPrincipalFor(root.ownerId);
  const unheld = new AbortController().signal;
  const preview = await root.services.plugin.previewFromUrl({ url: BUNDLE_URL, signal: unheld });
  const installed = await root.services.plugin.installFromUrl({ caller, url: BUNDLE_URL, expectedBundleHash: preview.bundleHash, grant: [], signal: unheld });
  const cancel = new AbortController();
  const held = Promise.withResolvers<AbortSignal>();
  hold = held;
  const verb = call({ plugin: root.services.plugin, caller, pluginId: installed.id, bundleHash: preview.bundleHash, signal: cancel.signal });
  const wire = await held.promise;
  expect(wire.aborted).toBe(false);
  cancel.abort();
  await expect.poll(() => wire.aborted, POLL).toBe(true);
  await verb.catch(() => undefined);
});
