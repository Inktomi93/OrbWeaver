// The parity matrix: every conformance wire against every task the wire serves, the scripted vendor streams each chat
// route is read through, and what settles each cell's expected value. The tables are DECLARED here so a wire that stops
// serving a task, or a cell someone quietly drops, shows up as a diff in this file rather than as a smaller run.
//
// Three columns, never two (§Parity is a regression net, not an oracle):
//
//   OLD       the package being replaced — the behaviour we are leaving
//   NEW       the rebuilt package — the behaviour we are adopting
//   EXPECTED  a primary source: a vendor's documented field, the SDK's own type or behaviour, or a dated live
//             observation. Where none exists the cell says `parity-only` with its reason, because an invented oracle
//             launders a guess into a certified fact.
//
// Every expected value below is a literal, or a fixture INPUT the request was built from (the prompt it sent). None is
// computed by either package under test: a value a package produced cannot be the oracle that judges it.

import type { ProviderId, Task, Wire } from "@orb/contracts/inference";
import { providerIdSchema, VLLM_PROVIDER_ID, WIRE_DEFS, WIRES } from "@orb/contracts/inference";
import type { JsonObject, JsonValue } from "@orb/kit/json";
import type { ResponsesFrame } from "../backends/openai-compat/raw-tap.fixtures.ts";
import { CONFORMANCE_PROMPT, CONFORMANCE_SYSTEM_PROMPT } from "../conformance/runtime.fixtures.ts";

export const PARITY_TASKS = ["chat", "structured", "embed"] as const satisfies readonly Task[];
export type ParityTask = (typeof PARITY_TASKS)[number];

/** Where an expected value was read. A vendor page by its URL, an SDK by the declaration that types the field, or a
 *  live call by the day it ran and what it showed. */
export type Source =
  | { readonly kind: "vendor-doc"; readonly url: `https://${string}`; readonly says: string }
  | { readonly kind: "sdk-type"; readonly declaration: string; readonly says: string }
  | { readonly kind: "live"; readonly observed: `${number}-${number}-${number}`; readonly call: string; readonly saw: string }
  /** The package's own standing ruling, for a claim about what the product decides and no vendor states: the cite names
   *  the file that holds the ruling and `says` what it rules. */
  | { readonly kind: "ruling"; readonly cite: string; readonly says: string };

/** One step into an observation: an object key or an array index. A location is a tuple of these, never a dotted
 *  string, so a key holding a dot cannot be mis-split. */
export type PathKey = string | number;

/** What the source states about the value at a location. */
export type Expect =
  | { readonly kind: "equals"; readonly value: JsonValue }
  | { readonly kind: "one-of"; readonly values: readonly JsonValue[] }
  | { readonly kind: "present" }
  | { readonly kind: "absent" };

/** One sourced fact about an observation. `oldDiffers` names the divergence-register item (`register.ts`) whose
 *  still-differing old package the claim holds against: the old side must MISS it, and the location is left out of the
 *  two sides' diff, so the one registered difference is the only one the cell may carry. */
export interface Claim<Path extends readonly PathKey[]> {
  readonly at: Path;
  readonly expect: Expect;
  readonly source: Source;
  readonly oldDiffers?: number;
}

/** What settles a cell's expected value. `primary` holds at least one sourced claim; `parity-only` is the honest
 *  absence of one, and says why. */
export type Expectation<Path extends readonly PathKey[]> =
  | { readonly kind: "primary"; readonly claims: readonly [Claim<Path>, ...Claim<Path>[]] }
  | { readonly kind: "parity-only"; readonly why: string };

/** A request cell's claims address the captured wire body, or the resolved capability the fixture's own declaration
 *  came back as. A vendor states the body; no vendor states the capability, so a claim there rests on a `ruling`. */
type ObservedPath = readonly ["body" | "resolved", ...PathKey[]];

export interface ParityCell {
  readonly wire: Wire;
  readonly task: ParityTask;
  readonly expectation: Expectation<ObservedPath>;
}

/** The tasks each wire carries, declared rather than derived: `WIRE_DEFS.serves` is the live statement and the case in
 *  `differential.int.test.ts` fails the moment the two disagree in either direction. */
