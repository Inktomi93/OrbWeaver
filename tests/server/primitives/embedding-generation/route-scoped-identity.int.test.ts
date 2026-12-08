// @subject packages/server/src/primitives/embedding-generation/index.ts
// An embedder's extra body fields and body pair moved from connection columns onto its route's entry. The vector space a
// resolve names must hash byte for byte as the column shape did, or every embedding library would queue a reindex for a
// move that changed no vector: the route resolves the entry's fields to the values the columns held, and the hash reads
// them in key order, so where the body pair now sits beside the headers changes nothing.

import { CUSTOM_OPENAI_PROVIDER_ID, declaredCapabilitySchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { vectorSpaceFingerprint } from "#server/primitives/embedding-generation/index.ts";

const MODEL = "owned-encoder";
const EXTRAS = { truncate: "END", ["input_type"]: "passage" };
const HEADERS = { ["x-box"]: "lab" };
const BODY = { includeBody: { ["encoding_format"]: "float" }, excludeBody: ["user"] };
/** The `transport` column as an embedder stored it before the move, body pair first. */
const COLUMN_TRANSPORT = { ...BODY, headers: HEADERS };
/** The vector-space fingerprint of that column shape: a stated value, so a change to the hash shows even when both sides move together. */
const COLUMN_SHAPE_SPACE = "950d572d62ea2d7fa3bf2466955a38b05d3f554b2d530e85ceffb995746d79d7";

test("an embedder whose body fields sit on its route's entry names the vector space its column shape named", async () => {
  await using root = await createServerHarness({ providerFetch: () => Promise.resolve(Response.json({ data: [{ id: MODEL }] })) });
  const principal = await root.principalFor(root.ownerId);
  const row = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: "http://127.0.0.1:9999/v1",
    model: MODEL,
    transport: { headers: HEADERS },
    declared: declaredCapabilitySchema.parse({
      kind: "embedding",
      embedding: { dims: 8 },
      server: { detectServer: false },
      routes: [{ route: { wire: "openai-compat", api: null, path: null }, extras: EXTRAS, transport: BODY }],
    }),
  });
  const { resolved } = await root.app.runtime.resolve({ signal: new AbortController().signal, principal, task: "embed", connectionId: row.id, reach: "held" });
  expect({ extras: resolved.extras, transport: resolved.transport }).toEqual({ extras: EXTRAS, transport: COLUMN_TRANSPORT });
  const identity = {
    connectionId: resolved.connectionId,
    providerId: resolved.providerId,
    model: resolved.model,
    api: resolved.api,
    wire: resolved.wire,
    baseUrl: resolved.baseUrl,
    capability: resolved.capability,
    features: resolved.features,
    extras: resolved.extras,
    transport: resolved.transport,
  };
  expect(vectorSpaceFingerprint(identity, "embed")).toBe(COLUMN_SHAPE_SPACE);
  expect(vectorSpaceFingerprint(identity, "embed")).toBe(vectorSpaceFingerprint({ ...identity, extras: { ...EXTRAS }, transport: COLUMN_TRANSPORT }, "embed"));
  // The control: the hash does read the body pair, so a route without it names another space.
  expect(vectorSpaceFingerprint(identity, "embed")).not.toBe(vectorSpaceFingerprint({ ...identity, transport: { headers: HEADERS } }, "embed"));
});
