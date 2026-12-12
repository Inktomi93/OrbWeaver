// @subject packages/inference/src/contract/errors.ts
// A failure's kind and retry answer are one pair typed by the kind's policy: a fixed kind takes only its own answer, a pair
// read off a held error's two fields fits no kind, and the pair `carried()` returns is the one a re-mint can copy.
import type { ProviderError, ProviderErrorKind } from "@orb/inference";
import { expectTypeOf, test } from "vitest";
import type { ScrubbedText } from "#inference/contract/scrubbed.ts";

type Init = ConstructorParameters<typeof ProviderError>[0];

// The answer each kind takes, stated here and never read off the production table: `boolean` where the producer decides.
interface RetryPolicyPin {
  ["rate_limit"]: boolean;
  ["auth_failed"]: false;
  billing: false;
  moderation: false;
  refused: false;
  forbidden: false;
  invalid: false;
  ["model_unavailable"]: boolean;
  server: boolean;
  truncated: true;
  ["max_output"]: false;
  ["context_overflow"]: false;
  uncomposable: false;
  aborted: false;
  unknown: false;
}

type RetryAnswers = { [K in ProviderErrorKind]: Extract<Init, { readonly kind: K }>["retryable"] };

test("each kind takes exactly the retry answer its policy states", () => {
  expectTypeOf<RetryAnswers>().toEqualTypeOf<RetryPolicyPin>();
});

test("a fixed kind refuses the other answer, and a per-case kind takes either", () => {
  expectTypeOf<{ kind: "invalid"; retryable: true; message: ScrubbedText }>().not.toExtend<Init>();
  expectTypeOf<{ kind: "truncated"; retryable: false; message: ScrubbedText }>().not.toExtend<Init>();
  expectTypeOf<{ kind: "server"; retryable: false; message: ScrubbedText }>().toExtend<Init>();
  expectTypeOf<{ kind: "server"; retryable: true; message: ScrubbedText }>().toExtend<Init>();
});

test("a pair copied field by field off a held error fits no kind, and the carried pair does", () => {
  expectTypeOf<{ kind: ProviderErrorKind; retryable: boolean; message: ScrubbedText }>().not.toExtend<Init>();
  expectTypeOf<ReturnType<ProviderError["carried"]> & { message: ScrubbedText }>().toExtend<Init>();
});
