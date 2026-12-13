// The chat-warning notification mapper — the ONE testable home for the `ChatWarningCode` → user-facing
// copy decision (the `turnAbortNotice` precedent). A `warning` bus event is a domain HONEST-DEGRADE
// signal: the turn (or image) still produced a result, but something the user asked for was dropped
// (a non-vision model ate an image, a no-ControlNet family ignored the pose, memory failed to build).
// The doctrine forbids a silent no-op, so every warning surfaces — this maps each code to plain,
// honest copy stating WHAT was dropped and (where it matters) that the rest still went through.
//
// TITLE + DESCRIPTION, never one sentence (side-eye INFRA-WARN-DEAF P1-3). As a single string these ran
// to three wrapped lines of bold that nobody scans. The TITLE is the fact — what was dropped, readable
// in under a second; the DESCRIPTION is the why and the reassurance. `notify.warn` renders the split.
//
// A TITLE CARRIES ITS OWN FACT, a figure or a cause, and no two fixed titles are alike: a grouped turn notice lists titles
// alone, so a fact that lives only in a description is lost the one time a set is said. `tests/client/features/chat/lib/warning-notice.test.ts`
// refuses a shared title and a grouped line that drops a fact.
//
// COPY RULE — name things the way the UI names them. The user has never seen the words "direct", "BYOK"
// or "custom-BYO": the labels they can actually read are the connection ones in
// `features/connections/lib/connections-model.ts` ("OpenRouter", "Custom OpenAI-compatible"). A notice
// that names a concept absent from every screen cannot be acted on.
//
// One home, pure: `data/` may not import `features/`, so the bus reducer takes an injected `onWarning`
// callback and the code→copy decision is wired HERE in the feature (mirroring `onTurnAbort`). This
// mapper stays PURE COPY — the one notice that offers a next step gets its action attached by the
// caller (`chat-content.tsx`), because navigation is a feature capability and copy is not.
//
// EXHAUSTIVE by construction (§5.5): the `switch` ends in `assertNever`, so a newly-added
// `CHAT_WARNING_CODES` member fails `tsc` until it is given copy — a new degrade can never ship
// user-silent. (A snake_case-keyed `Record` would trip `useNamingConvention`; the exhaustive switch is
// the sibling `turnAbortNotice` shape and carries the same tsc guarantee.)

import type {
  ChatImageFeatureDroppedWarning,
  ChatOwnServerFeaturesIgnoredWarning,
  ChatRegexNotAppliedWarning,
  ChatSettingsAdjustedWarning,
  ChatWarning,
  PlainChatWarningCode,
} from "@orb/contracts/chat";
import type { ImageDropField, OwnServerFeature } from "@orb/contracts/inference";
import { IMAGE_DROP_FIELDS, OWN_SERVER_FEATURES, WARNING_CODE } from "@orb/contracts/inference";
import type { NoticeReader, NotifyNotice } from "#lib";
import {
  ANTISLOP_NAME,
  BUG_REPORT_NAME,
  HOST_READER,
  INJECTIONS_LABEL,
  OWN_SERVER_OPTIONS_LABEL,
  PHRASE_BAN_NAME,
  partialDropOf,
  SAMPLER_ENVELOPE_NAME,
  sentClause,
  settingsAdjustedNotice,
} from "#lib";
import { regexNotAppliedDescription, regexNotAppliedTitle } from "./regex-stop-copy.ts";

/** The user-visible notice for a chat `warning` — honest, plain-language copy voiced like the
 *  other transient chat notices (`TURN_STALE_ABORT_COPY`). Total over `ChatWarningCode`: every degrade
 *  is surfaced (unlike `turnAbortNotice`, no code is silenced — a `warning` is always something the
 *  user asked for that didn't happen).
 *
 *  It takes the whole PAYLOAD rather than the code because `settings_adjusted` is one code over ten
 *  provider-degradation classes: the class, the dropped knob, and the value the provider actually
 *  used are the notice, and none of them can be recovered from the code. `reader` says whether the host reads it, and
 *  names the host's word lists a skipped ban can point at. */
