// @subject packages/inference/src/backends/wire/vendor-metadata-witness.ts
// @subject packages/inference/src/backends/openai-compat/raw-tap.ts
// @subject packages/inference/src/backends/anthropic-messages/chat.ts
// A field a vendor SDK files in its provider-metadata bag that the verdict table names nothing for is said on the turn as
// an unmodelled-field warning, and it never refuses the turn. Entry: each openai-compat transport's fold (`foldTap` over
// the table `transportFactsOf` gives the transport) on a drained stream, the Messages wire's own reasoning-part callback
// (`reasoningFieldsWitness`) on the drain, and the shared fold both wires end in (`foldUnnamedFields`). The bag is
// scripted at the SDK's stream-part level: `@ai-sdk/anthropic@4.0.115` builds each reasoning part's bag as a literal of
// `signature` or `redactedData` alone (dist `index.js`, every `providerMetadata: { anthropic: { ... } }` on a reasoning
// part), so no vendor byte can add a field there and `runAnthropicChatTurn` cannot be driven to one; an SDK upgrade is the
// only source. Red: the fold or the drain ignoring the table, or the fold refusing an unanswered turn.
import type { Dialect, ResolvedWarning } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, DIALECTS, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import { ownText } from "@orb/inference";
import { testProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { reasoningFieldsWitness } from "#inference/backends/anthropic-messages/chat.ts";
import { providerLogger } from "#inference/backends/http/provider-log.ts";
import { drainStream } from "#inference/backends/language-model/stream.ts";
import { sdkKeyOf, transportFactsOf } from "#inference/backends/openai-compat/model.ts";
import { foldTap } from "#inference/backends/openai-compat/raw-tap.ts";
import { createWitnessLog, witnessBook } from "#inference/backends/wire/unmodelled-witness.ts";
import { foldUnnamedFields, VENDOR_METADATA_WITNESS, witnessUnnamedFields } from "#inference/backends/wire/vendor-metadata-witness.ts";
import type { InferenceLog } from "#inference/contract/runtime.ts";
import { NO_PROVIDER_SECRETS } from "#inference/contract/sanitize.ts";
import type { ScrubbedWarning } from "#inference/contract/scrubbed.ts";
import { PROVIDER_OPTIONS_KEY } from "#inference/contract/wire-vocabulary.ts";

type StreamPart = Parameters<typeof drainStream>[0] extends ReadableStream<infer T> ? T : never;

const FUTURE_FIELD = "futureField";
const USAGE = {
  inputTokens: { total: 11, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 4, text: 4, reasoning: undefined },
} as const;
const FINISH = { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: USAGE } as const;
const PROVIDER = testProviderId(CUSTOM_OPENAI_PROVIDER_ID);
const ROUTE = { provider: PROVIDER, wire: "openai-compat", api: "chat-completions", path: null, nativeChat: null, samplerEnvelope: null } as const;
const ignore = (): void => undefined;
const SILENT_LOG: InferenceLog = { debug: ignore, info: ignore, warn: ignore, error: ignore };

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

/** The witness warnings one chat-completions turn earns when its finish files `bag` under the transport's key. An empty
 *  reply keeps the backstop in play: a bag field must still never refuse the turn. */
async function foldedWarnings(dialect: Dialect, bag: Record<string, number | null>): Promise<readonly ResolvedWarning[]> {
  const key = sdkKeyOf({ providerId: PROVIDER, dialect });
  const drained = await drainStream(
    streamOf([{ ...FINISH, providerMetadata: { [key]: bag } }]),
    { label: ownText`fixture`, secrets: NO_PROVIDER_SECRETS },
    witnessBook(),
  );
  const warnings: ScrubbedWarning[] = [];
  foldTap({
    tap: undefined,
    drained,
    model: "scripted-model",
    at: 1,
    label: ownText`fixture`,
    secrets: NO_PROVIDER_SECRETS,
    route: ROUTE,
    providerMetadataKey: key,
    metadataFields: transportFactsOf({ dialect }).metadataFields,
    warnings,
    log: providerLogger(SILENT_LOG, WIRE.openaiCompat, PROVIDER),
    logged: createWitnessLog(),
  });
  return warnings.filter((warning) => warning.code === WARNING_CODE.unmodelledWireField);
}

/** What each transport's installed SDK files under its key at the finish, read off the dist flush: the compatible
 *  package's prediction counts and our extractor's fingerprint (`@ai-sdk/openai-compatible@3.0.100`), the vendor chat
 *  model's prediction counts and logprobs (`@ai-sdk/openai@4.0.130`), and on the router the compatible package's
 *  fields beside the router frames' own. */
const SDK_FILED = {
  openai: { acceptedPredictionTokens: 1, rejectedPredictionTokens: 1, logprobs: null },
  "openai-compatible": { acceptedPredictionTokens: 1, rejectedPredictionTokens: 1, systemFingerprint: null },
  openrouter: { acceptedPredictionTokens: 1, rejectedPredictionTokens: 1, systemFingerprint: null, provider: null, ["reasoning_details"]: null },
} as const satisfies Record<Dialect, Record<string, number | null>>;

test.for(DIALECTS)("%s: a chat bag field the transport's table names nothing for is warned, and the turn goes on", async (dialect) => {
  expect(await foldedWarnings(dialect, SDK_FILED[dialect]), "every field the installed SDK files is no witness").toEqual([]);
  expect(await foldedWarnings(dialect, { ...SDK_FILED[dialect], [FUTURE_FIELD]: 1 })).toMatchObject([{ key: FUTURE_FIELD, route: ROUTE }]);
});

test("a reasoning part's Messages metadata field the reasoning table names nothing for is witnessed by the drain", async () => {
  const book = witnessBook();
  const part = (anthropic: Record<string, string>): StreamPart => ({
    type: "reasoning-delta",
    id: "r1",
    delta: "",
    providerMetadata: { [PROVIDER_OPTIONS_KEY.anthropic]: anthropic },
  });
  await drainStream(
    streamOf([
      { type: "reasoning-start", id: "r1" },
      part({ signature: "sig", redactedData: "data" }),
      part({ signature: "sig", [FUTURE_FIELD]: "x" }),
      { type: "reasoning-end", id: "r1" },
      FINISH,
    ]),
    { label: ownText`fixture`, secrets: NO_PROVIDER_SECRETS, onReasoningMetadata: reasoningFieldsWitness(book) },
    witnessBook(),
  );
  expect(book.report().things).toEqual([{ kind: "provider metadata field", name: FUTURE_FIELD }]);
});

test("a witnessed bag field on a turn that gave the user nothing is warned, and never refuses the turn", () => {
  const book = witnessBook();
  witnessUnnamedFields(book, VENDOR_METADATA_WITNESS.anthropicReasoning, { signature: "sig", [FUTURE_FIELD]: "x" });
  const warnings: ScrubbedWarning[] = [];
  const fold = (): void =>
    foldUnnamedFields(book.report(), {
      label: ownText`fixture`,
      secrets: NO_PROVIDER_SECRETS,
      route: ROUTE,
      warnings,
      log: providerLogger(SILENT_LOG, WIRE.anthropicMessages, PROVIDER),
      logged: createWitnessLog(),
    });
  expect(fold).not.toThrow();
  expect(warnings).toMatchObject([{ code: WARNING_CODE.unmodelledWireField, key: FUTURE_FIELD, route: ROUTE }]);
});
