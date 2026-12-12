// @subject packages/inference/src/contract/scrubbed.ts
// @subject packages/inference/src/contract/runtime.ts
// Every field a reader sees of what a server said takes only the scrubbed brands, so raw provider text into any of them
// fails `tsc`. Each case refuses a plain string (or a raw thrown value) and admits the brand beside it, so a refusal
// that held for another reason would show as the positive control failing.
import type { WARNING_CODE } from "@orb/contracts/inference";
import type { InferenceDeps, ProviderError } from "@orb/inference";
import type { ModelId } from "@orb/kit/ids";
import { expectTypeOf, test } from "vitest";
import type {
  ScrubbedError,
  ScrubbedHealth,
  ScrubbedInspection,
  ScrubbedListing,
  ScrubbedText,
  ScrubbedVerifyAuth,
  ScrubbedWarning,
} from "#inference/contract/scrubbed.ts";
import { joinedText, ownText } from "#inference/contract/scrubbed.ts";

type Init = ConstructorParameters<typeof ProviderError>[0];
type Field<K extends keyof Init> = NonNullable<Init[K]>;
// The warning member whose codes include `C`: one member may carry several codes, so `Extract` on the code alone misses it.
type WarningOf<C extends ScrubbedWarning["code"]> = ScrubbedWarning extends infer W
  ? W extends { readonly code: infer K }
    ? C extends K
      ? W
      : never
    : never
  : never;

test("a failure's message takes only scrubbed text", () => {
  expectTypeOf<{ kind: "server"; retryable: true; message: string }>().not.toExtend<Init>();
  expectTypeOf<{ kind: "server"; retryable: true; message: ScrubbedText }>().toExtend<Init>();
  expectTypeOf<string>().not.toExtend<ProviderError["message"]>();
});

test("a failure's free-text fields take only scrubbed text", () => {
  expectTypeOf<string>().not.toExtend<Field<"detail">>();
  expectTypeOf<ScrubbedText>().toExtend<Field<"detail">>();
  expectTypeOf<string>().not.toExtend<Field<"requestId">>();
  expectTypeOf<ScrubbedText>().toExtend<Field<"requestId">>();
  expectTypeOf<string>().not.toExtend<Field<"imageRefusals">[number]["message"]>();
  expectTypeOf<ScrubbedText>().toExtend<Field<"imageRefusals">[number]["message"]>();
});

test("a failure's cause is a scrubbed rebuild or a typed failure, never a raw thrown value", () => {
  expectTypeOf<Error>().not.toExtend<Field<"cause">>();
  expectTypeOf<{ readonly message: string }>().not.toExtend<Field<"cause">>();
  expectTypeOf<ScrubbedError>().toExtend<Field<"cause">>();
  expectTypeOf<ProviderError>().toExtend<Field<"cause">>();
});

test("a warning's message, key and value take only scrubbed text", () => {
  expectTypeOf<string>().not.toExtend<WarningOf<typeof WARNING_CODE.sdkCompatibility>["message"]>();
  expectTypeOf<ScrubbedText>().toExtend<WarningOf<typeof WARNING_CODE.sdkCompatibility>["message"]>();
  expectTypeOf<string>().not.toExtend<NonNullable<WarningOf<typeof WARNING_CODE.unmodelledWireField>["key"]>>();
  expectTypeOf<ScrubbedText>().toExtend<NonNullable<WarningOf<typeof WARNING_CODE.unmodelledWireField>["key"]>>();
  expectTypeOf<string>().not.toExtend<NonNullable<WarningOf<typeof WARNING_CODE.serviceTierPricedStandard>["value"]>>();
  expectTypeOf<ScrubbedText>().toExtend<NonNullable<WarningOf<typeof WARNING_CODE.serviceTierPricedStandard>["value"]>>();
});

