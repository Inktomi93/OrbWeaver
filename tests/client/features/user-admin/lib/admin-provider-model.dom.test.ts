// The provider form's draft: what the schema refuses reaches the admin on the field it is about, in the dialog's words,
// and a task picked under another wire never reaches the row.
// @subject packages/client/src/features/user-admin/lib/admin-provider-model.ts

import { providerIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { AdminProviderFormValues } from "#client/features/user-admin/lib/admin-provider-model.ts";
import { ADMIN_PROVIDER_DEFAULTS, adminProviderDraft } from "#client/features/user-admin/lib/admin-provider-model.ts";
import { ADMIN_PROVIDER_REFUSAL_TEXT } from "#client/features/user-admin/lib/user-admin-names.ts";

const HOSTED: AdminProviderFormValues = {
  ...ADMIN_PROVIDER_DEFAULTS,
  id: providerIdSchema.parse("acme-cloud"),
  label: "Acme Cloud",
  baseUrl: "https://api.acme.test/v1",
};

test("a valid hosted row drafts the row to send", () => {
  const draft = adminProviderDraft(HOSTED);
  expect(draft).toMatchObject({ ok: true, row: { id: HOSTED.id, baseUrl: HOSTED.baseUrl } });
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

test("a task picked under another wire is dropped from the row, not refused", () => {
  const draft = adminProviderDraft({ ...HOSTED, wire: "anthropic-messages", apis: ["anthropic-messages"], serves: ["chat", "embed"] });
  expect(draft).toMatchObject({ ok: true, row: { serves: ["chat"] } });
});
