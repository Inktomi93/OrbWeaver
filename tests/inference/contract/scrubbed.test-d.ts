// @subject packages/inference/src/contract/scrubbed.ts
// @subject packages/inference/src/contract/runtime.ts
// Every field a reader sees of what a server said takes only the scrubbed brands, so raw provider text into any of them
// fails `tsc`. Each case refuses a plain string (or a raw thrown value) and admits the brand beside it, so a refusal
// that held for another reason would show as the positive control failing.
import type { WARNING_CODE } from "@orb/contracts/inference";
import type { ChatEvent, InferenceDeps, ProviderError } from "@orb/inference";
import type { ModelId, SessionToken } from "@orb/kit/ids";
import { expectTypeOf, test } from "vitest";
import type { providerLogger } from "#inference/backends/http/provider-log.ts";
import type { ChatResult } from "#inference/contract/chat.ts";
import type { BackendEmbeddingAccounting, ImageGenerateResult } from "#inference/contract/roles.ts";
import type { AddSpanEvent } from "#inference/contract/runtime.ts";
import type { QuotedFields } from "#inference/contract/sanitize.ts";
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
import type { AgentSdkTurnFacts } from "#inference/contract/wire.ts";

declare const heldLog: InferenceDeps["log"];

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

test("every log field, whatever its name, takes only the app's own values or scrubbed text", () => {
  interface Held {
    readonly log: InferenceDeps["log"];
    readonly emit: ReturnType<typeof providerLogger>["emit"];
    readonly reply: { readonly model: string };
    readonly widened: string;
    readonly maybe: string | undefined;
    readonly model: ModelId;
    readonly role: "shared" | "query";
    readonly minted: ScrubbedText;
    readonly rebuilt: ScrubbedError;
  }
  const lines = ({ log, emit, reply, widened, maybe, model, role, minted, rebuilt }: Held): void => {
    log.info(
      {
        route: "chat-completions",
        model,
        role,
        tries: 3,
        warm: true,
        gone: null,
        absent: undefined,
        models: [model],
        usage: { tokensIn: 12 },
        note: minted,
        err: rebuilt,
      },
      "a line of the app's own values",
    );
    emit("warn", minted, { model, chars: 40 });
    emit("info", minted);
    // @ts-expect-error a server's word under a field name no list names
    log.warn({ served: reply.model }, "a served model");
    // @ts-expect-error an optional string is refused as its string half
    log.warn({ upstream: maybe }, "an upstream name");
    // @ts-expect-error a widened string inside a list
    log.warn({ models: [widened] }, "the listed models");
    // @ts-expect-error a widened string inside a nested record
    log.warn({ usage: { served: widened } }, "a usage record");
    // @ts-expect-error a widened string under a new field name on the provider log
    emit("warn", minted, { servedModel: widened });
    // @ts-expect-error a raw string in an err field
    log.warn({ err: widened }, "a failed call");
    // @ts-expect-error a raw string in a cause field
    log.warn({ cause: widened }, "a failed call");
    // @ts-expect-error a raw string in a detail field
    log.warn({ detail: widened }, "a failed call");
    // @ts-expect-error a raw string in a body field
    log.warn({ body: widened }, "a failed call");
    // @ts-expect-error a raw string in a message field
    log.warn({ message: widened }, "a failed call");
    // @ts-expect-error a raw string in a reported field
    log.warn({ reported: widened }, "a failed call");
    // @ts-expect-error a raw string in an authError field
    log.warn({ authError: widened }, "a failed call");
  };
  expectTypeOf(lines).returns.toEqualTypeOf<void>();
});

// The fields a log line takes for a fields value of type `Fields`, read without passing an `any` value.
type FieldsHole<Fields extends Readonly<Record<string, unknown>>> = Parameters<typeof heldLog.warn<Fields, "a line">>[0];

// An untyped value held at depth, as a worker's message data is typed.
type Nested = Readonly<Record<"nested", { readonly data: MessageEvent["data"] }>>;
type Listed = Readonly<Record<"rows", readonly MessageEvent["data"][]>>;