const SERVED: Record<Wire, readonly ParityTask[]> = {
  "google-generative-ai": ["chat", "embed", "structured"],
  "openai-compat": ["chat", "embed", "structured"],
  "anthropic-messages": ["chat", "structured"],
  "agent-sdk": ["chat", "structured"],
  // Carries no generation turn at all: its whole conformance surface is embed.
  "local-light": ["embed"],
};

const PARITY_ONLY = {
  kind: "parity-only",
  why: "no primary source read yet; the old package's own output is not an oracle",
} as const satisfies Expectation<ObservedPath>;

const ANTHROPIC_MESSAGES: Source & { readonly kind: "vendor-doc" } = {
  kind: "vendor-doc",
  url: "https://platform.claude.com/docs/en/api/messages",
  says: "Messages API body parameters",
};

const OPENROUTER_CHAT: Source & { readonly kind: "vendor-doc" } = {
  kind: "vendor-doc",
  url: "https://openrouter.ai/docs/api/api-reference/chat/create-a-chat-completion",
  says: "ChatRequest schema",
};

const OPENROUTER_USAGE_ACCOUNTING: Source & { readonly kind: "vendor-doc" } = {
  kind: "vendor-doc",
  url: "https://openrouter.ai/docs/use-cases/usage-accounting",
  says: "on Chat Completions, `usage: { include: true }` and `stream_options: { include_usage: true }` are deprecated and have no effect; usage rides every response",
};

/** The register item for the two deprecated usage switches the old package still sends. */
const OPENROUTER_DEPRECATED_USAGE_ITEM = 4736;

/** The register item for the Claude family floor the old package still ORs onto a declared input. */
const CLAUDE_FAMILY_FLOOR_ITEM = 4741;

const DECLARED_OUTRANKS: Source & { readonly kind: "ruling" } = {
  kind: "ruling",
  cite: "packages/contracts/src/inference/evidence.ts",
  says: "the declared tier is the connection's own block and wins over every lower tier; `family-floor` was the one stage that only added, and it added over a declaration",
};

const GOOGLE_GENERATE: Source & { readonly kind: "vendor-doc" } = {
  kind: "vendor-doc",
  url: "https://ai.google.dev/api/generate-content",
  says: "GenerateContentRequest and Content",
};

/** The cells a primary source speaks to. The chat cells are the ones both packages drive today; agent-sdk's captured
 *  body is our record of the SDK query input, not a vendor wire, so it stays parity-only with that reason. */
