// Entry: `uploadRefusalClause` over the sentence the real upload route refuses a non-image avatar with. Layer: client lib over a composed server.
// Red: the next step repeating the accepted formats the server's sentence has already listed, so a refused avatar named them twice.
// @subject packages/client/src/lib/upload-refusal-copy.ts
import { uploadRefusalClause } from "@orb/client/lib";
import { ASSET_UPLOAD_REFUSAL_CODES, assetUploadRefusalSchema } from "@orb/contracts/assets";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, CSRF_HEADER } from "@orb/contracts/identity";
import { UPLOAD_FILE_FIELD } from "@orb/contracts/uploads";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

const UPLOAD_ROUTE = "/api/assets/upload";
const CSRF = { [CSRF_HEADER]: "1" };
const FORMAT_WORD = "WebP";

test("a refused avatar names the accepted formats once, with a next step that does not repeat them", async () => {
  await using root = await createServerHarness({ env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" }, physicalPeer: () => "127.0.0.1" });
  const form = new FormData();
  form.set(UPLOAD_FILE_FIELD, new File([new TextEncoder().encode("a note, not a picture")], "face.png", { type: "image/png" }));
  form.set("kind", "avatar");
  const response = await root.http.request(UPLOAD_ROUTE, { method: "POST", headers: CSRF, body: form });
  const refusal = assetUploadRefusalSchema.parse(await response.json());
  expect(refusal.reason).toBe(ASSET_UPLOAD_REFUSAL_CODES.notAnImage);

  const clause = uploadRefusalClause({ sentence: refusal.error, reason: refusal.reason ?? null });
  expect(clause.split(FORMAT_WORD)).toHaveLength(2);
});
