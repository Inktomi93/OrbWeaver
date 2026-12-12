// @subject packages/inference/src/backends/language-model/stream.ts
// @subject packages/inference/src/backends/language-model/result.ts
// A stream part type or a warning type a newer SDK adds is witnessed, not thrown: the fold and the warning map are exhaustive
// over the members this build names, and a member it does not name still reaches them at run time.

import { WARNING_CODE } from "@orb/contracts/inference";
import { ownText } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { sdkWarnings } from "#inference/backends/language-model/result.ts";
import { drainStream } from "#inference/backends/language-model/stream.ts";
import { NO_PROVIDER_SECRETS } from "#inference/contract/sanitize.ts";

type StreamPart = Parameters<typeof drainStream>[0] extends ReadableStream<infer T> ? T : never;
type SdkWarning = Parameters<typeof sdkWarnings>[0][number];
type Witness = NonNullable<Parameters<typeof drainStream>[2]>;

const USAGE = {
  inputTokens: { total: 11, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 4, text: 4, reasoning: undefined },
} as const;
const FINISH = { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: USAGE } as const;

const FUTURE = "a_part_type_from_a_newer_sdk";

/** A part and a warning of a type no installed SDK declares, which only a newer one can send. */
function futurePart(): StreamPart {
  // Parsed through an unchecked schema, not asserted: the member exists only on the wire of a newer SDK, so no declaration can state it.
  return z.custom<StreamPart>().parse({ type: FUTURE });
}

/** A recording book typed off the drain's own parameter, so the test reaches no backend internals. */
function recordingBook(): { readonly book: Witness; readonly names: readonly string[] } {
  const names: string[] = [];
  const book: Witness = {
    add: (_kind, name) => {
      names.push(name);
    },
    report: () => ({ things: names.map((name) => ({ kind: "frame type", name })), truncated: false }),
  };
  return { book, names };
}

function streamOf(parts: readonly StreamPart[]): ReadableStream<StreamPart> {
  return new ReadableStream<StreamPart>({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(part);
      }
      controller.close();
    },
  });
}

test("a stream part type the table does not name is witnessed and the reply around it is kept", async () => {
  const { book, names } = recordingBook();
  const drained = await drainStream(
    streamOf([{ type: "text-start", id: "0" }, { type: "text-delta", id: "0", delta: "kept" }, futurePart(), { type: "text-end", id: "0" }, FINISH]),
    { label: ownText`fixture`, secrets: NO_PROVIDER_SECRETS },
    book,
  );
  expect(drained.reply).toBe("kept");
  expect(names).toEqual([FUTURE]);
  // The control: a part type the table does name, here an ignored one, is not witnessed.
  const quiet = recordingBook();
  await drainStream(streamOf([{ type: "ping" }, FINISH]), { label: ownText`fixture`, secrets: NO_PROVIDER_SECRETS }, quiet.book);
  expect(quiet.names).toEqual([]);
});

test("an SDK warning type this build does not name becomes a compatibility warning that carries the type", () => {
  const future = z.custom<SdkWarning>().parse({ type: FUTURE });
  const [warning] = sdkWarnings([future], NO_PROVIDER_SECRETS);
  expect(warning).toMatchObject({ code: WARNING_CODE.sdkCompatibility });
  expect(warning?.message).toContain(FUTURE);
});

test("an unsupported SDK option names the knob it carries, through the option's own spelling where it differs from the knob", () => {
  const unsupported = (feature: string): SdkWarning => ({ type: "unsupported", feature });
  const resolved = sdkWarnings(["stopSequences", "temperature", "logprobs", "maxOutputTokens", "tool lookup"].map(unsupported), NO_PROVIDER_SECRETS);
  expect(resolved.map(({ code, knob }) => ({ code, knob }))).toStrictEqual([
    { code: WARNING_CODE.sdkUnsupportedSetting, knob: "stop" },
    { code: WARNING_CODE.sdkUnsupportedSetting, knob: "temperature" },
    { code: WARNING_CODE.sdkUnsupportedSetting, knob: "logprobs" },
    { code: WARNING_CODE.sdkUnsupportedSetting, knob: undefined },
    { code: WARNING_CODE.sdkUnsupportedTool, knob: undefined },
  ]);
});

// `@ai-sdk/openai` and `@ai-sdk/google` name a tool they cannot send as `function tool <name>`, and `@ai-sdk/anthropic` as
// `tool <name>` or `provider-defined tool <id>`; `tests/inference/conformance/vendor-literals.repo.int.test.ts` holds each
// spelling to the installed dists. Every one is a tool the turn offered, never a setting.
test("an unsupported tool reads as an unsupported tool in every installed SDK's spelling, and a setting beside it stays a setting", () => {
  const unsupported = (feature: string): SdkWarning => ({ type: "unsupported", feature });
  const resolved = sdkWarnings(
    ["function tool lookup", "tool lookup", "provider-defined tool web.search", "temperature"].map(unsupported),
    NO_PROVIDER_SECRETS,
  );
  expect(resolved.map(({ code }) => code)).toStrictEqual([
    WARNING_CODE.sdkUnsupportedTool,
    WARNING_CODE.sdkUnsupportedTool,
    WARNING_CODE.sdkUnsupportedTool,
    WARNING_CODE.sdkUnsupportedSetting,
  ]);
});
