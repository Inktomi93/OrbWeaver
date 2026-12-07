// A new plugin upload whose provider names a feature key this build does not know, at the server level or on a route,
// is refused at install with the key and the path of the block that holds it, and nothing installs; the same manifest
// without the key installs.
// @subject packages/contracts/src/inference/provider-schema.ts
// @subject packages/contracts/src/plugin/manifest.ts
// @subject packages/server/src/domain/plugin/substrate/manifest.ts

import { PLUGIN_PROVIDER_ID_PREFIX } from "@orb/contracts/inference";
import type { PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY } from "@orb/contracts/plugin";
import { ManifestInvalidError } from "@orb/server/domain/plugin";
import { forged } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, makePluginBundle } from "@orb/testkit/node/composed";

const PLUGIN = "quirk-plugin";
const GUEST_SOURCE = "orb.host(1);";
// An old spelling of a known key, the case the refusal exists for.
const UNKNOWN_KEY = "strictJSON";

const SERVER_FEATURES = { detectServer: true };
const ROUTE_FEATURES = { strictJson: "default-on" };

function manifestWith(server: Record<string, unknown>, route: Record<string, unknown>): PluginManifest {
  return forged<PluginManifest>({
    id: PLUGIN,
    name: "Quirks",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Contributes one endpoint provider.",
    capabilities: [],
    providers: [
      {
        id: `${PLUGIN_PROVIDER_ID_PREFIX}${PLUGIN}/endpoint`,
        label: "Endpoint",
        auth: "endpoint",
        catalog: "url",
        metered: false,
        features: server,
        routes: [{ wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"], features: route }],
      },
    ],
  });
}

const LEVELS = {
  server: { manifest: manifestWith({ ...SERVER_FEATURES, [UNKNOWN_KEY]: true }, ROUTE_FEATURES), path: "providers.0.features" },
  route: { manifest: manifestWith(SERVER_FEATURES, { ...ROUTE_FEATURES, [UNKNOWN_KEY]: "default-on" }), path: "providers.0.routes.0.features" },
} as const;

test.for(Object.entries(LEVELS))("a provider feature key this build does not know, at the %s level, refuses the install by key and path", async ([, level]) => {
  await using root = await createServerHarness({ startJobs: false });
  const caller = await root.principalFor(root.ownerId);
  const refusal = await root.services.plugin.install({ caller, bundle: makePluginBundle(level.manifest, GUEST_SOURCE, root.clock.now()), grant: [] }).then(
    () => null,
    (err: unknown) => err,
  );

  const afterRefusal = (await root.services.plugin.list({ caller })).map((plugin) => plugin.slug);
  // Positive control: the same manifest without the unknown key installs through the same verb.
  await root.services.plugin.install({
    caller,
    bundle: makePluginBundle(manifestWith(SERVER_FEATURES, ROUTE_FEATURES), GUEST_SOURCE, root.clock.now()),
    grant: [],
  });

  expect({
    refused: refusal instanceof ManifestInvalidError,
    names: refusal instanceof Error && refusal.message.includes(`${level.path}:`) && refusal.message.includes(`"${UNKNOWN_KEY}"`),
    afterRefusal,
    afterControl: (await root.services.plugin.list({ caller })).map((plugin) => plugin.slug),
  }).toEqual({ refused: true, names: true, afterRefusal: [], afterControl: [PLUGIN] });
});