export function warningNotice(warning: ChatWarning, reader: NoticeReader = HOST_READER): NotifyNotice {
  // THE CARRIER LEAVES FIRST, and the split is not stylistic: biome's type service does not narrow a
  // property read on a DISCRIMINATED UNION, so a single switch over `warning.code` has every arm flagged
  // `noUnnecessaryConditions` (off in `tooling/src/biome-config/policy.config.ts`) "unreachable" while tsc is fine (the same family as a
  // cross-module tuple union). Handing the plain switch a plain union keeps it legible to both checkers,
  // and it is also the honest shape — one of these notices is written from a payload, the rest from a code.
  if (warning.code === "settings_adjusted") {
    return settingsAdjustedNotice(warning, reader);
  }
  if (warning.code === WARNING_CODE.imageFeatureDropped) {
    return imageFeatureDroppedNotice(warning);
  }
  if (warning.code === WARNING_CODE.ownServerFeaturesIgnored) {
    return ownServerFeaturesNotice(warning);
  }
  if (warning.code === "regex_not_applied_overflow") {
    return regexNotAppliedNotice([], warning.count);
  }
  return warning.code === "regex_script_not_applied"
    ? regexNotAppliedNotice([{ name: null, cause: warning.cause, pass: warning.pass }])
    : plainNotice(warning.code);
}

/** What the notice calls each image setting a connection can lack a channel for. Total over the drop fields, so a new one
 *  fails `tsc` until it has a name. */
const IMAGE_DROP_NAMES: Readonly<Record<ImageDropField, string>> = { aspectRatio: "aspect ratio", seed: "seed" };

/** One picture's dropped settings, by name and the value it asked for each. A picture the chat turn's own runner reports
 *  carries no field (the runner spells the value as text only), and reads as the generic notice. */
function imageFeatureDroppedNotice(warning: ChatImageFeatureDroppedWarning): NotifyNotice {
  const dropped = IMAGE_DROP_FIELDS.flatMap((field) => {
    const asked = warning[field];
    return asked === undefined ? [] : [{ name: IMAGE_DROP_NAMES[field], asked: String(asked) }];
  });
  if (dropped.length === 0) {
    return {
      description: "This connection has no setting for the picture's shape or seed, so the one you asked for wasn't used.",
      title: "An image setting was ignored",
    };
  }
  const names = dropped.map(({ name }) => name).join(" and ");
  const askedFor = dropped.map(({ name, asked }) => `${name} ${asked}`).join(" and ");
  const noSetting = `This connection has no setting for the picture's ${names}, so it was made without ${dropped.length === 1 ? "it" : "them"}.`;
  // One setting keeps its value in a title that fits a line. Two would wrap it, so the title names them and the description carries the values.
  return dropped.length === 1
    ? { description: noSetting, title: `Your ${askedFor} wasn't used` }
    : { description: `You asked for ${askedFor}. ${noSetting}`, title: `${sentenceCase(names)} weren't used` };
}

/** What the notice calls each own-server feature: the name its row in the connection's Advanced settings carries. Total
 *  over the features, so a new one fails `tsc` until it has a name. */
const OWN_SERVER_FEATURE_NAMES: Readonly<Record<OwnServerFeature, string>> = {
  samplerEnvelope: SAMPLER_ENVELOPE_NAME,
  antislop: ANTISLOP_NAME,
  phraseBan: PHRASE_BAN_NAME,
};

/** The own-server features a paid connection dropped, each by its row's name, so the user turns off only what they set. */
function ownServerFeaturesNotice(warning: ChatOwnServerFeaturesIgnoredWarning): NotifyNotice {
  const dropped = OWN_SERVER_FEATURES.filter((feature) => warning.features.includes(feature)).map((feature) => `the ${OWN_SERVER_FEATURE_NAMES[feature]}`);
  const one = dropped.length === 1;
  return {
    description: `This connection is a paid service, so ${dropped.join(" and ")} ${one ? "wasn't" : "weren't"} sent. Turn ${one ? "it" : "them"} off under ${OWN_SERVER_OPTIONS_LABEL} in the connection's Advanced settings.`,
    title: one ? "Your own-server option wasn't used" : "Your own-server options weren't used",
  };
}

