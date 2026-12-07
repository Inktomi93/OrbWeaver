// The OUTBOUND-BODY shaper — the one place the converted wire object is edited after every SDK write and
// before serialisation. Applied through `transformRequestBody` on the compatible package's chat and image models, and
// inside `wrapFetch` where no such hook runs (the openai chat model, `/responses`, embeddings and a task's own POST);
// the RULES are identical, only the hook differs:
//   1. `extras` merge, USER WINS (D311): every key merges over the SDK's body, a modelled param or a preset knob
//      included, except a belt-owned key (`BELT_OWNED_BODY_KEYS`), which is DROPPED with
//      `custom_parameters_ignored{key}`.
//   2. `transport.includeBody` / `excludeBody` — the endpoint's final word, applied AFTER extras.
//   2b. a sampler the row spells several ways (`features.samplerAliases`): where the user's body set or excluded one
//      spelling, ours on the others are removed, since the server keeps the largest and would outvote theirs.
//   3. the assistant-media re-attachment (a picture, motion, a recording, a PDF or a text file, each in its own part
//      kind): both converters drop an assistant `file` part.
//   3b. a document upload's file id flat on a chat `file` part, where the row states `documentUpload`.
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
//      (OpenAI's reasoning models 400 on the old word).
//   8. the cache-marker spelling (a route with a prompt-cache format): a message-level `cache_control` moves onto the row's last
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
import { SAMPLER_KNOBS, WARNING_CODE } from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import type { OutboundMedia } from "#contract";
import { ProviderError } from "#contract";
import { PDF_MEDIA_TYPE } from "#src/contract/chat.ts";
import { assertNever } from "#src/contract/errors.ts";
import type { ShapeArgs } from "#src/contract/openai-backend.ts";
import type { WirePlan } from "#src/contract/v4.ts";
import { CHAT_BODY_KEY, DATA_URL_RE } from "#src/contract/wire-vocabulary.ts";
import { samplerKeysOf } from "#src/plan/sampling.ts";
import { userOwnedBodyKeys } from "#src/plan/turns.ts";
import { applyIncludeExclude } from "../wire/openai-body.ts";
import { mergeUserBody } from "../wire/user-body.ts";

const MAX_TOKENS_KEY = "max_tokens";
const MAX_COMPLETION_TOKENS_KEY = "max_completion_tokens";
const PREFIX_FLAG_KEY = "prefix";
const PREFILL_REASONING_KEY = "reasoning_content";
const MODALITIES_KEY = "modalities";
const REPLY_MODALITIES = ["text", "image"] as const;
const IMAGE_URL_TYPE = "image_url";
const VIDEO_URL_TYPE = "video_url";
const INPUT_AUDIO_TYPE = "input_audio";
const FILE_TYPE = "file";
const PDF_FILENAME = "document.pdf";
/** The recordings the compatible converter spells as `input_audio`, by media type. */
const AUDIO_FORMATS: Readonly<Record<string, string>> = { "audio/wav": "wav", "audio/mp3": "mp3", "audio/mpeg": "mp3" };
const TEXT_TYPE = "text";
const CACHE_CONTROL_KEY = "cache_control";
const PROMPT_CACHE_BREAKPOINT_KEY = "prompt_cache_breakpoint";
/** The compatible SDK models none of the user's keys under names of its own. */
const NOTHING_PLACED: readonly string[] = [];

/** Rule 2b: a sampler spelled several ways, one of which the user's own body settles, keeps only the spellings the
 *  user owns. */
function applySamplerAliasOwnership(body: Record<string, unknown>, args: ShapeArgs, owned: ReadonlySet<string>): Record<string, unknown> {
  let out = body;
  for (const knob of SAMPLER_KNOBS) {
    if (args.features.samplerAliases?.[knob] === undefined) {
      continue;
    }
    const spellings = samplerKeysOf(args.features, knob);
    if (spellings.some((key) => owned.has(key))) {
      out = Object.fromEntries(Object.entries(out).filter(([key]) => owned.has(key) || !spellings.includes(key)));
    }
  }
  return out;
}

/** The base64 payload and media type of a media's data URL. A recording, a PDF and a text file ride as bytes, as the
 *  compatible converter spells them for a user row, so a URL reference has no spelling on this wire. */
function dataOf(media: OutboundMedia): { readonly mime: string; readonly data: string } {
  const groups = DATA_URL_RE.exec(media.url)?.groups;
  if (groups?.["mime"] === undefined || groups["data"] === undefined) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `A prior reply's ${media.kind} part rides this wire only as inline data, not a URL`,
    });
  }
  return { mime: groups["mime"].toLowerCase(), data: groups["data"] };
}

/** A prior reply's media as the part its kind has on this wire: both converters drop an assistant `file` part, so
 *  `reattachRows` spells it here the way the compatible converter spells the same attachment on a user row. */
