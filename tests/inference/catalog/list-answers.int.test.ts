// @subject packages/inference/src/backends/wire/model-listing.ts
// A model list's three answers read apart in the picker: a list with models is listed, a list that answers with none is
// "listed: false" with no key verdict, and a service that did not answer, or answered a key refusal, is "listed: false" with
// its own reason and, for the refusal, the key's verdict. A list that names one id twice keeps its first row.
import type { ModelListing } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const ANTHROPIC_PROVIDER = "anthropic";
const MODEL_ROW = { type: "model", id: "claude-opus-5-5", ["display_name"]: "Opus", ["created_at"]: "2026-01-01T00:00:00Z" };

async function listingFor(answer: () => Response): Promise<ModelListing> {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(answer()) });
  return await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId: ANTHROPIC_PROVIDER,
    key: RUNTIME_KEY,
    signal: new AbortController().signal,
  });
}

test("a list with models is listed, a list with none is not and judges no key, and a duplicated id keeps its first row", async () => {
  const some = await listingFor(() => Response.json({ data: [MODEL_ROW, { ...MODEL_ROW, ["display_name"]: "Second" }], ["has_more"]: false }));
  expect(some).toMatchObject({ listed: true, models: [{ id: "claude-opus-5-5", name: "Opus" }] });
  expect(some.listed && some.models).toHaveLength(1);

  const none = await listingFor(() => Response.json({ data: [], ["has_more"]: false }));
  expect(none.listed).toBe(false);
  expect(none).not.toHaveProperty("keyRefused");
});

test("a service that did not answer and one that refused the key read as their own reasons, only the refusal judging the key", async () => {
  const none = await listingFor(() => Response.json({ data: [], ["has_more"]: false }));
  const down = await listingFor(() =>
    Response.json({ type: "error", error: { type: "overloaded_error", message: "busy" } }, { status: HTTP_STATUS.serviceUnavailable }),
  );
  const refused = await listingFor(() =>
    Response.json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, { status: HTTP_STATUS.unauthorized }),
  );
  expect(down).toMatchObject({ listed: false });
  expect(down).not.toHaveProperty("keyRefused");
  expect(refused).toMatchObject({ listed: false, keyRefused: true });
  // Three different answers, three different sentences: the pane can tell "no models" from "did not answer".
  expect(new Set([none, down, refused].map((listing) => (listing.listed ? "" : listing.reason))).size).toBe(3);
});