function sentenceCase(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** The label of the door a dropped-setting notice offers: the preset editor's Params view. */
export const OPEN_PARAMS_NAME = "Open Params";

/** The label of the door the host's tools-on prefill notice offers when the prefill is a preset section: the preset
 *  editor's Prompt view, where the section's row marks it. */
export const OPEN_PROMPT_NAME = "Open Prompt";

/** The label of the door the host's tools-on prefill notice offers when the prefill is one of the chat's own injections. */
export const OPEN_INJECTIONS_NAME = `Open ${INJECTIONS_LABEL}`;

/** The label of the door a dropped own-server option's notice offers the host: the connection's own-server options. */
export const OPEN_OWN_SERVER_OPTIONS_NAME = `Open ${OWN_SERVER_OPTIONS_LABEL}`;

/** The id the room's one notice for skipped regex scripts carries, so each new report updates it in place. */
const REGEX_NOT_APPLIED_NOTICE_ID = "regex-scripts-not-applied";

/** The room's one notice for every host script a server pass skipped this session, newest last. A name is the
 *  host's own library's, or `null` for an id the library no longer holds. `more` counts the scripts a turn reported
 *  past its per-turn cap, which arrive as a count with no ids. Host-only by delivery: a member never receives the
 *  event. */
export function regexNotAppliedNotice(
  skipped: readonly (Pick<ChatRegexNotAppliedWarning, "cause" | "pass"> & { readonly name: string | null })[],
  more = 0,
): NotifyNotice {
  const latest = skipped.at(-1);
  return {
    id: REGEX_NOT_APPLIED_NOTICE_ID,
    title: regexNotAppliedTitle(skipped.length + more),
    description: regexNotAppliedDescription(latest, skipped.length + more, more),
  };
}

/** A listed phrase Orbweaver's own ban kept after its retries ran out: the ban ran, so it is never a dropped setting. */
export function isKeptPhrase(warning: ChatWarning): boolean {
  return warning.code === "settings_adjusted" && (warning.cause === "kept-after-retries" || warning.cause === "reply-out-of-retries");
}

/** A turn's drops as ONE notice (`turn-warning-cadence.ts`): a single drop keeps its own notice, and several
 *  share a title that counts them while the description lists each drop's own title and why. A list setting that
 *  partly rode counts apart from the settings that did not, and its line keeps how many were sent: it is not a thing
 *  the reply dropped. A phrase the ban kept counts apart too, as a kept phrase. */
export function turnDropsNotice(warnings: readonly ChatWarning[], reader: NoticeReader = HOST_READER): NotifyNotice {
  const [only] = warnings;
  if (warnings.length === 1 && only !== undefined) {
    return warningNotice(only, reader);
  }
  const partials = warnings.filter(isPartialDrop).length;
  const clamps = warnings.filter(isClamp).length;
  const kept = warnings.filter(isKeptPhrase).length;
  const whole = warnings.length - partials - clamps - kept;
  // The first clause counts settings; each later one counts the others, so the title never repeats the noun.
  const counted = (count: number, first: boolean): string => (first ? settingsCount(count) : othersCount(count));
  const dropped = whole === 0 ? [] : [`dropped ${settingsCount(whole)}`];
  const part = partials === 0 ? [] : [`used part of ${counted(partials, whole === 0)}`];
  const changed = clamps === 0 ? [] : [`changed ${counted(clamps, whole + partials === 0)}`];
  const keptPhrases = kept === 0 ? [] : [`kept ${kept === 1 ? "1 listed phrase" : `${String(kept)} listed phrases`}`];
  const clauses = [...dropped, ...part, ...changed, ...keptPhrases];
  const last = clauses.pop();
  return {
    title: `This reply ${clauses.length === 0 ? "" : `${clauses.join(", ")} and `}${last ?? ""}`,
    description: warnings.map((warning) => groupLine(warning, reader)).join(" "),
  };
}

function settingsCount(count: number): string {
  return count === 1 ? "1 setting" : `${String(count)} settings`;
}

function othersCount(count: number): string {
  return count === 1 ? "1 other" : `${String(count)} others`;
}

/** One drop's line in a grouped description: its title, which carries its own fact or cause, and for a partial drop how
 *  many were sent. Each drop's full reason stays in its own notice: the toast viewport is capped at
 *  `--dimension-shell-notice-cap`, and on a 1280x800 desktop two titles with even one reason sentence each outgrow it, so
 *  the sticky door lands over the text. */
function groupLine(warning: ChatWarning, reader: NoticeReader): string {
  const { title } = warningNotice(warning, reader);
  const partial = warning.code === "settings_adjusted" ? partialDropOf(warning) : undefined;
  return partial === undefined ? `${title}.` : `${title}. ${sentClause(partial.sent)}`;
}

/** The classes that ran the setting at another value: the reply did not run without it. */
const CLAMP_ADJUSTMENTS: readonly ChatSettingsAdjustedWarning["adjustment"][] = [
  "sampling_knob_clamped",
  "reasoning_budget_clamped",
  "context_window_clamped",
  "reasoning_mandatory_clamp",
  "effort_clamped",
];

function isClamp(warning: ChatWarning): boolean {
  return warning.code === "settings_adjusted" && CLAMP_ADJUSTMENTS.includes(warning.adjustment);
}

function isPartialDrop(warning: ChatWarning): boolean {
  return warning.code === "settings_adjusted" && partialDropOf(warning) !== undefined;
}

/** The outcomes whose notice is fully determined by the code — every `PLAIN_CHAT_WARNING_CODES` member. */
function plainNotice(code: PlainChatWarningCode): NotifyNotice {
  switch (code) {
    case "image_dropped":
      return { description: "This model can't see images, so it was left out of the turn.", title: "Your image was ignored" };
    case "video_dropped":
      return { description: "This model can't watch videos, so it was left out of the turn.", title: "Your video was ignored" };
    case "audio_dropped":
      return { description: "This model can't listen to audio, so it was left out of the turn.", title: "Your recording was ignored" };
    case "file_dropped":
      return { description: "This model can't read files, so it was left out of the turn.", title: "Your file was ignored" };
    case "prior_reply_media_dropped":
      return {
        description: "This connection can't carry a picture or recording back inside an earlier reply, so the model read that reply as text only.",
        title: "An earlier reply's media wasn't sent",
      };
    case WARNING_CODE.documentNeedsKey:
      return {
        description: "This model reads a document only after uploading it, and an upload needs a saved key. Add a key to this connection and send it again.",
        title: "Your document was left out",
      };
    case "attachment_too_large":
      return {
        description: "It's too long for this model's context window, so it was left out of the turn. Shorten it or use a model with a larger window.",
        title: "Your attachment was too long",
      };
    case "tools_unsupported":
      return { description: "This model doesn't support them, so the reply came back without any tool use.", title: "Tools were turned off for this reply" };
    case "memory_build_failed":
      return { description: "Your reply is unaffected. Only the long-term memory index missed this turn.", title: "Long-term memory couldn't update" };
    case "memory_rerank_unavailable":
      return { description: "Using vector recall for this turn instead. Your reply will continue.", title: "Memory reranking was unavailable" };
    case "databank_rerank_unavailable":
      return {
        description: "Your documents came back in search order for this turn instead. Your reply will continue.",
        title: "Document reranking was unavailable",
      };
    // Names the REPAIR, not the internals: "index" and "vector space" are words no screen shows, and the two
    // causes (mid-move, or no embedder bound) both end at the same place — Connections.
    case "retrieval_index_unavailable":
      return {
        description: "Your reply went through without recalled memory or attached documents. Check your embedding connection in Connections.",
        title: "Your library couldn't be searched",
      };
    case "prompt_transform_skipped":
      return { description: "It errored or ran too long, so your message was sent unchanged.", title: "A prompt rule was skipped" };
    case WARNING_CODE.imageEditDropped:
      return { description: "This model can't edit images, so the picture was generated without your reference.", title: "Your reference image was ignored" };
    case WARNING_CODE.imageCountDropped:
      return { description: "This connection makes one image per request, so only one was made.", title: "Fewer images were made than asked for" };
    case WARNING_CODE.imageSizeDropped:
      return { description: "This connection chooses its own image size, so the requested size wasn't used.", title: "The image size was ignored" };
    case "compaction_failed":
      return { description: "Your reply is unaffected. Only the running summary missed this turn.", title: "The conversation summary couldn't update" };
    case "context_tokenizer_trimmed":
      return { title: "Older messages were left out", description: "The connection counted the prompt text. Only the newest history that fits was sent." };
    case "context_tokenizer_unavailable":
      return { title: "Prompt size was estimated", description: "The connection could not count prompt text, so this turn used the usual estimate." };
    case "context_trimmed_no_summary":
      return {
        description: "The conversation got too long to summarize, so the oldest messages were dropped from context to keep going.",
        title: "Older messages were dropped from context",
      };
    case WARNING_CODE.backgroundTaskDegraded:
      return {
        description: "Your connection doesn't allow background work, so summaries, captions and memory skipped this turn. Your reply is unaffected.",
        title: "Background tasks were skipped",
      };
    case "smart_arbitration_degraded":
      return {
        description: "Natural picked who speaks next. Characters you name clearly still answer without it.",
        title: "Smart couldn't use your Utility model",
      };
    case "speaker_rerank_unavailable":
      return {
        description: "Characters you name still answer, in the order you name them. Anyone else is picked by Natural until a Rerank model is available.",
        title: "No Rerank model to pick who speaks next",
      };
    case "guided_placed_as_injection":
      return {
        description: "This preset has no Guided instruction marker to place it in, so your steering was added as an inline instruction.",
        title: "Your steering was added inline",
      };
    case WARNING_CODE.customParametersIgnored:
      return {
        description: "OpenRouter ignores them. They apply only on a Custom OpenAI-compatible connection.",
        title: "Your preset's custom parameters weren't sent",
      };
    // The one notice about the MODEL's own choice rather than a setting. No reason is quoted: the provider's
    // own words are unstable prose and never reach the client (see the code's comment in the bus tuple).
    case "provider_refused":
      return {
        description: "Its safety filter stopped this one. Editing the last message or swiping again usually gets past it.",
        title: "The provider declined to write this reply",
      };
    // The refusal's other ending: a reply did come, from a model the user did not choose.
    case "provider_refused_fallback":
      return {
        description: "The chosen model declined, so the provider answered with its fallback model. Swipe to ask the chosen model again.",
        title: "A fallback model wrote this reply",
      };
    case "model_downgraded":
      return {
        description: "The provider answered with a different model than the one this connection names. Check the connection's model.",
        title: "A different model wrote this reply",
      };
    // The reply is safe to keep; what follows is the account's plan limit, which only waiting or another plan changes.
    case "rate_limit_rejected":
      return {
        description: "The provider reports this account at its plan limit, yet this reply came through. The next turns may be refused until the limit resets.",
        title: "The plan limit was reached",
      };
    case WARNING_CODE.serviceTierPricedStandard:
      return {
        description: "The provider served this reply on a faster or cheaper tier. Its cost is shown at the standard price, so it may be off.",
        title: "This reply's cost is an estimate",
      };
    // Says that nothing ran, so the reader knows the reply is safe to keep, and names the one thing that helps.
    case "tool_permission_denied":
      return {
        description: `The model asked to use a tool this chat never offered. It was blocked, so nothing ran. If this keeps happening, use ${BUG_REPORT_NAME}.`,
        title: "A tool request was blocked",
      };
    // The model DID draw something and we couldn't keep it. Says so plainly and offers the one thing that
    // actually helps — the words are still there, and another swipe re-draws.
    case "reply_image_failed":
      return {
        description: "The words came through, but the picture didn't save. Swiping again usually redraws it.",
        title: "A picture in this reply couldn't be saved",
      };
    // Says where globals do work, so the reader knows the card is not broken.
    case "global_variables_held":
      return {
        description: "This reply's prompt reads or sets global variables, which only run in a room no one else has ever joined.",
        title: "Global variables were skipped in this shared room",
      };
    case "global_variable_dropped":
      return {
        description:
          "A card or preset tried to save a global variable that was too large, or more variables than the limit allows. The reply and the other variables were saved.",
        title: "A global variable wasn't saved",
      };
    // Host-only by delivery: the reply stands, and members stop reading at the broken tag until the host mends it.
    case "hidden_tag_broken":
      return {
        description: "Members see this reply only up to a hidden tag the model wrote badly. Fix the tag or swipe to show them the rest.",
        title: "Part of this reply is hidden from members",
      };
    default:
      return assertNeverCode(code);
  }
}

function assertNeverCode(code: never): never {
  throw new Error(`warningNotice: unhandled PlainChatWarningCode ${JSON.stringify(code)}`);
}
