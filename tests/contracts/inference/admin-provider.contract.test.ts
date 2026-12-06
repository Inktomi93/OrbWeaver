// An admin provider edit's wire shape carries no endpoint field: users' keys ride the id to its base URL, so a patch
// that names one is refused at the parse, before any verb runs. The editable fields parse, and `null` clears.
import type { AdminProviderPatch, ProviderDef } from "@orb/contracts/inference";
import { adminProviderPatchSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

// Every definition field the patch leaves out. A new `ProviderDef` field fails tsc here until it is either editable or
// listed as fixed.
const ENDPOINT_VALUES = {
  id: "acme-moved",
  auth: "endpoint",
  baseUrl: "https://elsewhere.test/v1",
} as const satisfies Record<Exclude<keyof ProviderDef, keyof AdminProviderPatch>, unknown>;

test("a patch that names an endpoint field is refused, and the editable fields with a clear parse", () => {
  const match = { wire: "openai-compat", dialect: "openai-compatible", path: null, apis: ["chat-completions"] } as const;
  const editable = { label: "Acme", docsUrl: null, features: null, metered: false, routes: [{ match, serves: null, features: null }] };
  expect(adminProviderPatchSchema.parse(editable)).toEqual(editable);
  for (const [field, value] of Object.entries(ENDPOINT_VALUES)) {
    expect(adminProviderPatchSchema.safeParse({ ...editable, [field]: value }).success, field).toBe(false);
  }
  // A route's endpoint is its identity, never an edit: a route patch that names a new wire, dialect or path is refused.
  for (const [field, value] of Object.entries({ wire: "anthropic-messages", dialect: "openrouter", path: "/beta" })) {
    expect(adminProviderPatchSchema.safeParse({ routes: [{ match, [field]: value }] }).success, field).toBe(false);
  }
});
