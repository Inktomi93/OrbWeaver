// The assembled history → the Vercel V4 prompt the hosted wires share (`openai-compat`, `anthropic-messages` and `google`
// hand the SDK the same `LanguageModelV4Prompt`; only the per-message `providerOptions` key differs). The history rows
// are SDK messages (D45), so their parts pass through untouched. This file adds what the SDK message cannot express:
//   • the system prompt: the static prefix and the dynamic half, both in the leading system region where the prompt order
//     put them, joined into one row or two with `splitSystem`. A capability-kept mid-history `system` row is delivered as
//     a real system message, never coerced to `user`;
//   • the row facts (`name`, `wireMeta`, `toolExchange`): no converter reads them, so each row goes out as the bare SDK
//     message and the facts ride the plan's index maps. `packages/inference/src/backends/openai-compat/body.ts` writes the
//     `name` from `WirePlan.names`, and the cache placer reads `WirePlan.rows`;
//   • an assistant `file` part: the openai-compatible and anthropic converters switch on `text | reasoning | tool-call`
//     with no `file` arm, so on those wires the part leaves the prompt and `body.ts` re-attaches it from
//     `WirePlan.assistantMedia`; only Google's converter reads it in place (`includeAssistantMedia`);
//   • an empty row is dropped before the index is assigned, and a `tool` row fans out to one message per result, so the
//     plan and the converted array agree by construction.

