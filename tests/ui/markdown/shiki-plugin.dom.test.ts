// A fence language names a grammar only when the curated loader table holds it as its own key: a fence written
// `constructor` or `toString` is plain text, never a grammar read off `Object.prototype`.
// @subject packages/ui/src/markdown/shiki-plugin.ts

import { expect, test } from "@orb/testkit/node";
import { MARKDOWN_SHIKI_PLUGIN } from "../../../packages/ui/src/markdown/shiki-plugin.ts";

type FenceLanguage = Parameters<(typeof MARKDOWN_SHIKI_PLUGIN)["highlight"]>[0]["language"];

const INHERITED_FENCES = ["constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"];

/** The tokens `highlight` delivers for one fence, or the first one it raises. */
async function highlighted(language: FenceLanguage, code: string): Promise<readonly (readonly { readonly content: string }[])[]> {
  const delivered = Promise.withResolvers<readonly (readonly { readonly content: string }[])[]>();
  MARKDOWN_SHIKI_PLUGIN.highlight({ code, language, themes: MARKDOWN_SHIKI_PLUGIN.getThemes() }, (result) => delivered.resolve(result.tokens));
  return await delivered.promise;
}

test("a curated language is supported and an inherited object member is not", () => {
  expect(MARKDOWN_SHIKI_PLUGIN.supportsLanguage("typescript")).toBe(true);
  for (const name of INHERITED_FENCES) {
    expect(MARKDOWN_SHIKI_PLUGIN.supportsLanguage(name)).toBe(false);
  }
});

test("a fence that names an inherited member is delivered as plain text through highlight", async () => {
  const code = "const x = 1;";
  // The control: a curated language is delivered too, split into more than one token, so a missing delivery below is the fence's own.
  const curated = await highlighted("typescript", code);
  expect(curated[0]?.length).toBeGreaterThan(1);

  const plain = await highlighted("constructor", code);

  expect(plain.map((line) => line.map((token) => token.content).join(""))).toEqual([code]);
});
