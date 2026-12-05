// The OUTBOUND-BODY shaper — the one place the converted wire object is edited after every SDK write and
// before serialisation. Applied through `transformRequestBody` on the `openai-compatible` transport
// and inside `wrapFetch` on the `openrouter` transport (the OR provider exposes no post-convert hook, so its
// body is parsed once there); the RULES are identical, only the hook differs:
//   1. `extras` merge, USER WINS: every key merges over the SDK's body, a modelled param or a preset knob
//      included, except a belt-owned key (`BELT_OWNED_BODY_KEYS`), which is DROPPED with
//      `custom_parameters_ignored{key}`; the openrouter transport reads only its modelled keys off extras
//      and drops the rest loudly.
//   2. `transport.includeBody` / `excludeBody` — the endpoint's final word, applied AFTER extras.
//   2b. a sampler the row spells several ways (`features.samplerAliases`): where the user's body set or excluded one
//      spelling, ours on the others are removed, since the server keeps the largest and would outvote theirs.
//   3. the assistant-image re-attachment: both converters drop an assistant `file` part.
//   4. the per-participant `name` (neither converter forwards it).
//   5. the prefill pair (`continue_final_message` + `add_generation_prompt: false`) when the planned turn stamps
//      `continue-final-message` (`plan/turns.ts` decides; the vLLM thinking interlock is a conflict row in
//      `plan/compose.ts`, which turns the template's thinking off through rule 5b).
//   5a. the `prefix-flag` stamp: `prefix: true` on the converted trailing-assistant message with the planned seed
//      beside it as the row's `reasoning_content`; a converter that reshaped the tail gets nothing stamped, and a
//      seed it carried drops with `prefill_reasoning_dropped`.
//   5b-5d. the planned template switches (`enable_thinking`, `preserve_reasoning`) merged into whatever kwargs extras
//      or `includeBody` set, and the planned reasoning-budget field at 0. `plan/reasoning.ts` decides each, and
//      writes no key the user's own body decides.
//   6. `modalities: ["text","image"]` when the funnel resolved `replyImages`.
//   7. the output-cap spelling: `features.outputCapField: "max_completion_tokens"` renames the SDK's `max_tokens`
//      (OpenAI's reasoning models 400 on the old word). Never on the openrouter dialect, which speaks OR's own body.
//   8. the cache-marker spelling (openrouter only): a message-level `cache_control` moves onto the row's last
//      text part. OpenRouter forwards a marker to Anthropic only from a content part and drops a message-level
//      one (measured: gen-1790134941-TdEvy3D9exFNfO6cf830 read only the system block; the content-part A/B,
//      gen-1790135929 vs gen-1790135933, read the history). The provider converter writes assistant and tool
//      rows as strings with a message-level marker, and the history breakpoints land on those rows. A row with
//      no text part (a tool-call row) passes its marker to the nearest earlier row with text.
//   9. the same-role fold (after rule 8, only when the admitted prefix plan preserves block ends at a merging
//      role floor): consecutive plain user or assistant rows become ONE message with one text
//      part per row, each row's marker still on its own last part. SHAPE keeps the stored rows of a run apart on
//      such a wire, so a marked row keeps its bytes and its end when the run grows; this fold keeps the wire
//      alternating without joining their text. It adds and removes no row, so the tail is whatever SHAPE sent.
// Rules 3 to 9 compute their keys after the user's own body (rules 1 and 2) and never over it: a top-level key
// an admitted `extras` entry, `includeBody` or `excludeBody` settled stays as the user set it (a `messages` array
// included, which no row rule rewrites), and so does a `chat_template_kwargs.enable_thinking` the user stated.
// Warnings are collected on a per-call sink the caller folds into the turn's `warning` events (D41).

import type { ImageDetail, ResolvedWarning } from "@orb/contracts/inference";
import { DEFAULT_SAMPLER_KEYS, isBeltOwnedBodyKey, WARNING_CODE } from "@orb/contracts/inference";
import { deepMergeRequestBody } from "@orb/kit/custom-parameters";

import type { ShapeArgs } from "#src/contract/openai-backend.ts";
import type { OutboundMedia, WirePlan } from "#src/contract/v4.ts";
import { userOwnedBodyKeys } from "#src/plan/turns.ts";
import { applyIncludeExclude } from "../wire/openai-body.ts";

