// @subject packages/server/src/entry/http/plugin-bundle.ts
// `GET /api/plugin-bundle/:pluginId` is the one share door for an installed plugin's stored zip (D147): its owner reads
// the exact stored bytes under download headers, and every other caller, a foreign, unknown or malformed id reads the
// same empty 404, so the refusal is no oracle for which ids exist. The request rides the real HTTP entry and the
// product's own sign-in.
import { PLUGIN_BUNDLE_ROUTE, PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { ID_PREFIX } from "@orb/kit/ids";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createAuthModeRoot, mintMember, signIn } from "@orb/testkit/node/auth";
import { makePluginBundle } from "@orb/testkit/node/composed";

const MALFORMED_ID = "not-a-plugin-id";

test("the owner reads the stored bundle zip's exact bytes, and an admin, a co-member, an unknown id and a malformed id read an empty 404", async () => {
  // A public peer, so no request rides the owner fallback: each identity is the credential it presents.
  await using root = await createAuthModeRoot("local", { physicalPeer: () => PUBLIC_PEER_ADDRESS });
  const holder = await signIn(root, await mintMember(root));
  const admin = await signIn(root, await mintMember(root, { role: "admin" }));
  const coMember = await signIn(root, await mintMember(root));

  const manifest = pluginManifestSchema.parse({
    id: "share-door",
    name: "Share door",
    version: "1.2.3",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Holds nothing a guest runs.",
    capabilities: [],
  });
  const bundle = makePluginBundle(manifest, "// nothing to run", root.clock.now());
  const installed = await root.services.plugin.install({ caller: holder.principal, bundle, grant: [] });
  const path = `${PLUGIN_BUNDLE_ROUTE}/${installed.id}`;

  const served = await root.http.request(path, { headers: holder.headers });
  expect(served.status).toBe(HTTP_STATUS.ok);
  expect(new Uint8Array(await served.arrayBuffer())).toEqual(bundle);
  expect(Object.fromEntries(served.headers)).toMatchObject({
    "content-type": "application/octet-stream",
    "content-length": String(bundle.byteLength),
    "content-disposition": 'attachment; filename="share-door-1.2.3.zip"',
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  });

  const refused = [
    ["an admin", path, admin.headers],
    ["a co-member", path, coMember.headers],
    ["an unknown id", `${PLUGIN_BUNDLE_ROUTE}/${root.idSource.typeId(ID_PREFIX.plugin)}`, holder.headers],
    ["a malformed id", `${PLUGIN_BUNDLE_ROUTE}/${MALFORMED_ID}`, holder.headers],
  ] as const;
  for (const [who, url, headers] of refused) {
    const response = await root.http.request(url, { headers });
    expect({ who, status: response.status, body: await response.text() }).toEqual({ who, status: HTTP_STATUS.notFound, body: "" });
  }
});