function mediaPart(media: OutboundMedia): Record<string, unknown> {
  switch (media.kind) {
    case "image":
      return { type: IMAGE_URL_TYPE, image_url: { url: media.url } };
    case "video":
      return { type: VIDEO_URL_TYPE, video_url: { url: media.url } };
    case "audio": {
      const { mime, data } = dataOf(media);
      const format = AUDIO_FORMATS[mime];
      if (format === undefined) {
        throw new ProviderError({ kind: "invalid", retryable: false, message: `A prior reply's ${mime} recording has no spelling on this wire` });
      }
      return { type: INPUT_AUDIO_TYPE, input_audio: { data, format } };
    }
    case "file": {
      const { mime, data } = dataOf(media);
      return mime === PDF_MEDIA_TYPE
        ? { type: FILE_TYPE, file: { filename: PDF_FILENAME, file_data: media.url } }
        : { type: TEXT_TYPE, text: Buffer.from(data, "base64").toString("utf8") };
    }
    default:
      return assertNever(media, "mediaPart");
  }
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
  if (!isPlainObject(message) || (name === undefined && media === undefined)) {
    return message;
  }
  const content = media === undefined ? message["content"] : [...contentParts(message["content"]), ...media.map(mediaPart)];
  return { ...message, content, ...(name !== undefined ? { name } : {}) };
}

/** Rule 3 + 4: walk the converted `messages[]` by the plan's wire index. Guarded on array length — a converter
 *  that ever merged or split a row would misalign every later index, so a mismatch applies NOTHING and warns
 *  rather than stamping a name or a picture on the wrong row. */
function reattachRows(body: Record<string, unknown>, plan: WirePlan, warnings: ResolvedWarning[]): Record<string, unknown> {
  const messages = body[CHAT_BODY_KEY.messages];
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
  return { ...body, [CHAT_BODY_KEY.continueFinalMessage]: true, [CHAT_BODY_KEY.addGenerationPrompt]: false };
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
  const messages = body[CHAT_BODY_KEY.messages];
  const rows = Array.isArray(messages) ? messages : [];
  const last = rows.at(-1);
  if (!isPlainObject(last) || last["role"] !== "assistant") {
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
  return { ...body, [CHAT_BODY_KEY.messages]: [...rows.slice(0, -1), stamped] };
}

/** Rules 5b-5d: the planned template switches merged into the body's kwargs, beside the user's own (the plan
 *  writes no key their body decides), and the planned budget field sent at 0. */
function applyTemplateSwitches(body: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  const { templateKwargs, budgetOff } = args.chatBody;
  const stated = body[CHAT_BODY_KEY.chatTemplateKwargs];
  const kwargs = isPlainObject(stated) ? stated : {};
  return {
    ...body,
    ...(Object.keys(templateKwargs).length === 0 ? {} : { [CHAT_BODY_KEY.chatTemplateKwargs]: { ...kwargs, ...templateKwargs } }),
    ...(budgetOff === undefined ? {} : { [budgetOff]: 0 }),
  };
}

/** Rule 7: the output cap under the word the server takes. The SDK always writes `max_tokens`; a row that
 *  declares `max_completion_tokens` gets it renamed, nothing else is touched. A `max_tokens` the user's own body
 *  set stays; a `max_completion_tokens` it set or excluded is the cap, and the SDK's `max_tokens` is dropped. */
function applyOutputCapSpelling(body: Record<string, unknown>, args: ShapeArgs, owned: ReadonlySet<string>): Record<string, unknown> {
  if (args.features.outputCapField !== MAX_COMPLETION_TOKENS_KEY || !(MAX_TOKENS_KEY in body) || owned.has(MAX_TOKENS_KEY)) {
    return body;
  }
  const { [MAX_TOKENS_KEY]: cap, ...rest } = body;
  return owned.has(MAX_COMPLETION_TOKENS_KEY) ? rest : { ...rest, [MAX_COMPLETION_TOKENS_KEY]: cap };
}

function isTextPart(part: unknown): part is Record<string, unknown> {
  return isPlainObject(part) && part["type"] === TEXT_TYPE;
}

function applyPlannedCacheMarkers(body: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  const messages = body[CHAT_BODY_KEY.messages];
  if (args.cacheMarkers === undefined || args.cacheMarkers.size === 0 || !Array.isArray(messages)) {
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
      if (!isPlainObject(message) || marker === undefined) {
        return message;
      }
      return { ...message, [CACHE_CONTROL_KEY]: marker };
    }),
  };
}