const MAX_TOKENS_KEY = "max_tokens";
const MAX_COMPLETION_TOKENS_KEY = "max_completion_tokens";
const CONTINUE_FINAL_MESSAGE_KEY = "continue_final_message";
const ADD_GENERATION_PROMPT_KEY = "add_generation_prompt";
const PREFIX_FLAG_KEY = "prefix";
const PREFILL_REASONING_KEY = "reasoning_content";
const MODALITIES_KEY = "modalities";
const REPLY_MODALITIES = ["text", "image"] as const;
const CHAT_TEMPLATE_KWARGS_KEY = "chat_template_kwargs";
const IMAGE_URL_TYPE = "image_url";
const VIDEO_URL_TYPE = "video_url";
const TEXT_TYPE = "text";
const CACHE_CONTROL_KEY = "cache_control";
const PROMPT_CACHE_BREAKPOINT_KEY = "prompt_cache_breakpoint";
const MESSAGES_KEY = "messages";

/** The keys the `openrouter` transport MODELS off `extras` — everything else is dropped loudly.
 *
 *  EVERY entry here is read, VALIDATED and placed by `openai-compat/chat.ts` (`openRouterExtras`,
 *  `mergePlugins`, `webSearchOptions`, `debugOptions`), which is why none of them is merged from here: the
 *  raw user value would overwrite the validated copy the chat surface already put on the body. The list's
 *  only job is deciding whether a key gets the "ignored" WARNING — and a key this transport DOES send must
 *  not claim it was dropped, or the user gets a `settings_adjusted` notice about a field that rode the wire
 *  perfectly. A new extras door adds its key HERE in the same commit. */