test("a log line refuses an untyped fields value or an untyped field, at any depth, and takes a record the scrubber walked", () => {
  expectTypeOf<FieldsHole<AbortSignal["reason"]>>().toBeNever();
  expectTypeOf<Readonly<Record<string, unknown>>>().not.toExtend<FieldsHole<Readonly<Record<string, unknown>>>>();
  expectTypeOf<{ readonly data: MessageEvent["data"] }>().not.toExtend<FieldsHole<{ readonly data: MessageEvent["data"] }>>();
  expectTypeOf<Nested>().not.toExtend<FieldsHole<Nested>>();
  expectTypeOf<Listed>().not.toExtend<FieldsHole<Listed>>();
  expectTypeOf<{ readonly tries: 3 }>().toExtend<FieldsHole<{ readonly tries: 3 }>>();
  expectTypeOf<{ readonly requested: QuotedFields }>().toExtend<FieldsHole<{ readonly requested: QuotedFields }>>();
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

test("a value the scrubber built passes whole only with nothing added: an extra member beside the brand is walked and its raw string refused", () => {
  interface Held {
    readonly log: InferenceDeps["log"];
    readonly widened: string;
    readonly quoted: QuotedFields;
    readonly rebuilt: ScrubbedError;
    readonly warning: ScrubbedWarning;
  }
  const lines = ({ log, widened, quoted, rebuilt, warning }: Held): void => {
    log.warn({ requested: quoted, err: rebuilt, warning }, "the built values as the scrubber made them");
    log.warn(quoted, "a walked record as the whole fields value");
    // @ts-expect-error a raw body kept beside the walked record
    log.warn({ requested: Object.assign(quoted, { raw: widened }) }, "an augmented record");
    // @ts-expect-error the whole fields value carries a raw body beside the brand
    log.warn(Object.assign(quoted, { raw: widened }), "an augmented record");
    // @ts-expect-error a raw body kept beside the rebuilt cause
    log.warn({ err: Object.assign(rebuilt, { body: widened }) }, "an augmented error");
    // @ts-expect-error a raw word spread onto a warning
    log.warn({ warning: { ...warning, served: widened } }, "an augmented warning");
  };
  expectTypeOf(lines).returns.toEqualTypeOf<void>();
});

test("a log field refuses a value with no key a type can name, and a record keyed by runtime strings", () => {
  interface Held {
    readonly log: InferenceDeps["log"];
    // A caught `unknown` narrowed by `!== null && !== undefined` is `{}`.
    readonly opaque: NonNullable<unknown>;
    readonly anyObject: object;
    readonly counts: Readonly<Record<string, number>>;
    readonly tokens: { readonly tokensIn: number };
  }
  const lines = ({ log, opaque, anyObject, counts, tokens }: Held): void => {
    log.warn({ usage: tokens }, "a record whose keys the code names");
    // @ts-expect-error `{}` holds anything at run time, a raw string included
    log.warn({ thrown: opaque }, "a narrowed caught value");
    // @ts-expect-error `object` names no key, so nothing in it is judged
    log.warn({ thrown: anyObject }, "a caught object");
    // @ts-expect-error each key is a runtime word, a server's model name for one
    log.warn({ usage: counts }, "a usage record keyed by billed models");
    // @ts-expect-error the whole fields value keyed by runtime strings
    log.warn(counts, "a usage record keyed by billed models");
  };
  expectTypeOf(lines).returns.toEqualTypeOf<void>();
});

test("a session token is a credential, never an own part, in a sentence or a log field", () => {
  interface Held {
    readonly log: InferenceDeps["log"];
    readonly token: SessionToken;
    readonly model: ModelId;
  }
  const lines = ({ log, token, model }: Held): readonly ScrubbedText[] => {
    log.info({ model }, "a parsed id");
    // @ts-expect-error a session token in a log field
    log.info({ session: token }, "a signed-in caller");
    // @ts-expect-error a session token in an own sentence
    return [ownText`cookie ${token}`, ownText`ran ${model}`];
  };
  expectTypeOf(lines).returns.toEqualTypeOf<readonly ScrubbedText[]>();
});

test("a span event's attributes take own values or scrubbed text, never a widened string or runtime keys", () => {
  interface Held {
    readonly addSpanEvent: AddSpanEvent;
    readonly widened: string;
    readonly minted: ScrubbedText;
    readonly model: ModelId;
    readonly counts: Readonly<Record<string, number>>;
  }
  const events = ({ addSpanEvent, widened, minted, model, counts }: Held): void => {
    addSpanEvent("catalog.warm", { cache: minted, outcome: "fetch", model, tries: 3, warm: true });
    // @ts-expect-error a cache key can carry an endpoint URL with a key in its path
    addSpanEvent("catalog.warm", { cache: widened });
    // @ts-expect-error a vendor's raw stop word
    addSpanEvent("provider.finish", { finishReason: "stop", stopReason: widened });
    // @ts-expect-error each key is a runtime word
    addSpanEvent("provider.usage", counts);
  };
  expectTypeOf(events).returns.toEqualTypeOf<void>();
});

test("an inference span and its detached work take own values or scrubbed text, never a widened string", () => {
  interface Held {
    readonly deps: Pick<InferenceDeps, "span" | "superviseDetached">;
    readonly widened: string;
    readonly minted: ScrubbedText;
    readonly model: ModelId;
  }
  const spans = async ({ deps, widened, minted, model }: Held): Promise<void> => {
    await deps.span("provider.chat", () => undefined, { "provider.task": "chat", "provider.model": model, "provider.reason": minted });
    await deps.span("provider.chat", () => undefined);
    deps.superviseDetached("document.upload", {}, () => undefined);
    // @ts-expect-error a served model's word as the server spelled it
    await deps.span("provider.chat", () => undefined, { "provider.served": widened });
    // @ts-expect-error a file name is the uploader's word
    deps.superviseDetached("document.upload", { file: widened }, () => undefined);
  };
  expectTypeOf(spans).returns.toEqualTypeOf<Promise<void>>();
});

test("the agent-sdk runtime's served model takes only scrubbed text, as the stored facts and the turn's usage carry it", () => {
  expectTypeOf<string>().not.toExtend<NonNullable<AgentSdkTurnFacts["servedModel"]>>();
  expectTypeOf<ScrubbedText>().toExtend<NonNullable<AgentSdkTurnFacts["servedModel"]>>();
});

type BatchOf<Accounting extends BackendEmbeddingAccounting> = Parameters<Accounting["recordBatch"]>[0];

type SlotBatchOf<Accounting extends BackendEmbeddingAccounting> = Parameters<ReturnType<Accounting["reserveBatch"]>["record"]>[0];

test("every backend's served model reaches its chat usage, image usage and embedding ledger only as scrubbed text", () => {
  expectTypeOf<string>().not.toExtend<NonNullable<ChatResult["usage"]["servedModel"]>>();
  expectTypeOf<ScrubbedText>().toExtend<NonNullable<ChatResult["usage"]["servedModel"]>>();
  expectTypeOf<string>().not.toExtend<NonNullable<ImageGenerateResult["usage"]["servedModel"]>>();
  expectTypeOf<ScrubbedText>().toExtend<NonNullable<ImageGenerateResult["usage"]["servedModel"]>>();
  expectTypeOf<string>().not.toExtend<NonNullable<BatchOf<BackendEmbeddingAccounting>["servedModel"]>>();
  expectTypeOf<string>().not.toExtend<NonNullable<SlotBatchOf<BackendEmbeddingAccounting>["servedModel"]>>();
  expectTypeOf<ScrubbedText>().toExtend<NonNullable<BatchOf<BackendEmbeddingAccounting>["servedModel"]>>();
});

type EventOf<K extends ChatEvent["kind"]> = Extract<ChatEvent, { readonly kind: K }>;

test("a runner event's model, tool and refusal words take only scrubbed text", () => {
  expectTypeOf<string>().not.toExtend<EventOf<"model_downgrade">["billed"][number]>();
  expectTypeOf<ScrubbedText>().toExtend<EventOf<"model_downgrade">["billed"][number]>();
  expectTypeOf<string>().not.toExtend<EventOf<"permission_leak">["toolNames"][number]>();
  expectTypeOf<ScrubbedText>().toExtend<EventOf<"permission_leak">["toolNames"][number]>();
  expectTypeOf<string>().not.toExtend<EventOf<"refusal">["model"]>();
  expectTypeOf<ScrubbedText>().toExtend<EventOf<"refusal">["model"]>();
  expectTypeOf<string>().not.toExtend<NonNullable<EventOf<"refusal">["category"]>>();
  expectTypeOf<string>().not.toExtend<NonNullable<EventOf<"refusal">["explanation"]>>();
  expectTypeOf<string>().not.toExtend<NonNullable<EventOf<"refusal">["fallbackModel"]>>();
  expectTypeOf<ScrubbedText>().toExtend<NonNullable<EventOf<"refusal">["explanation"]>>();
  expectTypeOf<string>().not.toExtend<NonNullable<EventOf<"auth_status">["error"]>>();
  expectTypeOf<ScrubbedText>().toExtend<NonNullable<EventOf<"auth_status">["error"]>>();
});