function translateCacheMarkers(body: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  const messages = body[CHAT_BODY_KEY.messages];
  if (args.cacheFormat !== "openai-breakpoint" || !Array.isArray(messages)) {
    return body;
  }
  return {
    ...body,
    [CHAT_BODY_KEY.messages]: messages.map((message: unknown) => {
      if (!(isPlainObject(message) && Array.isArray(message["content"]))) {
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
  const messages = body[CHAT_BODY_KEY.messages];
  if (args.cacheFormat === undefined || !Array.isArray(messages)) {
    return body;
  }
  const out: unknown[] = [...messages];
  let pending: unknown;
  for (let i = out.length - 1; i >= 0; i -= 1) {
    const message = out[i];
    if (!isPlainObject(message)) {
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
    isPlainObject(message) &&
    FOLDABLE_ROLES.has(message["role"]) &&
    Object.entries(message).every(([key, value]) => value === undefined || PLAIN_ROW_KEYS.has(key))
  );
}

/** Rule 9: fold consecutive plain same-role rows into one message of parts, one text part per row. */
function applySameRoleFold(body: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  const messages = body[CHAT_BODY_KEY.messages];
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
  return applyIncludeExclude(
    mergeUserBody(raw, args.extras, NOTHING_PLACED, args.warnings),
    args.transport?.includeBody ?? null,
    args.transport?.excludeBody ?? null,
  );
}

/** The top-level body keys the user's own body settles: every `extras`, `includeBody` and `excludeBody` key, as
 *  {@link shapeOutboundBody} merges them. A computed field never lands over one of these. */
export function ownedBodyKeysOf(owner: Pick<ShapeArgs, "transport" | "extras" | "features">): ReadonlySet<string> {
  return userOwnedBodyKeys(owner);
}

/** The whole shaper, in rule order. Pure: returns a new object, never mutates the SDK's argument. */
export function shapeOutboundBody(raw: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  const owned = ownedBodyKeysOf(args);
  let body = mergeUserBody(raw, args.extras, NOTHING_PLACED, args.warnings);
  body = applyIncludeExclude(body, args.transport?.includeBody ?? null, args.transport?.excludeBody ?? null);
  body = applySamplerAliasOwnership(body, args, owned);
  const rowsOwned = owned.has(CHAT_BODY_KEY.messages);
  if (args.plan !== null && !rowsOwned) {
    body = reattachRows(body, args.plan, args.warnings);
  }
  if (!rowsOwned) {
    body = applyFlatFileIds(applyImageDetail(body, args.imageDetail), args);
  }
  body = applyTemplateSwitches(applyPrefixFlag(applyPrefill(body, args), args), args);
  if (args.replyImages && !owned.has(MODALITIES_KEY)) {
    body = { ...body, [MODALITIES_KEY]: [...REPLY_MODALITIES] };
  }
  body = applyOutputCapSpelling(body, args, owned);
  return rowsOwned ? body : applySameRoleFold(translateCacheMarkers(applyCacheMarkerSpelling(applyPlannedCacheMarkers(body, args), args), args), args);
}

const FILE_PART_TYPE = "file";
const FILE_ID_KEY = "file_id";

// Rule 3b: a server that reads a document by its upload's id (`features.documentUpload`) takes the id flat on a chat
// `file` part, where the converter nests it under `file` as OpenAI does.
function applyFlatFileIds(body: Record<string, unknown>, args: ShapeArgs): Record<string, unknown> {
  const messages = body[CHAT_BODY_KEY.messages];
  if (args.features.documentUpload === undefined || !Array.isArray(messages)) {
    return body;
  }
  return {
    ...body,
    messages: messages.map((message: unknown) => {
      if (!(isPlainObject(message) && Array.isArray(message["content"]))) {
        return message;
      }
      return {
        ...message,
        content: message["content"].map((part: unknown) => {
          if (!(isPlainObject(part) && part["type"] === FILE_PART_TYPE && isPlainObject(part[FILE_PART_TYPE]))) {
            return part;
          }
          const { [FILE_PART_TYPE]: nested, ...rest } = part;
          const fileId = nested[FILE_ID_KEY];
          return typeof fileId === "string" ? { ...rest, [FILE_ID_KEY]: fileId } : part;
        }),
      };
    }),
  };
}

function applyImageDetail(body: Record<string, unknown>, detail: ImageDetail | undefined): Record<string, unknown> {
  const messages = body[CHAT_BODY_KEY.messages];
  if (detail === undefined || !Array.isArray(messages)) {
    return body;
  }
  return {
    ...body,
    messages: messages.map((message: unknown) => {
      if (!(isPlainObject(message) && Array.isArray(message["content"]))) {
        return message;
      }
      return {
        ...message,
        content: message["content"].map((part: unknown) =>
          isPlainObject(part) && part["type"] === IMAGE_URL_TYPE && isPlainObject(part[IMAGE_URL_TYPE])
            ? { ...part, [IMAGE_URL_TYPE]: { ...part[IMAGE_URL_TYPE], detail } }
            : part,
        ),
      };
    }),
  };
}