test("a diagnostic's display fields take only scrubbed text", () => {
  expectTypeOf<string>().not.toExtend<ScrubbedInspection["request"]["body"]>();
  expectTypeOf<ScrubbedText>().toExtend<ScrubbedInspection["request"]["body"]>();
  expectTypeOf<string>().not.toExtend<Extract<ScrubbedInspection, { readonly ok: true }>["response"]["bodyPreview"]>();
  expectTypeOf<string>().not.toExtend<Extract<ScrubbedHealth, { readonly status: "revoked" }>["reason"]>();
  expectTypeOf<ScrubbedText>().toExtend<Extract<ScrubbedHealth, { readonly status: "revoked" }>["reason"]>();
  expectTypeOf<string>().not.toExtend<Extract<ScrubbedListing, { readonly listed: false }>["reason"]>();
  expectTypeOf<ScrubbedText>().toExtend<Extract<ScrubbedListing, { readonly listed: false }>["reason"]>();
  expectTypeOf<string>().not.toExtend<ScrubbedVerifyAuth["reply"]>();
  expectTypeOf<ScrubbedText>().toExtend<ScrubbedVerifyAuth["reply"]>();
});

test("an own sentence takes literals, numbers, parsed brands and minted text, and refuses a widened string", () => {
  const sentences = (model: ModelId, minted: ScrubbedText, widened: string, maybe: string | undefined): readonly ScrubbedText[] => {
    const own = ownText`${model} answered ${minted} after ${3} tries on the ${"chat-completions" as const} route`;
    // @ts-expect-error a widened string may be anything a server said
    const raw = ownText`${widened}`;
    // @ts-expect-error an optional string is refused as its string half
    const optional = ownText`${maybe}`;
    const joined = joinedText([own, minted], "; ");
    // @ts-expect-error a widened separator could carry server text between the minted pieces
    const smuggled = joinedText([own, minted], widened);
    return [own, raw, optional, joined, smuggled];
  };
  expectTypeOf(sentences).returns.toEqualTypeOf<readonly ScrubbedText[]>();
});

test("a log line's message and its failure fields take only own words or scrubbed text", () => {
  interface Held {
    readonly log: InferenceDeps["log"];
    readonly widened: string;
    readonly thrown: Error;
    readonly caught: unknown;
    readonly minted: ScrubbedText;
    readonly rebuilt: ScrubbedError;
  }
  const lines = ({ log, widened, thrown, caught, minted, rebuilt }: Held): void => {
    log.warn({ providerId: "fixture", count: 3 }, "a line the code names");
    log.warn({ err: rebuilt, error: minted, detail: minted }, minted);
    // @ts-expect-error a widened message may be anything a server said
    log.warn({}, widened);
    // @ts-expect-error a message built around raw text is a widened string
    log.error({}, `the server said ${widened}`);
    // @ts-expect-error a raw thrown value carries the server's words unscrubbed
    log.warn({ err: thrown }, "a failed call");
    // @ts-expect-error a caught value is untyped
    log.warn({ err: caught }, "a failed call");
    // @ts-expect-error a raw string in an error field
    log.warn({ error: widened }, "a failed call");
    // @ts-expect-error a raw string in a reason field
    log.info({ reason: widened }, "a refused call");
  };
  expectTypeOf(lines).returns.toEqualTypeOf<void>();
});

// The `any` cases read the hole a mint offers an untyped part, so no `any` value is passed: an abort reason and a worker's
// message data are `any` as the platform types them.
type OwnHole<Part> = Parameters<typeof ownText<readonly [Part]>>[1];
type SeparatorHole<Separator extends string> = Parameters<typeof joinedText<Separator>>[1];

test("an own sentence refuses an untyped part: an abort reason, a worker message or a parsed body", () => {
  expectTypeOf<OwnHole<AbortSignal["reason"]>>().toBeNever();
  expectTypeOf<OwnHole<MessageEvent["data"]>>().toBeNever();
  expectTypeOf<OwnHole<unknown>>().toBeNever();
  expectTypeOf<SeparatorHole<AbortSignal["reason"]>>().toBeNever();
  expectTypeOf<OwnHole<"a literal">>().toEqualTypeOf<"a literal">();
  expectTypeOf<SeparatorHole<"; ">>().toEqualTypeOf<"; ">();
  const parsedBody = (parsed: unknown): ScrubbedText =>
    // @ts-expect-error an `unknown` part may be anything a server said
    ownText`the body read ${parsed}`;
  expectTypeOf(parsedBody).returns.toEqualTypeOf<ScrubbedText>();
});
