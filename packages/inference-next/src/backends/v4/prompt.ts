// The assembled history → the Vercel V4 prompt the two hosted wires share (`openai-compat` + `anthropic-messages`
// hand the SDK the SAME `LanguageModelV4Prompt`; only the per-message `providerOptions` key differs). What the
// SDK converters DROP, and this file therefore RECORDS for the post-convert hooks — shared by BOTH hosted wires, so it lives in `backends/v4/`, the hosted-wire kit beside `kit/`:
//   • an ASSISTANT `file` part — both converters switch on `text | reasoning | tool-call` with no `file` arm, so
//     a prior inline-reply image riding back is re-attached by `body.ts` from `WirePlan.assistantMedia`;
//   • the per-participant `name` — neither converter forwards it; `body.ts` writes it from `WirePlan.names`.
// Both are keyed by the WIRE-ARRAY index, which this file derives from its own walk (a `tool` row fans out to
// one wire message per `tool-result` part; every other row is 1:1; an empty row is DROPPED here, before the
// index is assigned, so the plan and the converted array agree by construction).
//
// The system prompt: the STATIC prefix + the DYNAMIC half, both in the leading system region where the prompt
// order put them — joined into one row, or two with `splitSystem`. A capability-kept mid-history `system` row
// is delivered as a real system message (legal V4 vocabulary), never coerced to `user`.

import type {
  JSONObject,
  LanguageModelV4FilePart,
  LanguageModelV4Message,
  LanguageModelV4Prompt,
  LanguageModelV4ToolCallPart,
  SharedV4ProviderOptions,
} from "@ai-sdk/provider";
import type { ChatContentPart, ReasoningPartMeta } from "@orb/contracts/chat";
import type { ChatHistoryMessage } from "#contract";
import type { BuildPromptArgs, OutboundMedia, WirePlan } from "#src/contract/v4.ts";
import type { CacheMarkerRow } from "#src/contract/wire.ts";
import { chatHistoryText } from "../wire/history.ts";

const PROMPT_JOINER = "\n\n";
const DATA_URL_RE = /^data:(?<mime>[^;,]+);base64,(?<data>.*)$/su;
const IMAGE_MEDIA = "image";
const VIDEO_MEDIA = "video";
/** The two converters' own `providerOptions` keys for a replayed reasoning part. Spelled here rather
 *  than imported from either transport: this file is the shared prompt builder and must not depend on a
 *  wire module (the dependency runs the other way). */
const ANTHROPIC_OPTIONS_KEY = "anthropic";
const OPENROUTER_OPTIONS_KEY = "openrouter";
const REASONING_DETAILS_KEY = "reasoning_details";

function joinSystemPrompt(systemPrompt: { readonly static: string; readonly dynamic: string }): string {
  return [systemPrompt.static.trim(), systemPrompt.dynamic.trim()].filter((part) => part.length > 0).join(PROMPT_JOINER);
}

/** A resolved URL/data-URI → the V4 `file` part. A data URL is split so the converter labels it with ITS mime
 *  (the SDK re-encodes `data` parts with the resolved media type); an http(s) URL rides as a `url` part. */
export function mediaFilePart(media: OutboundMedia): LanguageModelV4FilePart {
  const match = DATA_URL_RE.exec(media.url);
  if (match?.groups !== undefined) {
    return { type: "file", mediaType: match.groups["mime"] ?? `${media.kind}/*`, data: { type: "data", data: match.groups["data"] ?? "" } };
  }
  return { type: "file", mediaType: media.kind === "image" ? IMAGE_MEDIA : VIDEO_MEDIA, data: { type: "url", url: new URL(media.url) } };
}

function mediaOf(content: readonly ChatContentPart[]): OutboundMedia[] {
  const out: OutboundMedia[] = [];
  for (const part of content) {
    if (part.type === "image" || part.type === "video") {
      out.push({ kind: part.type, url: part.url });
    }
  }
  return out;
}

/** A tool call's raw `arguments` JSON string → the V4 `input` object the converter re-stringifies. A string
 *  the model emitted that is not JSON rides as the raw string (the converter stringifies it, the model sees
 *  what it wrote — never a crash on a malformed emission). */
function toolInput(raw: string): unknown {
  try {
    return JSON.parse(raw);
    // malformed model-emitted arguments replay as the raw string in the tool-call `input` (`toolCallPart`), so
    // the model's bytes reach the wire instead of the call being dropped.
  } catch {
    return raw;
  }
}