import type { JSONObject, LanguageModelV4Message, LanguageModelV4Prompt, LanguageModelV4ReasoningPart, SharedV4ProviderOptions } from "@ai-sdk/provider";
import type { ReasoningItemOrigin, RouteOrigin } from "@orb/contracts/inference";
import { sameReasoningItemOrigin, sameRouteOrigin, WARNING_CODE } from "@orb/contracts/inference";
import { NO_PROVIDER_SECRETS, quotedText } from "#backends/http";
import type { ChatHistoryMessage, HistoryRow, OutboundMedia, ScrubbedWarning } from "#contract";
import { historyRowText, mediaKindOf, mediaKindOfType, mediaUrlOf, ownText } from "#contract";
import { isProviderExecutedPart, replayOriginOf, replayReasoningOriginOf, responsesReasoningItemOf } from "#src/contract/chat.ts";
import type { ItemReplayPlan } from "#src/contract/compose.ts";
import { assertNever } from "#src/contract/errors.ts";
import type { CacheMarkerRow } from "#src/contract/wire.ts";
import type { ProviderOptionsKey } from "#src/contract/wire-vocabulary.ts";
import { PART_PROVENANCE_KEY, PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import type { BuildPromptArgs, WirePlan } from "./contract.ts";

const PROMPT_JOINER = "\n\n";

function joinSystemPrompt(systemPrompt: { readonly static: string; readonly dynamic: string }): string {
  return [systemPrompt.static.trim(), systemPrompt.dynamic.trim()].filter((part) => part.length > 0).join(PROMPT_JOINER);
}

function withOptions(options: SharedV4ProviderOptions | undefined): { readonly providerOptions?: SharedV4ProviderOptions } {
  return options === undefined ? {} : { providerOptions: options };
}

// The row's own message options with the route's row options laid over them, one provider key at a time.
function rowMessageOptions(own: SharedV4ProviderOptions | undefined, route: SharedV4ProviderOptions | undefined): SharedV4ProviderOptions | undefined {
  if (own === undefined || route === undefined) {
    return own ?? route;
  }
  const merged: SharedV4ProviderOptions = { ...own };
  for (const [key, value] of Object.entries(route)) {
    merged[key] = { ...own[key], ...value };
  }
  return merged;
}

// The resolved media of an assistant row's file parts, in order.
function mediaOf(row: HistoryRow<"assistant">): OutboundMedia[] {
  const out: OutboundMedia[] = [];
  for (const part of row.content) {
    if (part.type !== "file") {
      continue;
    }
    const kind = mediaKindOf(part);
    const url = mediaUrlOf(part);
    if (kind !== null && url !== null) {
      out.push({ kind, url, mediaType: part.mediaType });
    }
  }
  return out;
}

function userMessage(row: HistoryRow<"user">, options: SharedV4ProviderOptions | undefined): LanguageModelV4Message | null {
  const [only] = row.content;
  if (row.content.length === 0 || (row.content.length === 1 && only?.type === "text" && only.text.trim().length === 0)) {
    return null;
  }
  return { role: "user", content: row.content, ...withOptions(options) };
}

function assistantMessage(row: HistoryRow<"assistant">, options: SharedV4ProviderOptions | undefined, includeMedia: boolean): LanguageModelV4Message | null {
  const hasSubstance = row.content.some((part) => (part.type === "text" ? part.text.trim().length > 0 : part.type === "file" || part.type === "tool-call"));
  if (!hasSubstance) {
    return null;
  }
  return {
    role: "assistant",
    content: includeMedia ? row.content : row.content.filter((part) => part.type !== "file"),
    ...withOptions(options),
  };
}

interface PlanBuilder {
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
  if (source?.name !== undefined && (source.role === "user" || source.role === "assistant")) {
    builder.names.set(index, source.name);
  }
  if (source?.role === "assistant") {
    const media = mediaOf(source);
    if (media.length > 0) {
      builder.assistantMedia.set(index, media);
    }
  }
}

function pushHistoryRow(builder: PlanBuilder, row: ChatHistoryMessage, options: SharedV4ProviderOptions | undefined): void {
  const text = historyRowText(row);
  switch (row.role) {
    case "tool":
      for (const part of row.content) {
        if (part.type === "tool-result") {
          pushRow(
            builder,
            { role: "tool", content: [part], ...withOptions(row.providerOptions) },
            { role: "tool", toolExchange: row.toolExchange === true, turnCue: false, text },
          );
        }
      }
      return;
    case "system":
      if (text.trim().length > 0) {
        pushRow(builder, { role: "system", content: text, ...withOptions(options) }, { role: "system", toolExchange: false, turnCue: false, text });
      }
      return;
    case "assistant": {
      const message = assistantMessage(row, options, builder.includeAssistantMedia);
      if (message !== null) {
        pushRow(builder, message, { role: "assistant", toolExchange: row.toolExchange === true, turnCue: false, text }, row);
      }
      return;
    }
    case "user": {
      const message = userMessage(row, options);
      if (message !== null) {
        pushRow(builder, message, { role: "user", toolExchange: false, turnCue: row.turnCue === true, text }, row);
      }
      return;
    }
    default:
      assertNever(row, ownText`buildWirePlan`);
  }
}

/** Build the V4 prompt and its plan. Empty rows are dropped before indexing. */
export function buildWirePlan(args: BuildPromptArgs): WirePlan {
  const builder: PlanBuilder = {
    includeAssistantMedia: args.includeAssistantMedia === true,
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
    pushRow(builder, { role: "system", content: leading }, { role: "system", toolExchange: false, turnCue: false, text: leading });
  }
  // The dynamic half deliberately carries no cache marker: it changes between steps, and folding it into the cached static
  // half would invalidate that half.
  if (split) {
    pushRow(builder, { role: "system", content: dynamicText }, { role: "system", toolExchange: false, turnCue: false, text: dynamicText });
  }
  for (const row of args.history) {
    pushHistoryRow(builder, row, rowMessageOptions(row.providerOptions, args.rowOptions?.(row)));
  }
  const last = builder.rows.at(-1);
  return {
    prompt: builder.prompt,
    names: builder.names,
    assistantMedia: builder.assistantMedia,
    rows: builder.rows,
    toolResultErrorDropped: args.history.some(
      (row) => row.role === "tool" && row.content.some((part) => part.type === "tool-result" && part.output.type === "error-text"),
    ),
    endsOnAssistant: last !== undefined && last.role === "assistant" && !last.toolExchange,
  };
}

/** The drop a wire reports for the prior reply media its plan lifted out and it cannot re-send, with the wire's own
 *  `reason`; none when no prior reply carried media. Its own code, not the attachment one: the model can see this kind
 *  of input, it is the reply's output the wire cannot carry back. */
export function priorReplyMediaWithheld(plan: WirePlan, reason: string): readonly ScrubbedWarning[] {
  const kinds = [...new Set([...plan.assistantMedia.values()].flat().map((media) => media.kind))];
  return kinds.length === 0
    ? []
    : [
        {
          code: WARNING_CODE.priorReplyMediaWithheld,
          message: quotedText(`a prior reply's ${kinds.join(" and ")} was not re-sent: ${reason}`, NO_PROVIDER_SECRETS),
        },
      ];
}

/** Stamp a per-message `providerOptions[key]` field onto the plan's prompt at the given wire indices — the
 *  cache placer's writer (both hosted wires read `cacheControl` off the MESSAGE's options). Returns a NEW
 *  prompt; the plan's indices are unchanged. */
export function withMessageOptions(prompt: LanguageModelV4Prompt, key: ProviderOptionsKey, patches: ReadonlyMap<number, JSONObject>): LanguageModelV4Prompt {
  if (patches.size === 0) {
    return prompt;
  }
  return prompt.map((message, index) => {
    const patch = patches.get(index);
    if (patch === undefined) {
      return message;
    }
    const existing = message.providerOptions?.[key] ?? {};
    return { ...message, providerOptions: { ...message.providerOptions, [key]: { ...existing, ...patch } } };
  });
}

/** Stamp a part-level `providerOptions[key]` patch onto every image `file` part of the user rows, where a converter
 *  reads a per-image option (`@ai-sdk/openai`'s Responses converter reads `imageDetail` there). Returns a NEW prompt. */
export function withImagePartOptions(prompt: LanguageModelV4Prompt, key: ProviderOptionsKey, patch: JSONObject): LanguageModelV4Prompt {
  return prompt.map((message) =>
    message.role !== "user"
      ? message
      : {
          ...message,
          content: message.content.map((part) =>
            part.type === "file" && mediaKindOfType(part.mediaType) === "image"
              ? { ...part, providerOptions: { ...part.providerOptions, [key]: { ...part.providerOptions?.[key], ...patch } } }
              : part,
          ),
        },
  );
}

// The provenance keys that name a Responses reasoning item.
const RESPONSES_ITEM_KEYS: ReadonlySet<string> = new Set([PART_PROVENANCE_KEY.itemId, PART_PROVENANCE_KEY.reasoningEncryptedContent]);

// A part without its Responses item: the encrypted item leaves, the reasoning prose and every other provenance stay.
function withoutOpenAiOptions(part: LanguageModelV4ReasoningPart): LanguageModelV4ReasoningPart {
  const openai = Object.fromEntries(Object.entries(part.providerOptions?.[PROVIDER_OPTIONS_KEY.openai] ?? {}).filter(([key]) => !RESPONSES_ITEM_KEYS.has(key)));
  return { ...part, providerOptions: { ...part.providerOptions, [PROVIDER_OPTIONS_KEY.openai]: openai } };
}

type AssistantPromptPart = Extract<LanguageModelV4Prompt[number], { readonly role: "assistant" }>["content"][number];

// Whether a stored item rides on this route: it names the origin the route takes items back from. An item stored with no
// origin never rides, because nothing says which vendor's converter can rebuild it.
function rides(part: AssistantPromptPart, takes: RouteOrigin | null): boolean {
  const origin = replayOriginOf(part);
  return origin !== undefined && takes !== null && sameRouteOrigin(origin, takes);
}

// Whether a stored encrypted reasoning item rides: it names this route and this connection.
function reasoningRides(part: AssistantPromptPart, takes: ReasoningItemOrigin | null): boolean {
  const origin = replayReasoningOriginOf(part);
  return origin !== undefined && takes !== null && sameReasoningItemOrigin(origin, takes);
}

// One assistant part as the item replay leaves it: gone, stripped of its Responses item, or as it was.
function replayedPart(part: AssistantPromptPart, plan: ItemReplayPlan): readonly AssistantPromptPart[] {
  if (isProviderExecutedPart(part)) {
    return rides(part, plan.providerItems) ? [part] : [];
  }
  if (part.type === "reasoning" && responsesReasoningItemOf(part) !== undefined) {
    return [reasoningRides(part, plan.encryptedReasoning) ? part : withoutOpenAiOptions(part)];
  }
  return [part];
}

// The prompt with what the turns planner's item replay drops taken out (`planItemReplay` in `packages/inference/src/plan/turns.ts`): an encrypted
// reasoning item rides only to a route that takes items of its origin back, on the connection that produced it, else
// the part keeps its prose without the item; a provider-executed call or result rides only to such a route, else it
// leaves. Returns a NEW prompt; rows and indices are unchanged, since a stored item rides only on a row that holds
// something else.
function withItemReplay(prompt: LanguageModelV4Prompt, plan: ItemReplayPlan): LanguageModelV4Prompt {
  return prompt.map((message) =>
    message.role !== "assistant" ? message : { ...message, content: message.content.flatMap((part) => replayedPart(part, plan)) },
  );
}

/** A built plan whose prompt carries what the composed turn's item replay says; a refused turn sends nothing, so its
 *  plan stays as built. */
export function replayedPlan(plan: WirePlan, composed: { readonly ok: true; readonly itemReplay: ItemReplayPlan } | { readonly ok: false }): WirePlan {
  return composed.ok ? { ...plan, prompt: withItemReplay(plan.prompt, composed.itemReplay) } : plan;
}

/** The prompt with every Responses reasoning item taken out, and how many distinct items it carried: what a request sends
 *  again after the vendor refuses an encrypted item it cannot read. The reasoning prose stays. */
export function withoutEncryptedReasoning(prompt: LanguageModelV4Prompt): { readonly prompt: LanguageModelV4Prompt; readonly items: number } {
  const items = new Set<string>();
  const stripped = prompt.map((message) => {
    if (message.role !== "assistant") {
      return message;
    }
    const content = message.content.map((part) => {
      const itemId = part.type === "reasoning" ? responsesReasoningItemOf(part) : undefined;
      if (part.type !== "reasoning" || itemId === undefined) {
        return part;
      }
      items.add(itemId);
      return withoutOpenAiOptions(part);
    });
    return { ...message, content };
  });
  return { prompt: stripped, items: items.size };
}

function withOption<T extends { readonly providerOptions?: SharedV4ProviderOptions | undefined }>(target: T, key: ProviderOptionsKey, patch: JSONObject): T {
  return { ...target, providerOptions: { ...target.providerOptions, [key]: { ...target.providerOptions?.[key], ...patch } } };
}

// The row a breakpoint marked at `index` lands on: the converter spells an assistant row's text as a bare string with no
// breakpoint, so the marker moves to the nearest earlier row that holds one, a shorter prefix of the same history.
// -1 when no earlier row does.
function breakpointRow(prompt: LanguageModelV4Prompt, index: number): number {
  let at = index;
  while (at >= 0 && prompt[at]?.role === "assistant") {
    at -= 1;
  }
  return at;
}

/** Stamp a `providerOptions[key]` patch where `@ai-sdk/openai`'s Responses converter reads a prompt-cache breakpoint
 *  for each marked wire index: on a system message itself, on the last part of a user message, and on the result
 *  parts of a tool message (the converter's `promptCacheBreakpoint`). Returns a NEW
 *  prompt; the plan's indices are unchanged. */
export function withPartBreakpoints(
  prompt: LanguageModelV4Prompt,
  key: ProviderOptionsKey,
  marked: ReadonlySet<number>,
  patch: JSONObject,
): LanguageModelV4Prompt {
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