const REQUEST_EXPECTATIONS: Partial<Record<`${Wire}/${ParityTask}`, Expectation<ObservedPath>>> = {
  "openai-compat/chat": {
    kind: "primary",
    claims: [
      // The first openai-compat row is OpenRouter's, so its reference is the one that rules this body.
      { at: ["body", "stream"], expect: { kind: "equals", value: true }, source: { ...OPENROUTER_CHAT, says: "`stream`: enable streaming response" } },
      {
        at: ["body", "messages", 0, "role"],
        expect: { kind: "equals", value: "system" },
        source: { ...OPENROUTER_CHAT, says: "the example request carries the system prompt as a `system` role message" },
      },
      {
        at: ["body", "messages", 1],
        expect: { kind: "equals", value: { role: "user", content: CONFORMANCE_PROMPT } },
        source: { ...OPENROUTER_CHAT, says: "a message is `role` plus `content`; the user line is the prompt the fixture sent" },
      },
      {
        at: ["body", "reasoning", "effort"],
        expect: { kind: "one-of", values: ["max", "xhigh", "high", "medium", "low", "minimal", "none", null] },
        source: { ...OPENROUTER_CHAT, says: "`reasoning.effort` enum" },
      },
      ...(["usage", "stream_options"] as const).map(
        (field): Claim<ObservedPath> => ({
          at: ["body", field],
          expect: { kind: "absent" },
          source: OPENROUTER_USAGE_ACCOUNTING,
          oldDiffers: OPENROUTER_DEPRECATED_USAGE_ITEM,
        }),
      ),
    ],
  },
  "anthropic-messages/chat": {
    kind: "primary",
    claims: [
      {
        at: ["body", "stream"],
        expect: { kind: "equals", value: true },
        source: { ...ANTHROPIC_MESSAGES, says: "`stream`: incrementally stream the response" },
      },
      { at: ["body", "max_tokens"], expect: { kind: "present" }, source: { ...ANTHROPIC_MESSAGES, says: "`max_tokens` is a required body parameter" } },
      {
        at: ["body", "system", 0, "type"],
        expect: { kind: "equals", value: "text" },
        source: { ...ANTHROPIC_MESSAGES, says: "`system`: a string or an array of TextBlockParam" },
      },
      {
        at: ["body", "system", 0, "text"],
        expect: { kind: "equals", value: CONFORMANCE_SYSTEM_PROMPT },
        source: { ...ANTHROPIC_MESSAGES, says: "`system`: the system prompt the fixture sent" },
      },
      {
        at: ["body", "system", 0, "cache_control", "ttl"],
        expect: { kind: "one-of", values: ["5m", "1h"] },
        source: { ...ANTHROPIC_MESSAGES, says: '`cache_control.ttl`: optional "5m" or "1h"' },
      },
      {
        at: ["body", "messages", 0],
        expect: { kind: "equals", value: { role: "user", content: [{ type: "text", text: CONFORMANCE_PROMPT }] } },
        source: { ...ANTHROPIC_MESSAGES, says: "each input message is an object with a `role` and `content`" },
      },
      {
        at: ["body", "thinking", "display"],
        expect: { kind: "one-of", values: ["summarized", "omitted", null] },
        source: { ...ANTHROPIC_MESSAGES, says: '`ThinkingConfigAdaptive.display`: optional "summarized" or "omitted" or null' },
      },
      {
        at: ["body", "output_config", "effort"],
        expect: { kind: "one-of", values: ["low", "medium", "high", "xhigh", "max", null] },
        source: { ...ANTHROPIC_MESSAGES, says: "`output_config.effort`: valid values are low, medium, high, xhigh, or max" },
      },
      // The fixture declares text-only input, and a declaration is what resolves.
      {
        at: ["resolved", "generation", "input"],
        expect: { kind: "equals", value: ["text"] },
        source: DECLARED_OUTRANKS,
        oldDiffers: CLAUDE_FAMILY_FLOOR_ITEM,
      },
    ],
  },
  "google-generative-ai/chat": {
    kind: "primary",
    claims: [
      {
        at: ["body", "contents", 0],
        expect: { kind: "equals", value: { role: "user", parts: [{ text: CONFORMANCE_PROMPT }] } },
        source: { ...GOOGLE_GENERATE, says: "Content.role must be either 'user' or 'model'; a Part carries `text`" },
      },
      {
        at: ["body", "systemInstruction", "parts", 0, "text"],
        expect: { kind: "equals", value: CONFORMANCE_SYSTEM_PROMPT },
        source: { ...GOOGLE_GENERATE, says: "`systemInstruction` is a Content" },
      },
      {
        at: ["body", "generationConfig", "thinkingConfig", "thinkingLevel"],
        expect: { kind: "one-of", values: ["minimal", "low", "medium", "high"] },
        source: {
          kind: "sdk-type",
          declaration: "@ai-sdk/google@4.0.102 dist/index.d.ts, the provider options' `thinkingLevel`",
          says: '"minimal" | "low" | "medium" | "high"',
        },
      },
    ],
  },
  "agent-sdk/chat": {
    kind: "parity-only",
    why: "the captured body is our record of the SDK query input (prompt, system prompt, resolved limits), not a vendor wire, so no vendor states it",
  },
};

export const PARITY_CELLS: readonly ParityCell[] = WIRES.flatMap((wire) =>
  SERVED[wire].map((task) => ({ wire, task, expectation: REQUEST_EXPECTATIONS[`${wire}/${task}`] ?? PARITY_ONLY })),
);

/** Every wire × task pair, with whether the wire carries it: the comparison the declared table must match. A map rather
 *  than an object so the two tables compare without a type assertion standing in for the totality the case proves. */
export function servedByWire(): ReadonlyMap<Wire, readonly ParityTask[]> {
  return new Map(WIRES.map((wire) => [wire, PARITY_TASKS.filter((task) => WIRE_DEFS[wire].serves.includes(task))]));
}

export function declaredByWire(): ReadonlyMap<Wire, readonly ParityTask[]> {
  return new Map(WIRES.map((wire) => [wire, SERVED[wire]]));
}

