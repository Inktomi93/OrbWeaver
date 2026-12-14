// A connection's minted name carries its provider's name and its model, never the picker's "added by an admin" marker: an
// admin row with no fixed server of its own lets each connection name its server, and the marker would travel into every
// stored name. A row with a host and a built-in row keep the qualifier they have always had.
// @subject packages/server/src/domain/connection/substrate/connection.ts
// @subject packages/contracts/src/inference/providers.ts

import { ADMIN_PROVIDER_LABEL_MARKER, BUILTIN_PROVIDERS, CONNECTION_LABEL_SEPARATOR, modelIdSchema, providerDisplayLabel } from "@orb/contracts/inference";
import { makeProviderRow, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { mintConnectionLabel } from "#server/domain/connection/substrate/connection.ts";

const MODEL = modelIdSchema.parse("acme-model");
const OWN_SERVER_ROW = makeProviderRow("acme-box", { label: "Acme box" });
const HOSTED_ROW = makeProviderRow("acme-hosted", { label: "Acme", auth: "apiKey", baseUrl: "https://api.acme.test/v1" });
const [BUILTIN_ROW] = nonEmpty([...BUILTIN_PROVIDERS]);
const [GOOGLE_ROW] = nonEmpty(BUILTIN_PROVIDERS.filter((row) => row.id === "google"));

test("a connection on an admin row with no server of its own is filed under the row's label and the model, without the admin marker", () => {
  const minted = mintConnectionLabel(OWN_SERVER_ROW, MODEL, [], undefined);
  expect(minted).toBe(`${OWN_SERVER_ROW.label}${CONNECTION_LABEL_SEPARATOR}${MODEL}`);
  expect(minted).not.toContain(ADMIN_PROVIDER_LABEL_MARKER);
  // The picker still tells the row apart from a built-in row of the same label.
  expect(providerDisplayLabel(OWN_SERVER_ROW)).toContain(ADMIN_PROVIDER_LABEL_MARKER);
});

test("a hosted admin row and a built-in row keep the provider name the picker shows", () => {
  expect(mintConnectionLabel(HOSTED_ROW, MODEL, [], undefined)).toBe(`${providerDisplayLabel(HOSTED_ROW)}${CONNECTION_LABEL_SEPARATOR}${MODEL}`);
  expect(mintConnectionLabel(BUILTIN_ROW, MODEL, [], undefined)).toBe(`${providerDisplayLabel(BUILTIN_ROW)}${CONNECTION_LABEL_SEPARATOR}${MODEL}`);
  // The built-in label is stated, so a label function that returns the same wrong string on both sides still fails.
  expect(mintConnectionLabel(GOOGLE_ROW, MODEL, [], undefined)).toBe("Google Gemini · acme-model");
});
