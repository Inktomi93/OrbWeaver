// The provider form's draft: what the schema refuses reaches the admin on the field it is about, in the dialog's words,
// a task picked under another wire never reaches the row, and a stored multi-route row round-trips through the form
// unchanged, each route's edit keyed by that route's identity.
// @subject packages/client/src/features/user-admin/lib/admin-provider-model.ts

import { adminRouteMatchOf, providerDefSchema, providerIdSchema, WIRE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { featureDraftsOf } from "#client/features/user-admin/lib/admin-provider-features.ts";
import type { AdminProviderFormValues } from "#client/features/user-admin/lib/admin-provider-model.ts";
import {
  ADMIN_PROVIDER_DEFAULTS,
  adminProviderDraft,
  adminProviderFormValuesOf,
  adminProviderPatch,
} from "#client/features/user-admin/lib/admin-provider-model.ts";
import { ADMIN_PROVIDER_REFUSAL_TEXT } from "#client/features/user-admin/lib/user-admin-names.ts";

const HOSTED: AdminProviderFormValues = {
  ...ADMIN_PROVIDER_DEFAULTS,
  id: providerIdSchema.parse("acme-cloud"),
  label: "Acme Cloud",
  baseUrl: "https://api.acme.test/v1",
};

test("a valid hosted row drafts the row to send", () => {
  const draft = adminProviderDraft(HOSTED);
  expect(draft).toMatchObject({
    ok: true,
    draft: { id: HOSTED.id, baseUrl: HOSTED.baseUrl, routes: [{ wire: HOSTED.routes[0].wire, apis: HOSTED.routes[0].apis }] },
    row: { id: HOSTED.id, baseUrl: HOSTED.baseUrl, routes: [{ wire: HOSTED.routes[0].wire, apis: HOSTED.routes[0].apis }] },
  });
});

test.for([
  { name: "a missing id", values: { ...HOSTED, id: "" }, field: "id", text: ADMIN_PROVIDER_REFUSAL_TEXT.idFormat },
  { name: "a hosted row with no base URL", values: { ...HOSTED, baseUrl: "  " }, field: "baseUrl", text: ADMIN_PROVIDER_REFUSAL_TEXT.baseUrlMissing },
  { name: "a base URL that is not a URL", values: { ...HOSTED, baseUrl: "api.acme.test" }, field: "baseUrl", text: ADMIN_PROVIDER_REFUSAL_TEXT.baseUrlInvalid },
  { name: "a docs URL that is not a URL", values: { ...HOSTED, docsUrl: "docs" }, field: "docsUrl", text: ADMIN_PROVIDER_REFUSAL_TEXT.docsUrlInvalid },
] as const)("$name is refused on its field, in the dialog's words", ({ values, field, text }) => {
  const draft = adminProviderDraft(values);
  expect(draft).toEqual({ ok: false, problems: [{ field, text }] });
});

test("a stated quirk reaches the row, an edit patch carries the quirks only when they changed, and a host path is refused on its own leaf", () => {
  const draftOf = (values: AdminProviderFormValues): Extract<ReturnType<typeof adminProviderDraft>, { ok: true }> => {
    const draft = adminProviderDraft(values);
    if (!draft.ok) {
      throw new Error("the draft parses");
    }
    return draft;
  };
  const stated = draftOf({ ...HOSTED, featureDrafts: { ...HOSTED.featureDrafts, rerankPath: "/rerank", "concurrency-embed": "2" } });
  const statedFeatures = stated.row.features;
  // Both leaves are server-level, so they land on the row and leave the route's api block empty.
  expect(stated.row.features).toEqual({ rerankPath: "/rerank", concurrency: { embed: 2 } });
  expect(stated.row.routes[0]?.features).toBeUndefined();
  const bare = draftOf(HOSTED);
  expect(adminProviderPatch(stated.row, stated)).toEqual({});
  expect(adminProviderPatch(bare.row, stated)).toEqual({ features: statedFeatures });
  expect(adminProviderPatch(stated.row, bare)).toEqual({ features: null });

  const hostile = adminProviderDraft({ ...HOSTED, featureDrafts: { ...HOSTED.featureDrafts, rerankPath: "//evil.test/rerank" } });
  expect(hostile).toMatchObject({ ok: false, problems: [{ field: null, leafId: "featureDrafts.rerankPath" }] });

  // A refused part of a quirk that holds several is said on that part's leaf, not on a sibling that shares its parent.
  const tooMany = adminProviderDraft({ ...HOSTED, featureDrafts: { ...HOSTED.featureDrafts, "concurrency-summarize": "9999" } });
  expect(tooMany).toMatchObject({ ok: false, problems: [{ field: null, leafId: "featureDrafts.concurrency-summarize" }] });
});

test("the provider row's own quirks, which no connection editor offers, reach the route", () => {
  const [route] = HOSTED.routes;
  const draft = adminProviderDraft({
    ...HOSTED,
    routes: [{ ...route, featureDrafts: { ...route.featureDrafts, structuredMode: "gbnf", "samplerAliases-topK": "top_k, topk", antislop: "true" } }],
  });
  // Api-level leaves ride the route, never the row.
  expect(draft).toMatchObject({
    ok: true,
    row: { routes: [{ features: { structuredMode: "gbnf", samplerAliases: { topK: ["top_k", "topk"] }, antislop: true } }] },
  });
});

test("a task picked under another wire is dropped from the row, not refused", () => {
  const [route] = HOSTED.routes;
  const draft = adminProviderDraft({
    ...HOSTED,
    routes: [{ ...route, wire: WIRE.anthropicMessages, dialect: "", apis: ["anthropic-messages"], serves: ["chat", "embed"] }],
  });
  expect(draft).toMatchObject({ ok: true, row: { routes: [{ serves: ["chat"] }] } });
});

/** A stored row with two routes of one api on two paths and a third protocol, each carrying its own quirks. */
const ROUTED = providerDefSchema.parse({
  id: "acme-routed",
  label: "Acme routed",
  auth: "apiKey",
  baseUrl: "https://api.acme.test",
  catalog: "url",
  metered: false,
  features: { rerankPath: "/rerank" },
  routes: [
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"], serves: ["chat"] },
    { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"], path: "/beta", features: { prefill: "prefix-flag" } },
    { wire: "anthropic-messages", apis: ["anthropic-messages"], path: "/anthropic" },
  ],
});

test("a multi-route row seeds every route, saves back unchanged with an empty patch, and an edit names only the route it changed", () => {
  const values = adminProviderFormValuesOf(ROUTED);
  expect(values.routes.map((route) => [route.wire, route.path])).toEqual([
    ["openai-compat", ""],
    ["openai-compat", "/beta"],
    ["anthropic-messages", "/anthropic"],
  ]);
  const unchanged = adminProviderDraft(values);
  if (!unchanged.ok) {
    throw new Error("the stored row drafts");
  }
  expect(unchanged.row).toEqual(ROUTED);
  expect(adminProviderPatch(ROUTED, unchanged)).toEqual({});

  // Clearing the /beta route's quirk and narrowing the third route's tasks patches those two routes, each by identity.
  const [first, beta, messages] = values.routes;
  if (beta === undefined || messages === undefined) {
    throw new Error("the form holds three routes");
  }
  const edited = adminProviderDraft({ ...values, routes: [first, { ...beta, featureDrafts: featureDraftsOf(undefined) }, { ...messages, serves: ["chat"] }] });
  const [, storedBeta, storedMessages] = ROUTED.routes;
  if (!edited.ok || storedBeta === undefined || storedMessages === undefined) {
    throw new Error("the edited form drafts against three stored routes");
  }
  expect(adminProviderPatch(ROUTED, edited)).toEqual({
    routes: [
      { match: adminRouteMatchOf(storedBeta), features: null },
      { match: adminRouteMatchOf(storedMessages), serves: ["chat"] },
    ],
  });
});
