// A member map over a closed union names each member once, under its camel-case name, or it fails to compile.
import type { MemberMap } from "@orb/kit/strings";
import { expectTypeOf, test } from "vitest";

const SPELLINGS = ["openai-compat", "max_tokens", "plain", "mixed_case-name"] as const;
type Spelling = (typeof SPELLINGS)[number];

test("a map naming every member by its camel-case name keeps each literal member", () => {
  const map = {
    openaiCompat: "openai-compat",
    maxTokens: "max_tokens",
    plain: "plain",
    mixedCaseName: "mixed_case-name",
  } as const satisfies MemberMap<Spelling>;
  expectTypeOf(map.openaiCompat).toEqualTypeOf<"openai-compat">();
  expectTypeOf(map.mixedCaseName).toEqualTypeOf<"mixed_case-name">();
});

test("a map that misses, adds, misnames or misspells a member fails to compile", () => {
  // @ts-expect-error `mixedCaseName` is missing
  const short = { openaiCompat: "openai-compat", maxTokens: "max_tokens", plain: "plain" } as const satisfies MemberMap<Spelling>;
  const stray = {
    openaiCompat: "openai-compat",
    maxTokens: "max_tokens",
    plain: "plain",
    mixedCaseName: "mixed_case-name",
    // @ts-expect-error `extra` names no member
    extra: "extra",
  } as const satisfies MemberMap<Spelling>;
  const misnamed = {
    // @ts-expect-error a member is named by its camel-case spelling, never its own
    "openai-compat": "openai-compat",
    maxTokens: "max_tokens",
    plain: "plain",
    mixedCaseName: "mixed_case-name",
  } as const satisfies MemberMap<Spelling>;
  const misspelled = {
    // @ts-expect-error the name holds its own member, not another spelling
    openaiCompat: "openai_compat",
    maxTokens: "max_tokens",
    plain: "plain",
    mixedCaseName: "mixed_case-name",
  } as const satisfies MemberMap<Spelling>;
  expectTypeOf([short, stray, misnamed, misspelled]).toBeArray();
});