/** What a package made of one scripted vendor stream: the outcome a user would see. Read off each package's own turn
 *  by `readObservationOf` in `harness.ts`. */
export interface ReadObservation {
  readonly outcome: "answered" | "rejected";
  readonly reply: string;
  readonly reasoning: string;
  /** The words each refusal event carried, in order. */
  readonly refusals: readonly string[];
  /** The keys or item types the turn's `unmodelled_wire_field` warnings named. */
  readonly witnessed: readonly string[];
}

/** One scripted vendor stream on one route, in the vendor's own grammar. */
type ReadStream =
  | { readonly route: "chat-completions"; readonly providerId: ProviderId; readonly deltas: readonly JsonObject[] }
  | { readonly route: "responses"; readonly frames: readonly ResponsesFrame[] }
  | { readonly route: "google"; readonly frames: readonly JsonObject[] };

export interface ReadCell {
  readonly label: string;
  readonly stream: ReadStream;
  readonly expectation: Expectation<readonly [keyof ReadObservation]>;
}

const OPENROUTER = providerIdSchema.parse("openrouter");
const OPENAI = providerIdSchema.parse("openai");
const DEEPSEEK = providerIdSchema.parse("deepseek");
const LITEROUTER = providerIdSchema.parse("literouter");
const VLLM = providerIdSchema.parse(VLLM_PROVIDER_ID);

const PROBE_DAY = "2026-12-04";
const REPLY = "Hi there.";
const THOUGHT = "Greet briefly.";
const REFUSAL_WORDS = "I can't help with that.";
const BLOCK_MESSAGE = "Image blocked.";

const PLAIN_DELTAS = [{ role: "assistant", content: "Hi" }, { content: " there." }] as const satisfies readonly JsonObject[];

/** What every probed route's ordinary turn must come to: the content is the reply, and nothing the vendor sent on an
 *  ordinary turn is reported as unmodelled. */
function ordinaryTurn(call: string, saw: string): readonly [Claim<readonly [keyof ReadObservation]>, ...Claim<readonly [keyof ReadObservation]>[]] {
  const source: Source = { kind: "live", observed: PROBE_DAY, call, saw };
  return [
    { at: ["outcome"], expect: { kind: "equals", value: "answered" }, source },
    { at: ["reply"], expect: { kind: "equals", value: REPLY }, source },
    { at: ["witnessed"], expect: { kind: "equals", value: [] }, source },
  ];
}

/** The chat-completions delta keys each shipped route sent on a plain streamed turn (`Say hi in two words.`, usage on),
 *  read-only and a handful of tokens, plus the vendor-documented refusal channels the divergence register names. */