function userMessage(row: ChatHistoryMessage, options: SharedV4ProviderOptions | undefined): LanguageModelV4Message | null {
  const parts: Extract<LanguageModelV4Message, { role: "user" }>["content"] = [];
  for (const part of row.content) {
    if (part.type === "text") {
      parts.push({
        type: "text",
        text: part.text,
        ...(part.thoughtSignature === undefined ? {} : { providerOptions: { google: { thoughtSignature: part.thoughtSignature } } }),
      });
    } else if (part.type === "image" || part.type === "video") {
      parts.push(mediaFilePart({ kind: part.type, url: part.url }));
    }
  }
  if (parts.length === 0 || (parts.length === 1 && parts[0]?.type === "text" && parts[0].text.trim().length === 0)) {
    return null;
  }
  return { role: "user", content: parts, ...(options !== undefined ? { providerOptions: options } : {}) };
}

/** A reasoning part's per-wire provenance → the PART-LEVEL `providerOptions` each converter reads:
 *  `anthropic` takes `signature`/`redactedData` (one of the two, else it drops the block with a warning);
 *  `openrouter` takes the `reasoning_details` list back under its snake_case wire name, which its converter
 *  finds through the part when the message carries none. Both keys ride together when both are known — a
 *  converter reads only its own and ignores the rest. */
function reasoningOptions(meta: ReasoningPartMeta | undefined): SharedV4ProviderOptions | undefined {
  if (meta === undefined) {
    return;
  }
  const anthropic: JSONObject = {
    ...(meta.anthropic?.signature !== undefined ? { signature: meta.anthropic.signature } : {}),
    ...(meta.anthropic?.redactedData !== undefined ? { redactedData: meta.anthropic.redactedData } : {}),
  };
  const options: SharedV4ProviderOptions = {
    ...(meta.google === undefined ? {} : { google: { thoughtSignature: meta.google.thoughtSignature } }),
    ...(Object.keys(anthropic).length > 0 ? { [ANTHROPIC_OPTIONS_KEY]: anthropic } : {}),
    ...(meta.openrouter !== undefined ? { [OPENROUTER_OPTIONS_KEY]: { [REASONING_DETAILS_KEY]: [...meta.openrouter.reasoningDetails] } } : {}),
  };
  return Object.keys(options).length > 0 ? options : undefined;
}

function toolCallPart(part: Extract<ChatContentPart, { type: "tool-call" }>): LanguageModelV4ToolCallPart {
  const providerOptions = reasoningOptions({
    ...(part.thoughtSignature === undefined ? {} : { google: { thoughtSignature: part.thoughtSignature } }),
    ...(part.openrouter === undefined ? {} : { openrouter: part.openrouter }),
  });
  return {
    type: "tool-call",
    toolCallId: part.toolCallId,
    toolName: part.name,
    input: toolInput(part.arguments),
    ...(providerOptions === undefined ? {} : { providerOptions }),
  };
}

type AssistantPart = Extract<LanguageModelV4Message, { role: "assistant" }>["content"][number];

function assistantPart(part: ChatContentPart, includeMedia: boolean): AssistantPart[] {
  if (part.type === "text") {
    return [
      {
        type: "text",
        text: part.text,
        ...(part.thoughtSignature === undefined ? {} : { providerOptions: { google: { thoughtSignature: part.thoughtSignature } } }),
      },
    ];
  }
  if (part.type === "reasoning") {
    const options = reasoningOptions(part.meta);
    return [{ type: "reasoning", text: part.text, ...(options === undefined ? {} : { providerOptions: options }) }];
  }
  if (part.type === "tool-call") {
    return [toolCallPart(part)];
  }
  if (includeMedia && (part.type === "image" || part.type === "video")) {
    const signature = part.type === "image" ? part.thoughtSignature : undefined;
    return [
      {
        ...mediaFilePart({ kind: part.type, url: part.url }),
        ...(signature === undefined ? {} : { providerOptions: { google: { thoughtSignature: signature } } }),
      },
    ];
  }
  return [];
}

function assistantMessage(row: ChatHistoryMessage, options: SharedV4ProviderOptions | undefined, includeMedia: boolean): LanguageModelV4Message | null {
  const hasSubstance = row.content.some((part) =>
    part.type === "text" ? part.text.trim().length > 0 : part.type === "image" || part.type === "video" || part.type === "tool-call",
  );
  if (!hasSubstance) {
    return null;
  }
  return {
    role: "assistant",
    content: row.content.flatMap((part) => assistantPart(part, includeMedia)),
    ...(options === undefined ? {} : { providerOptions: options }),
  };
}