const OPENROUTER_EXTRAS_KEYS = ["provider", "models", "plugins", "web_search_options", "debug", "session_id", "prompt_cache_key"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function mergeExtras(body: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  if (args.extras === null) {
    return body;
  }
  // Collect the admitted keys, then merge through the Layer-2 prototype-pollution defense — a raw spread
  // of user-authored extras is exactly the hole `deepMergeRequestBody` exists to close (its header).
  const admitted: Record<string, unknown> = {};
  const modelled = args.dialect === "openrouter" ? new Set<string>(OPENROUTER_EXTRAS_KEYS) : null;
  for (const [key, value] of Object.entries(args.extras)) {
    if (modelled !== null) {
      // Every modelled key was already read, validated and placed by the chat surface; every other key has
      // no home on this transport. Either way nothing merges from here — see the list's own note.
      if (!modelled.has(key)) {
        args.warnings.push({
          code: "custom_parameters_ignored",
          key,
          message: `extras key "${key}" ignored: the openrouter transport takes only ${[...modelled].join(", ")}`,
        });
      }
      continue;
    }
    if (isBeltOwnedBodyKey(key)) {
      args.warnings.push({ code: "custom_parameters_ignored", key, message: `extras key "${key}" ignored: the wire owns it` });
      continue;
    }
    // The user's own body wins over every computed field, a preset knob included: it merges over the SDK's body.
    admitted[key] = value;
  }
  return deepMergeRequestBody(body, admitted);
}

/** Rule 2b: a sampler spelled several ways, one of which the user's own body settles, keeps only the spellings the
 *  user owns. */
function applySamplerAliasOwnership(body: Record<string, unknown>, args: ShapeArgs, owned: ReadonlySet<string>): Record<string, unknown> {
  const keys: Readonly<Record<string, string>> = { ...DEFAULT_SAMPLER_KEYS, ...args.features.samplerKeys };
  let out = body;
  for (const [knob, aliases] of Object.entries(args.features.samplerAliases ?? {})) {
    const spellings = [keys[knob], ...aliases];
    if (spellings.some((key) => key !== undefined && owned.has(key))) {
      out = Object.fromEntries(Object.entries(out).filter(([key]) => owned.has(key) || !spellings.includes(key)));
    }
  }
  return out;
}

function mediaPart(media: OutboundMedia): Record<string, unknown> {
  return media.kind === "image" ? { type: IMAGE_URL_TYPE, image_url: { url: media.url } } : { type: VIDEO_URL_TYPE, video_url: { url: media.url } };
}

/** The converted row's content as a parts array so media can be appended: a non-empty string becomes one
 *  text part, an array is kept, anything else (null content on a tool-call-only row) starts empty. */
function contentParts(content: unknown): unknown[] {
  if (typeof content === "string") {
    return content.length > 0 ? [{ type: TEXT_TYPE, text: content }] : [];
  }
  return Array.isArray(content) ? content : [];
}

function patchRow(message: unknown, name: string | undefined, media: readonly OutboundMedia[] | undefined): unknown {
  if (!isRecord(message) || (name === undefined && media === undefined)) {
    return message;
  }
  const content = media === undefined ? message["content"] : [...contentParts(message["content"]), ...media.map(mediaPart)];
  return { ...message, content, ...(name !== undefined ? { name } : {}) };
}

/** Rule 3 + 4: walk the converted `messages[]` by the plan's wire index. Guarded on array length — a converter
 *  that ever merged or split a row would misalign every later index, so a mismatch applies NOTHING and warns
 *  rather than stamping a name or a picture on the wrong row. */
function reattachRows(body: Record<string, unknown>, plan: WirePlan, warnings: ResolvedWarning[]): Record<string, unknown> {
  const messages = body[MESSAGES_KEY];
  if (!Array.isArray(messages) || (plan.names.size === 0 && plan.assistantMedia.size === 0)) {
    return body;
  }
  if (messages.length !== plan.rows.length) {
    warnings.push({
      code: "image_edit_dropped",
      message: `assistant media/name re-attachment skipped: the converter emitted ${messages.length} rows for ${plan.rows.length} planned`,
    });
    return body;
  }
  return { ...body, messages: messages.map((message: unknown, index: number) => patchRow(message, plan.names.get(index), plan.assistantMedia.get(index))) };
}

/** Rule 5: the prefill pair the planned turn stamps. The planner already left alone a turn whose own body owns the
 *  messages or either prefill key. */
function applyPrefill(body: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  if (args.plan === null || !args.plan.endsOnAssistant || args.chatBody.stamp.kind !== "continue-final-message") {
    return body;
  }
  return { ...body, [CONTINUE_FINAL_MESSAGE_KEY]: true, [ADD_GENERATION_PROMPT_KEY]: false };
}

/** Rule 5a: DeepSeek's beta-route continue stamps the converted trailing-assistant message with `prefix: true` (the
 *  flag continues mid-word) and the planned seed as that row's `reasoning_content` (measured: the model answers FROM
 *  it and writes no reasoning of its own). A converter that reshaped the tail into a non-assistant row gets nothing
 *  stamped, and the seed drops with `prefill_reasoning_dropped` rather than riding some other row. */
function applyPrefixFlag(body: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  const { stamp } = args.chatBody;
  if (args.plan === null || !args.plan.endsOnAssistant || stamp.kind !== "prefix-flag") {
    return body;
  }
  const messages = body[MESSAGES_KEY];
  const rows = Array.isArray(messages) ? messages : [];
  const last = rows.at(-1);
  if (!isRecord(last) || last["role"] !== "assistant") {
    if (stamp.seed !== undefined) {
      args.warnings.push({
        code: WARNING_CODE.prefillReasoningDropped,
        message: "prefill reasoning dropped: the converted messages do not end on the assistant row the plan stamps",
      });
    }
    return body;
  }
  const stamped: Record<string, unknown> = {
    ...last,
    [PREFIX_FLAG_KEY]: true,
    ...(stamp.seed === undefined ? {} : { [PREFILL_REASONING_KEY]: stamp.seed }),
  };
  return { ...body, [MESSAGES_KEY]: [...rows.slice(0, -1), stamped] };
}

/** Rules 5b-5d: the planned template switches merged into the body's kwargs, beside the user's own (the plan
 *  writes no key their body decides), and the planned budget field sent at 0. */
function applyTemplateSwitches(body: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  const { templateKwargs, budgetOff } = args.chatBody;
  const kwargs = isRecord(body[CHAT_TEMPLATE_KWARGS_KEY]) ? body[CHAT_TEMPLATE_KWARGS_KEY] : {};
  return {
    ...body,
    ...(Object.keys(templateKwargs).length === 0 ? {} : { [CHAT_TEMPLATE_KWARGS_KEY]: { ...kwargs, ...templateKwargs } }),
    ...(budgetOff === undefined ? {} : { [budgetOff]: 0 }),
  };
}

/** Rule 7: the output cap under the word the server takes. The SDK always writes `max_tokens`; a row that
 *  declares `max_completion_tokens` gets it renamed, nothing else is touched. A `max_tokens` the user's own body
 *  set stays; a `max_completion_tokens` it set or excluded is the cap, and the SDK's `max_tokens` is dropped. */
function applyOutputCapSpelling(body: Record<string, unknown>, args: ShapeArgs, owned: ReadonlySet<string>): Record<string, unknown> {
  if (args.dialect === "openrouter" || args.features.outputCapField !== MAX_COMPLETION_TOKENS_KEY || !(MAX_TOKENS_KEY in body) || owned.has(MAX_TOKENS_KEY)) {
    return body;
  }
  const { [MAX_TOKENS_KEY]: cap, ...rest } = body;
  return owned.has(MAX_COMPLETION_TOKENS_KEY) ? rest : { ...rest, [MAX_COMPLETION_TOKENS_KEY]: cap };
}

function isTextPart(part: unknown): part is Record<string, unknown> {
  return isRecord(part) && part["type"] === TEXT_TYPE;
}

function applyPlannedCacheMarkers(body: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  const messages = body[MESSAGES_KEY];
  if (args.dialect === "openrouter" || args.cacheMarkers === undefined || args.cacheMarkers.size === 0 || !Array.isArray(messages)) {
    return body;
  }
  if (messages.length !== args.plan?.rows.length) {
    args.warnings.push({ code: "sdk_unsupported_setting", message: "Prompt cache markers were not sent: the adapter changed the planned message boundaries" });
    return body;
  }
  return {
    ...body,
    messages: messages.map((message: unknown, index) => {
      const marker = args.cacheMarkers?.get(index)?.["cacheControl"];
      if (!isRecord(message) || marker === undefined) {
        return message;
      }
      return { ...message, [CACHE_CONTROL_KEY]: marker };
    }),
  };
}

function translateCacheMarkers(body: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  if (args.cacheFormat !== "openai-breakpoint" || !Array.isArray(body[MESSAGES_KEY])) {
    return body;
  }
  return {
    ...body,
    messages: body[MESSAGES_KEY].map((message: unknown) => {
      if (!(isRecord(message) && Array.isArray(message["content"]))) {
        return message;
      }
      return {
        ...message,
        content: message["content"].map((part: unknown) => {
          if (!isTextPart(part) || part[CACHE_CONTROL_KEY] === undefined) {
            return part;
          }
          const { [CACHE_CONTROL_KEY]: _translated, ...text } = part;
          return { ...text, [PROMPT_CACHE_BREAKPOINT_KEY]: { mode: "explicit" } };
        }),
      };
    }),
  };
}

/** Rule 8, walked from the end. A message-level marker moves onto its row's last text part. A row with no text
 *  (an assistant tool-call row, `content: null`) cannot hold one — an empty text block with `cache_control` is
 *  refused — so its marker moves to the nearest EARLIER row with text: a shorter prefix of the same history,
 *  still a valid cache entry (measured: gen-1790145899-YEYx8CfmJdExgPTOB9u4 dropped, gen-1790145901-ZwS0tawK8pqSw284khqj
 *  forwarded). A row that already carries a part marker absorbs a moved one; two never stack. */
function applyCacheMarkerSpelling(body: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  const messages = body[MESSAGES_KEY];
  if ((args.dialect !== "openrouter" && args.cacheFormat === undefined) || !Array.isArray(messages)) {
    return body;
  }
  const out: unknown[] = [...messages];
  let pending: unknown;
  for (let i = out.length - 1; i >= 0; i -= 1) {
    const message = out[i];
    if (!isRecord(message)) {
      continue;
    }
    const { [CACHE_CONTROL_KEY]: own, ...rest } = message;
    const marker = own ?? pending;
    if (marker === undefined) {
      continue;
    }
    const parts = contentParts(message["content"]);
    const last = parts.findLastIndex(isTextPart);
    if (last === -1) {
      out[i] = rest;
      pending = marker;
      continue;
    }
    pending = undefined;
    const marked = parts.some((part) => isTextPart(part) && part[CACHE_CONTROL_KEY] !== undefined);
    out[i] = marked
      ? { ...rest, content: parts }
      : { ...rest, content: parts.map((part, index) => (index === last && isTextPart(part) ? { ...part, [CACHE_CONTROL_KEY]: marker } : part)) };
  }
  return { ...body, messages: out };
}

const FOLDABLE_ROLES: ReadonlySet<unknown> = new Set(["user", "assistant"]);
const PLAIN_ROW_KEYS: ReadonlySet<string> = new Set(["role", "content"]);

// A row that carries anything beside its role and text (a `name`, tool calls, replayed reasoning, a tool id)
// keeps its own message: folding would merge fields that belong to one row onto the whole run. The
// openai-compatible converter spells an absent field as an `undefined` key, which is not a field.
function isPlainTurn(message: unknown): message is Record<string, unknown> {
  return (
    isRecord(message) && FOLDABLE_ROLES.has(message["role"]) && Object.entries(message).every(([key, value]) => value === undefined || PLAIN_ROW_KEYS.has(key))
  );
}

/** Rule 9: fold consecutive plain same-role rows into one message of parts, one text part per row. */
function applySameRoleFold(body: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  const messages = body[MESSAGES_KEY];
  if (!(args.foldSameRole && Array.isArray(messages))) {
    return body;
  }
  const out: unknown[] = [];
  for (const message of messages) {
    const previous = out.at(-1);
    if (isPlainTurn(message) && isPlainTurn(previous) && previous["role"] === message["role"]) {
      out[out.length - 1] = { ...previous, content: [...contentParts(previous["content"]), ...contentParts(message["content"])] };
      continue;
    }
    out.push(message);
  }
  return out.length === messages.length ? body : { ...body, messages: out };
}

/** The two row-body rules that carry on EVERY OpenAI-shaped route: the admitted `extras` merge and the
 *  endpoint's final word through `includeBody`/`excludeBody`. The chat shaper layers its chat-body rules
 *  (rows, prefill, cache markers) on top of these two; the `/responses` route runs THESE and only these —
 *  its body shape belongs to the SDK, and a chat-shaped rule would corrupt it. */
export function applyRowExtras(raw: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  return applyIncludeExclude(mergeExtras(raw, args), args.transport?.includeBody ?? null, args.transport?.excludeBody ?? null);
}

/** The whole shaper, in rule order. Pure: returns a new object, never mutates the SDK's argument. */
export function shapeOutboundBody(raw: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  const owned = userOwnedBodyKeys(args);
  let body = mergeExtras(raw, args);
  body = applyIncludeExclude(body, args.transport?.includeBody ?? null, args.transport?.excludeBody ?? null);
  body = applySamplerAliasOwnership(body, args, owned);
  const rowsOwned = owned.has(MESSAGES_KEY);
  if (args.plan !== null && !rowsOwned) {
    body = reattachRows(body, args.plan, args.warnings);
  }
  if (!rowsOwned) {
    body = applyImageDetail(body, args.imageDetail);
  }
  body = applyTemplateSwitches(applyPrefixFlag(applyPrefill(body, args), args), args);
  if (args.replyImages && !owned.has(MODALITIES_KEY)) {
    body = { ...body, [MODALITIES_KEY]: [...REPLY_MODALITIES] };
  }
  body = applyOutputCapSpelling(body, args, owned);
  return rowsOwned ? body : applySameRoleFold(translateCacheMarkers(applyCacheMarkerSpelling(applyPlannedCacheMarkers(body, args), args), args), args);
}

function applyImageDetail(body: Record<string, unknown>, detail: ImageDetail | undefined): Record<string, unknown> {
  const messages = body[MESSAGES_KEY];
  if (detail === undefined || !Array.isArray(messages)) {
    return body;
  }
  return {
    ...body,
    messages: messages.map((message: unknown) => {
      if (!(isRecord(message) && Array.isArray(message["content"]))) {
        return message;
      }
      return {
        ...message,
        content: message["content"].map((part: unknown) =>
          isRecord(part) && part["type"] === IMAGE_URL_TYPE && isRecord(part[IMAGE_URL_TYPE])
            ? { ...part, [IMAGE_URL_TYPE]: { ...part[IMAGE_URL_TYPE], detail } }
            : part,
        ),
      };
    }),
  };
}

export type { ShapeArgs } from "#src/contract/openai-backend.ts";