export const READ_CELLS: readonly ReadCell[] = [
  {
    label: "openrouter plain",
    stream: { route: "chat-completions", providerId: OPENROUTER, deltas: PLAIN_DELTAS },
    expectation: {
      kind: "primary",
      claims: ordinaryTurn("openrouter: openai/gpt-4o-mini, anthropic/claude-haiku-5.5, z-ai/glm-5.3-flash", "delta keys role, content"),
    },
  },
  {
    label: "openrouter encrypted reasoning",
    stream: {
      route: "chat-completions",
      providerId: OPENROUTER,
      deltas: [
        { role: "assistant", content: "", reasoning: null, ["reasoning_details"]: [{ type: "reasoning.encrypted", data: "opaque", id: "rs-1", index: 0 }] },
        { content: REPLY, reasoning: null },
      ],
    },
    expectation: {
      kind: "primary",
      claims: ordinaryTurn(
        "openrouter: openai/gpt-5-nano, reasoning effort low",
        "delta keys role, content, reasoning_details (type reasoning.encrypted: type, data, format, id, index); reasoning only null",
      ),
    },
  },
  {
    label: "openrouter streamed reasoning",
    stream: {
      route: "chat-completions",
      providerId: OPENROUTER,
      deltas: [
        { role: "assistant", content: "", reasoning: THOUGHT, ["reasoning_details"]: [{ type: "reasoning.text", text: THOUGHT, index: 0 }] },
        { content: REPLY },
      ],
    },
    expectation: {
      kind: "primary",
      claims: ordinaryTurn(
        "openrouter: openai/gpt-oss-20b, reasoning effort low",
        "delta keys role, content, reasoning, reasoning_details (type reasoning.text: type, text, format, index)",
      ),
    },
  },
  {
    label: "deepseek thinking",
    stream: { route: "chat-completions", providerId: DEEPSEEK, deltas: [{ role: "assistant", ["reasoning_content"]: THOUGHT }, { content: REPLY }] },
    expectation: {
      kind: "primary",
      claims: [
        ...ordinaryTurn("deepseek: deepseek-flash, plain and thinking enabled", "delta keys role, content, reasoning_content"),
        {
          at: ["reasoning"],
          expect: { kind: "equals", value: THOUGHT },
          source: {
            kind: "vendor-doc",
            url: "https://api-docs.deepseek.com/guides/thinking_mode/",
            says: "in thinking mode the chain-of-thought content is returned via the reasoning_content parameter, at the same level as content",
          },
        },
      ],
    },
  },
  {
    label: "literouter plain",
    stream: { route: "chat-completions", providerId: LITEROUTER, deltas: PLAIN_DELTAS },
    expectation: { kind: "primary", claims: ordinaryTurn("literouter: gpt-4o-mini, deepseek-flash-cheap", "delta keys role, content") },
  },
  {
    label: "vllm plain",
    stream: { route: "chat-completions", providerId: VLLM, deltas: PLAIN_DELTAS },
    expectation: { kind: "primary", claims: ordinaryTurn("vLLM behind llama-swap: nate-4b", "delta keys role, content") },
  },
  ...[OPENAI, OPENROUTER].map(
    (providerId): ReadCell => ({
      label: `${providerId} delta.refusal`,
      stream: { route: "chat-completions", providerId, deltas: [{ role: "assistant", content: null, refusal: null }, { refusal: REFUSAL_WORDS }] },
      expectation: {
        kind: "primary",
        claims: [
          {
            at: ["refusals"],
            expect: { kind: "equals", value: [REFUSAL_WORDS] },
            source: {
              kind: "vendor-doc",
              url: "https://developers.openai.com/api/reference/resources/chat",
              says: "ChatCompletionChunk `choices[].delta.refusal`: the refusal message generated by the model",
            },
          },
          {
            at: ["reply"],
            expect: { kind: "equals", value: "" },
            source: { kind: "vendor-doc", url: "https://developers.openai.com/api/reference/resources/chat", says: "the stream carried no `content`" },
          },
        ],
      },
    }),
  ),
  {
    label: "responses refusal.done",
    stream: {
      route: "responses",
      frames: [
        { type: "response.output_item.added", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
        { type: "response.refusal.done", ["item_id"]: "msg-1", ["output_index"]: 0, ["content_index"]: 0, refusal: REFUSAL_WORDS },
        { type: "response.output_item.done", ["output_index"]: 0, item: { type: "message", id: "msg-1" } },
      ],
    },
    expectation: {
      kind: "primary",
      claims: [
        {
          at: ["refusals"],
          expect: { kind: "equals", value: [REFUSAL_WORDS] },
          source: {
            kind: "vendor-doc",
            url: "https://developers.openai.com/api/reference/resources/responses",
            says: "`response.refusal.done`: emitted when refusal text is finalized; `refusal` is the refusal text",
          },
        },
      ],
    },
  },
  {
    label: "google IMAGE_PROHIBITED_CONTENT",
    stream: { route: "google", frames: [{ candidates: [{ finishReason: "IMAGE_PROHIBITED_CONTENT", finishMessage: BLOCK_MESSAGE }] }] },
    expectation: {
      kind: "primary",
      claims: [
        {
          at: ["refusals"],
          expect: { kind: "equals", value: [BLOCK_MESSAGE] },
          source: {
            kind: "vendor-doc",
            url: "https://ai.google.dev/api/generate-content",
            says: "FinishReason IMAGE_PROHIBITED_CONTENT: generation stopped for prohibited content; `finishMessage` details why the model stopped",
          },
        },
        {
          at: ["reply"],
          expect: { kind: "equals", value: "" },
          source: { kind: "vendor-doc", url: "https://ai.google.dev/api/generate-content", says: "the candidate carried no parts" },
        },
      ],
    },
  },
];