/** One `tool` wire message per `tool-result` part. `isError` maps to the V4 `error-text` output — the
 *  anthropic converter spells it `is_error`; the OpenAI-shaped converters flatten it (recorded on the plan).
 *  `toolName` is the answered call's name: the openrouter converter sends it as the message's `name`, and Google
 *  refuses an empty one. A result whose call is not in the history keeps an empty name. */
function toolMessages(row: ChatHistoryMessage, callNames: ReadonlyMap<string, string>): LanguageModelV4Message[] {
  const out: LanguageModelV4Message[] = [];
  for (const part of row.content) {
    if (part.type === "tool-result") {
      out.push({
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: part.toolCallId,
            toolName: callNames.get(part.toolCallId) ?? "",
            output: { type: part.isError === true ? "error-text" : "text", value: part.content },
          },
        ],
      });
    }
  }
  return out;
}

interface PlanBuilder {
  /** Provider call ids are request-local; results bind to the latest preceding assistant exchange. */
  readonly callNames: Map<string, string>;
  readonly includeAssistantMedia: boolean;
  readonly prompt: LanguageModelV4Message[];
  readonly names: Map<number, string>;
  readonly assistantMedia: Map<number, readonly OutboundMedia[]>;
  readonly rows: CacheMarkerRow[];
}

function pushRow(builder: PlanBuilder, message: LanguageModelV4Message, row: CacheMarkerRow, source?: ChatHistoryMessage): void {
  const index = builder.prompt.length;
  builder.prompt.push(message);
  builder.rows.push(row);
  if (source?.name !== undefined && (row.role === "user" || row.role === "assistant")) {
    builder.names.set(index, source.name);
  }
  if (source !== undefined && row.role === "assistant") {
    const media = mediaOf(source.content);
    if (media.length > 0) {
      builder.assistantMedia.set(index, media);
    }
  }
}

function rememberToolCalls(builder: PlanBuilder, row: ChatHistoryMessage): void {
  for (const part of row.content) {
    if (part.type === "tool-call") {
      builder.callNames.set(part.toolCallId, part.name);
    }
  }
}

function pushHistoryRow(builder: PlanBuilder, row: ChatHistoryMessage, options: SharedV4ProviderOptions | undefined): void {
  const text = chatHistoryText(row.content);
  if (row.role === "tool") {
    for (const message of toolMessages(row, builder.callNames)) {
      pushRow(builder, message, { role: "tool", toolExchange: row.toolExchange === true, text });
    }
    return;
  }
  if (row.role === "system") {
    if (text.trim().length > 0) {
      pushRow(
        builder,
        { role: "system", content: text, ...(options !== undefined ? { providerOptions: options } : {}) },
        { role: "system", toolExchange: false, text },
      );
    }
    return;
  }
  if (row.role === "assistant") {
    rememberToolCalls(builder, row);
    const message = assistantMessage(row, options, builder.includeAssistantMedia);
    if (message !== null) {
      pushRow(builder, message, { role: "assistant", toolExchange: row.toolExchange === true, text }, row);
    }
    return;
  }
  const message = userMessage(row, options);
  if (message !== null) {
    pushRow(builder, message, { role: "user", toolExchange: false, text }, row);
  }
}

/** Build the V4 prompt + the plan (see the header). Empty rows are dropped BEFORE indexing. */
export function buildWirePlan(args: BuildPromptArgs): WirePlan {
  const builder: PlanBuilder = {
    includeAssistantMedia: args.includeAssistantMedia === true,
    callNames: new Map(),
    prompt: [],
    names: new Map(),
    assistantMedia: new Map(),
    rows: [],
  };
  const staticText = args.systemPrompt.static.trim();
  const dynamicText = args.systemPrompt.dynamic.trim();
  const split = args.splitSystem === true && staticText.length > 0 && dynamicText.length > 0;
  const leading = split ? staticText : joinSystemPrompt(args.systemPrompt);
  if (leading.length > 0) {
    pushRow(builder, { role: "system", content: leading }, { role: "system", toolExchange: false, text: leading });
  }
  // 4545: the dynamic block is DELIBERATELY left uncached. A second marker on it was measured at 764 cold against 552,
  // breaking even at ~2.1 steps, but the block is the build's preamble and changes as the build writes; 4500 keeps the
  // same preamble out of the cached static half (940 at 2× against 212 at 1×, break-even 9.4 steps) for a short build.
  // Two placements, two rulings: do not read the 2.1-step figure as licence to fold the preamble into the static half.
  if (split) {
    pushRow(builder, { role: "system", content: dynamicText }, { role: "system", toolExchange: false, text: dynamicText });
  }
  for (const row of args.history) {
    pushHistoryRow(builder, row, args.rowOptions?.(row));
  }
  const last = builder.rows.at(-1);
  return {
    prompt: builder.prompt,
    names: builder.names,
    assistantMedia: builder.assistantMedia,
    rows: builder.rows,
    toolResultErrorDropped: args.history.some((row) => row.content.some((part) => part.type === "tool-result" && part.isError === true)),
    endsOnAssistant: last !== undefined && last.role === "assistant" && !last.toolExchange,
  };
}

