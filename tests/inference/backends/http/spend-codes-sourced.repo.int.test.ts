// @subject packages/inference/src/backends/http/error-classify.ts
// A spend code makes a 429 final and never retried, so each one the classifier reads must be a code the vendor
// documents. The vendor's own list lives in its replies surface doc with its source; a code the classifier holds that
// the doc never names has no source, and a retryable rate limit could be read as billing.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/node";
import { ANTHROPIC_SPEND_CODES, OPENAI_SPEND_CODES } from "#inference/backends/http/error-classify.ts";

const LAW = join(import.meta.dirname, "../../../../docs/law");
// A code span in a law doc, as its tables and notes spell a vendor code.
const CODE_SPAN = /`([a-z_]+)`/gu;

function codeSpansOf(doc: string): ReadonlySet<string> {
  return new Set([...readFileSync(join(LAW, doc), "utf8").matchAll(CODE_SPAN)].flatMap(([, code]) => (code === undefined ? [] : [code])));
}

test("every spend code the 429 classifier reads is one its vendor's replies doc names", () => {
  const sources = [
    { doc: "openai-api-surface-replies.md", codes: OPENAI_SPEND_CODES },
    { doc: "anthropic-api-surface-replies.md", codes: ANTHROPIC_SPEND_CODES },
  ] as const;
  const unsourced = sources.flatMap(({ doc, codes }) => {
    const named = codeSpansOf(doc);
    // The control: the doc was read and holds codes, so an empty set cannot pass every code.
    expect(named.size).toBeGreaterThan(0);
    return codes.filter((code) => !named.has(code)).map((code) => `${doc}: ${code}`);
  });
  expect(unsourced).toStrictEqual([]);
});
