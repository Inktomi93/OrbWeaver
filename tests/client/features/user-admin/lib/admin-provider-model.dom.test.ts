// The provider form's draft: what the schema refuses reaches the admin on the field it is about, in the dialog's words,
// and a task picked under another wire never reaches the row.
// @subject packages/client/src/features/user-admin/lib/admin-provider-model.ts

import { providerIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { AdminProviderFormValues } from "#client/features/user-admin/lib/admin-provider-model.ts";
import { ADMIN_PROVIDER_DEFAULTS, adminProviderDraft, adminProviderPatch } from "#client/features/user-admin/lib/admin-provider-model.ts";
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
    draft: { id: HOSTED.id, baseUrl: HOSTED.baseUrl, wire: HOSTED.wire, apis: HOSTED.apis },
    row: { id: HOSTED.id, baseUrl: HOSTED.baseUrl, routes: [{ wire: HOSTED.wire, apis: HOSTED.apis }] },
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
  // Both leaves are server-level, so they land on the row and leave the route's api block empty.
  expect(stated.row.features).toEqual({ rerankPath: "/rerank", concurrency: { embed: 2 } });
  expect(stated.row.routes[0]?.features).toBeUndefined();
  const bare = draftOf(HOSTED);
  expect(adminProviderPatch(stated.row, stated.draft)).toEqual({});
  expect(adminProviderPatch(bare.row, stated.draft)).toEqual({ features: stated.draft.features });
  expect(adminProviderPatch(stated.row, bare.draft)).toEqual({ features: null });

  const hostile = adminProviderDraft({ ...HOSTED, featureDrafts: { ...HOSTED.featureDrafts, rerankPath: "//evil.test/rerank" } });
  expect(hostile).toMatchObject({ ok: false, problems: [{ field: null, leafId: "rerankPath" }] });

  // A refused part of a quirk that holds several is said on that part's leaf, not on a sibling that shares its parent.
  const tooMany = adminProviderDraft({ ...HOSTED, featureDrafts: { ...HOSTED.featureDrafts, "concurrency-summarize": "9999" } });
  expect(tooMany).toMatchObject({ ok: false, problems: [{ field: null, leafId: "concurrency-summarize" }] });
});

test("the provider row's own quirks, which no connection editor offers, reach the row", () => {
  const draft = adminProviderDraft({
    ...HOSTED,
    featureDrafts: { ...HOSTED.featureDrafts, structuredMode: "gbnf", "samplerAliases-topK": "top_k, topk", antislop: "true" },
  });
  // Api-level leaves ride the route, never the row.
  expect(draft).toMatchObject({
    ok: true,
    row: { routes: [{ features: { structuredMode: "gbnf", samplerAliases: { topK: ["top_k", "topk"] }, antislop: true } }] },
  });
});

test("a task picked under another wire is dropped from the row, not refused", () => {
  const draft = adminProviderDraft({ ...HOSTED, wire: "anthropic-messages", apis: ["anthropic-messages"], serves: ["chat", "embed"] });
  expect(draft).toMatchObject({ ok: true, row: { routes: [{ serves: ["chat"] }] } });
});