/** Stamp a per-message `providerOptions[key]` field onto the plan's prompt at the given wire indices — the
 *  cache placer's writer (both hosted wires read `cacheControl` off the MESSAGE's options). Returns a NEW
 *  prompt; the plan's indices are unchanged. */
export function withMessageOptions(prompt: LanguageModelV4Prompt, key: string, patches: ReadonlyMap<number, Record<string, unknown>>): LanguageModelV4Prompt {
  if (patches.size === 0) {
    return prompt;
  }
  return prompt.map((message, index) => {
    const patch = patches.get(index);
    if (patch === undefined) {
      return message;
    }
    const existing = message.providerOptions?.[key] ?? {};
    return { ...message, providerOptions: { ...message.providerOptions, [key]: { ...existing, ...patch } } } as LanguageModelV4Message;
  });
}

/** Stamp a part-level `providerOptions[key]` patch onto every image `file` part of the user rows, where a converter
 *  reads a per-image option (`@ai-sdk/openai`'s Responses converter reads `imageDetail` there). Returns a NEW prompt. */
export function withImagePartOptions(prompt: LanguageModelV4Prompt, key: string, patch: JSONObject): LanguageModelV4Prompt {
  return prompt.map((message) =>
    message.role !== "user"
      ? message
      : {
          ...message,
          content: message.content.map((part) =>
            part.type === "file" && part.mediaType.startsWith(IMAGE_MEDIA)
              ? { ...part, providerOptions: { ...part.providerOptions, [key]: { ...part.providerOptions?.[key], ...patch } } }
              : part,
          ),
        },
  );
}

function withOption<T extends { readonly providerOptions?: SharedV4ProviderOptions | undefined }>(target: T, key: string, patch: JSONObject): T {
  return { ...target, providerOptions: { ...target.providerOptions, [key]: { ...target.providerOptions?.[key], ...patch } } };
}

/** The row a breakpoint marked at `index` lands on: the converter spells an assistant row's text as a bare string with no
 *  breakpoint, so the marker moves to the nearest earlier row that holds one, a shorter prefix of the same history.
 *  -1 when no earlier row does. */
function breakpointRow(prompt: LanguageModelV4Prompt, index: number): number {
  let at = index;
  while (at >= 0 && prompt[at]?.role === "assistant") {
    at -= 1;
  }
  return at;
}

/** Stamp a `providerOptions[key]` patch where `@ai-sdk/openai`'s Responses converter reads a prompt-cache breakpoint
 *  for each marked wire index: on a system message itself, on the last part of a user message, and on the result
 *  parts of a tool message (`@ai-sdk/openai@4.0.99` Responses converter, `promptCacheBreakpoint`). Returns a NEW
 *  prompt; the plan's indices are unchanged. */
export function withPartBreakpoints(prompt: LanguageModelV4Prompt, key: string, marked: ReadonlySet<number>, patch: JSONObject): LanguageModelV4Prompt {
  const rows = new Set([...marked].map((index) => breakpointRow(prompt, index)));
  return prompt.map((message, index): LanguageModelV4Message => {
    if (!rows.has(index)) {
      return message;
    }
    switch (message.role) {
      case "system":
        return withOption(message, key, patch);
      case "user":
        return {
          ...message,
          content: message.content.map((part, partIndex) => (partIndex === message.content.length - 1 ? withOption(part, key, patch) : part)),
        };
      case "tool":
        return { ...message, content: message.content.map((part) => (part.type === "tool-result" ? withOption(part, key, patch) : part)) };
      case "assistant":
        return message;
      default:
        return message satisfies never;
    }
  });
}

export type { BuildPromptArgs, OutboundMedia, WirePlan } from "#src/contract/v4.ts";
