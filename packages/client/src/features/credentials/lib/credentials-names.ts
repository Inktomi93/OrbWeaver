// The words the connection editor, the add dialog and the saved-key rows print and a spec locates them by. A
// leaf whose runtime imports are other barrel-free name modules, so a spec of another feature reads them without the component graph.

import type {
  AttemptOutcome,
  BehavedAs,
  ChatApi,
  DeclarableApi,
  FactSource,
  PromptCacheRetention,
  ProviderId,
  SpacePatchField,
  StructuredShape,
} from "@orb/contracts/inference";
import { LITEROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { groupThousands } from "@orb/kit/strings";
import { MAX_CONTEXT_NAME } from "#src/lib/context-names.ts";
import { CHAT_API_LABELS, PROVIDER_DIALECT_LABELS } from "#src/lib/provider-labels.ts";
import type { FactScope } from "./connection-route-scope.ts";
import { BACKGROUND_WORK_NAME, backgroundStateLabel, CONNECTION_PROVIDER_FIELD_NAME, switchStateLabel, TRANSPORT_SHAPING_NAME } from "./connections-copy.ts";

/** The Connections config group's label: its rail entry and its heading. */
export const CONNECTIONS_GROUP_LABEL = "Connections";

/** The Connections list's empty state. */
export const CONNECTIONS_EMPTY_TITLE = "No connections yet";

/** The Saved keys section's empty state. */
export const SAVED_KEYS_EMPTY_TITLE = "No keys yet";
export const SAVED_KEYS_EMPTY_DESCRIPTION = "A key is saved when you add a connection that needs one.";

/** The connection editor's own name field, which renames the connection. */
export const CONNECTION_NAME_FIELD_NAME = "Name";

/** The label of the editor's field for the address of the user's own server. */
export const CONNECTION_SERVER_URL_FIELD_NAME = "Server URL";

/** The label of the extra-headers field, in the add dialog and the connection editor alike. */
export const CONNECTION_HEADERS_FIELD_NAME = "Extra headers";

/** The label of the add dialog's field for the connection's label. */
export const CONNECTION_LABEL_FIELD_NAME = "Label";

/** The label of the add dialog's pin on one protocol of the connection's. */
export const PROTOCOL_PIN_FIELD_NAME = "Protocol";

/** The label of the editor's picker for where its model-fact rows write. */
export const CONNECTION_FACT_SCOPE_FIELD_NAME = "Model facts apply to";

/** How the fact-scope picker names each place, the picked route by its own name. */
export function factScopeLabel(scope: FactScope, route: string): string {
  return scope === "route" ? `${route} only` : "Every route";
}

/** The label of the editor's picker for the route its route-scoped statements are written for. */
export const CONNECTION_ROUTE_FIELD_NAME = "Route";

/** The Purpose line for a stated fact that a dated measurement of the same field also states. */
export function declaredOverridesMeasuredNote(fact: string): string {
  return `Your stated ${fact} overrides a dated measurement on this model.`;
}

/** How a route entry's extra body fields are named among the facts it states. */
export const ROUTE_EXTRAS_FACT_NAME = "extra request fields";

/** How a route entry's request-body pair is named among the facts it states. */
export const ROUTE_BODY_SHAPING_FACT_NAME = "body fields";

/** The line naming statements a connection holds for a route its server no longer offers, and each fact it states. */
export function staleRouteNote(route: string, facts: readonly string[]): string {
  const stated = facts.length === 0 ? "" : `: ${facts.join(", ")}`;
  return `Facts stated for ${route}, a route this server no longer offers${stated}. No request reads them.`;
}

/** The action that removes those statements. */
export function staleRouteRemoveName(route: string): string {
  return `Remove the facts for ${route}`;
}

/** The notice after the removal, which offers it back. */
export function staleRouteRemovedTitle(route: string): string {
  return `Removed the facts for ${route}`;
}

/** The notice's action that puts the removed facts back. */
export const STALE_ROUTE_UNDO_LABEL = "Undo";

/** The key field, in the add dialog and in the connection editor's Essential tier. */
export const API_KEY_FIELD_NAME = "API key";

/** The key field where a bearer is optional, as on an endpoint row. */
export const API_KEY_OPTIONAL_FIELD_NAME = `${API_KEY_FIELD_NAME} (optional)`;
/** The key field of a provider signed in by setup token. */
export const SETUP_TOKEN_FIELD_NAME = "Setup token";

/** The add dialog's choice among the provider's saved keys, drawn only when one exists. */
export const SAVED_KEY_FIELD_NAME = "Saved key";

/** The add dialog's button that reads a draft's model list. */
export const LIST_MODELS_NAME = "List models";
/** Why that button is off while the draft has no address yet; it reads as the button's description. */
export const LIST_MODELS_NEEDS_URL = "Enter the server URL to list its models.";

/** The first-model step's commit button. */
export const FIRST_MODEL_FINISH_NAME = "Finish";
/** The first-model step's choice to add the Utility model next, and the commit that opens that add. */
export const FIRST_MODEL_ADD_UTILITY_CHOICE = "Add a different model for it";
export const FIRST_MODEL_ADD_UTILITY_NAME = "Add a model";

/** The model picker's search box placeholder. */
export const MODEL_SEARCH_PLACEHOLDER = "Search models…";
/** The model picker's retry on a list read that failed. */
export const MODEL_LIST_RETRY_NAME = "Try the list again";
/** The model picker's label where it has no list to search, and its typed model id field. */
export const MODEL_FIELD_NAME = "Model";

/** The model picker's capability chips: the row badges and the filter toggles. */
export const MODEL_VISION_LABEL = "Vision";
export const MODEL_TOOLS_LABEL = "Tools";
/** What a picker row says a model is when it is not a plain chat model: every mark but `makes-audio` serves no chat,
 *  so those rows list after the chat models. */
export const MODEL_MARKS = ["embedding", "rerank", "images-only", "audio-only", "makes-audio"] as const;

/** A picker row's badge for each mark. A mark that serves no chat says so in the badge itself. */
export const MODEL_MARK_LABELS: Record<(typeof MODEL_MARKS)[number], string> = {
  embedding: "Search vectors, no chat",
  rerank: "Reranking, no chat",
  "images-only": "Images only, no chat",
  "audio-only": "Audio only, no chat",
  "makes-audio": "Makes audio",
};

/** The word before a retiring model's date, and the word once that day has been reached. */
export const MODEL_RETIRES_LABEL = "Retires";
export const MODEL_RETIRED_LABEL = "Retired";
/** A picker row's line naming the model a retiring model's list points to; the model follows it. */
export const MODEL_SUCCESSOR_LABEL = "Use instead:";
/** A picker row's badge naming the lowest plan of the provider's own that serves the model; the plan word follows it. */
export const MODEL_MINIMUM_PLAN_LABEL = "Plan:";

/** A picker row's badge for a model the key already has a connection for. */
export const MODEL_ALREADY_ADDED_LABEL = "Already added";

/** A picker row's badge for the model the form holds. */
export const MODEL_SELECTED_LABEL = "Selected";
/** The words before each price on a model row and in its detail line. */
export const MODEL_PRICE_WORDS = { input: "in", output: "out", cacheRead: "cache read", cacheWrite: "cache write" } as const;

/** The connection editor's disclosure tiers. A tier's trigger also carries its count badge and kicker. */
export const CONNECTION_EDITOR_TIER_TITLES = {
  essential: "Essential",
  purpose: "Purpose",
  promptCache: "Prompt caching",
  advanced: "Advanced",
  diagnostics: "Diagnostics",
} as const;

/** The Diagnostics tier's button that dials the connection again. */
export const CONNECTION_CHECK_AGAIN_NAME = "Check again";

/** The line under a reachability verdict: `when` is the date and time the check the verdict reports went out. */
export function connectionCheckedLabel(when: string): string {
  return `Checked ${when}.`;
}

/** The Advanced tier's `features` block heading. */
export const ENDPOINT_QUIRKS_LABEL = "Endpoint quirks";
export const DECLARED_FACTS_LABEL = "What this server accepts";

/** The verb on a fact row's reset button and its confirm. */
export const FACT_RESET_VERB = "Reset";

/** The embedding fact leaf an output-size refusal names. */
export const VECTOR_WIDTH_FACT_NAME = "vector width";

/** A typed fact value under its leaf's minimum; `reads` is the minimum as the row prints it. */
export function factMinimumLabel(reads: string): string {
  return `The minimum is ${reads}.`;
}

/** A typed fact value over its leaf's maximum; `reads` is the maximum as the row prints it. */
export function factMaximumLabel(reads: string): string {
  return `The maximum is ${reads}.`;
}

/** The Diagnostics tier's credit balance block. */
export const ACCOUNT_CREDITS_LABEL = "Account credits";
export const ACCOUNT_CREDITS_READING = "Reading the balance…";

/** The Prompt caching tier's history depth field. */
export const PROMPT_CACHE_DEPTH_NAME = "History cache depth";

/** The Prompt caching tier's provider retention choices. */
export const PROMPT_CACHE_RETENTION_INHERIT_LABEL = "Inherit provider default";
export const PROMPT_CACHE_RETENTION_24H_LABEL = "Up to 24 hours";
export const PROMPT_CACHE_RETENTION_IN_MEMORY_LABEL = "In memory";
/** Each provider retention choice by its label, so a new retention fails `tsc` until it has one. */
export const PROMPT_CACHE_RETENTION_LABELS: Readonly<Record<PromptCacheRetention, string>> = {
  ["in_memory"]: PROMPT_CACHE_RETENTION_IN_MEMORY_LABEL,
  "24h": PROMPT_CACHE_RETENTION_24H_LABEL,
};

/** The Prompt caching tier's statement of provider-managed implicit caching, by documented support. */
export const PROMPT_CACHE_IMPLICIT_GLOSS = {
  supported: "Provider-managed implicit prefix caching is available; eligibility and hits are determined upstream.",
  unsupported: "Provider-managed implicit prefix caching is not documented as automatic on this route.",
  unknown: "Provider-managed implicit prefix cache support is unknown for this route.",
} as const;

/** The Prompt caching tier's warning on a route that bills a cached request pay-as-you-go. */
export const PROMPT_CACHE_PAY_AS_YOU_GO_NOTE =
  "On this provider, a request that asks for prompt caching is billed pay-as-you-go, even on a subscription. Turn caching on only if you pay as you go.";

/** The lead of the Prompt caching tier's line naming the app's own prefix request. */
export const PROMPT_CACHE_PREFIX_REQUEST_LEAD = "App prefix request:";

/** The lead of the Prompt caching tier's line naming complete-response replay. */
export const PROMPT_CACHE_REPLAY_LEAD = "Complete-response replay:";

/** What the Prompt caching tier says decided replay: the connection's headers turned it on or off, or nothing set it. */
export function promptCacheReplayState(enabled: boolean, setByConnection: boolean): string {
  if (enabled) {
    return "requested by connection headers";
  }
  return setByConnection ? "turned off by connection headers" : "off by default";
}

/** A revoked saved key's button and confirm that lift the flag. */
export const CLEAR_REVOKED_NAME = "Clear revoked";

/** The verb on a saved key's revoke button and its confirm. */
export const KEY_REVOKE_VERB = "Revoke";

/** The row's identity as every one of its actions names it: `OpenRouter "work"`, feeding
 *  `Replace the <provider> "<label>" key` / `Revoke the <provider> "<label>" key` verbatim. ONE spelling —
 *  a title in a second form would put the visible label and the accessible name out of agreement, which is
 *  WCAG 2.5.3's whole subject, and in a list of keys a bare verb or a bare label names nothing. */
export function keySubjectName(providerLabel: string, label: string): string {
  return `${providerLabel} "${label}"`;
}

/** The add-another-model action's name, by what the new connection shares with the row it was opened from. */
export const ADD_MODEL_ACTION_LABELS = {
  key: "Add another model on this key",
  server: "Add another model on this server",
  builtin: "Add another built-in model",
} as const;

/** A saved key's replace button and the replace prompt's title; `subject` is the key as its row names it. */
export function replaceKeyName(subject: string): string {
  return `Replace the ${subject} key`;
}

/** A saved key's revoke button. */
export function revokeKeyName(subject: string): string {
  return `Revoke the ${subject} key`;
}

/** The revoke confirm's title. */
export function revokeKeyTitle(subject: string): string {
  return `${revokeKeyName(subject)}?`;
}

/** A revoked saved key's remove button. */
export function removeKeyName(subject: string): string {
  return `Remove the ${subject} key`;
}

/** The remove confirm's title. */
export function removeKeyTitle(subject: string): string {
  return `${removeKeyName(subject)}?`;
}

/** What failed to load, said by the account card's balance read. */
export const ACCOUNT_BALANCE_READ_LABEL = "the balance";

/** The connection facts a test reaches by name; each is the fact row's own name. */
export const FACT_NAMES = {
  contextWindow: "context window",
  maxInput: "max input",
  maxOutput: "max output",
  samplers: "samplers",
  toolCalls: "tool calls",
  structuredOutput: "structured output",
  thinking: "thinking",
  thinkingDial: "thinking dial",
  turns: "message handling",
  tokenCounts: "token counts",
  resolvedModel: "model",
  resolvedRoute: "route",
} as const;

/** How each structured carrier a route accepts reads, for the editor row and the explain block alike. Every label is a noun phrase. */
export const STRUCTURED_SHAPE_LABELS: Readonly<Record<StructuredShape, string>> = {
  schema: "JSON schema",
  "json-object": "JSON object",
  "tool-forced": "forced tool call",
  prompted: "parsed reply",
};
/** The one order carriers are listed and read in, strongest first. A total `Record`, so a new carrier fails `tsc` until it is ranked. */
const STRUCTURED_SHAPE_RANK: Readonly<Record<StructuredShape, number>> = { schema: 0, "tool-forced": 1, "json-object": 2, prompted: 3 };
/** The carriers given, in the one order the editor's list and the reading both use. */
export function structuredShapesInOrder(shapes: readonly StructuredShape[]): readonly StructuredShape[] {
  return shapes.toSorted((a, b) => STRUCTURED_SHAPE_RANK[a] - STRUCTURED_SHAPE_RANK[b]);
}
/** A route's stated carriers, whatever order they arrived in. A stated empty set reads "no", which is a different answer
 *  from a route that states nothing. */
export function structuredShapesLabel(shapes: readonly StructuredShape[]): string {
  return shapes.length === 0
    ? "no"
    : structuredShapesInOrder(shapes)
        .map((shape) => STRUCTURED_SHAPE_LABELS[shape])
        .join(", ");
}

/** The line under an Override field that is typed into, and under one that is chosen from. */
export const FACT_TYPED_HINT = "What you type here is what we believe about this server. It does not change what the server does.";
export const FACT_CHOSEN_HINT = "What you choose here is what we believe about this server. It does not change what the server does.";
/** What a multiple-select fact's trigger reads while nothing is chosen. */
export const FACT_SET_PLACEHOLDER = "none chosen";
/** What a single-choice Override editor shows before the user picks: an unset fact opens with nothing chosen. */
export const FACT_CHOOSE_PLACEHOLDER = "choose one";

/** A count fact's line under its Override field. */
export const FACT_COUNT_HINT = "A number of tokens, like 128000, 128k or 1m. What you type here is what we believe about this server.";
/** A count fact's refusal for text that names no whole count above zero. */
export const FACT_COUNT_INVALID = "Type a whole number above zero, like 128000, 128,000, 128k or 1m.";

/** A plain number fact's refusals: text that is no number, a number that is no whole count, and one that is not above zero. */
export const FACT_NUMBER_INVALID = "Type a number, like 8 or 0.5.";
export const FACT_WHOLE_INVALID = "Type a whole number above zero, like 8.";
export const FACT_POSITIVE_INVALID = "Type a number above zero, like 0.5.";

/** The read-only block on a connection's page: the resolver's own answer for one task. */
export const CONNECTION_EXPLAIN_LABEL = "What this connection runs on";
export const CONNECTION_EXPLAIN_GLOSS =
  "The resolver's own answer for this connection and task: the facts a request is built from, each with the source that decided it.";
/** The disclosure under the explain block that lists every fact with every source that tried it. */
export const CONNECTION_EXPLAIN_LEAVES_NAME = "Every fact and every source that tried it";
/** What each attempt on a fact did, in the walk's words. Total over the outcomes, so a new one fails `tsc` until it has words. */
export const CONNECTION_EXPLAIN_OUTCOMES: Readonly<Record<AttemptOutcome, string>> = {
  stated: "stated",
  estimated: "guessed",
  absent: "stated nothing",
  "catalog-miss": "had no row for this model",
};
/** Whether an attempt decided its fact, said before its source. */
export const CONNECTION_EXPLAIN_WON = "Decided by";
export const CONNECTION_EXPLAIN_LOST = "Lost";
/** A closed set's member fact: the member is in the set, or not. */
export const CONNECTION_EXPLAIN_MEMBER = { stated: "listed", absent: "not listed" } as const;
/** Where an attempt's evidence can be checked, and when it was. */
export function connectionExplainCite(cite: string, dated: string | undefined): string {
  return dated === undefined ? `Evidence: ${cite}` : `Evidence (checked ${dated}): ${cite}`;
}
/** The task picker's accessible name. */
export const CONNECTION_EXPLAIN_TASK_NAME = "Task this answer is for";
/** Where a fact's winning value came from. Keyed by the resolver's own stage names, never re-worded per provider. */
export const CONNECTION_EXPLAIN_SOURCES: Readonly<Record<FactSource, string>> = {
  "kind-floor": "the built-in default for every model",
  curated: "what we ship for this model",
  // The one other listing the resolver reads is the router's persisted catalog.
  "sibling-route": `${PROVIDER_DIALECT_LABELS.openrouter}'s listing of this model`,
  advertised: "the model catalog or the server's model list",
  measured: "what we measured on this model",
  declared: "you declared it on this connection",
  "endpoint-posture": "the own-server rule",
  "server-tool-choice": "what the server says it forces",
  "trained-window": "the model's trained maximum",
  "served-window": "the window the server runs",
  route: "the route a turn takes",
  "served-dtype": "the precision the local server runs",
  "input-limit": "the vendor's window less its max output",
  "rerank-min-window": "the smallest window a reranker runs at",
  "preset-window": `your preset's ${MAX_CONTEXT_NAME}`,
};
/** The one line that says what to do about any assumed row, said once under the list's heading and never on each row. */
export const FACT_ASSUMED_GLOSS = "A row marked assumed is our guess. Override it to state what your server really does.";
/** A guessed row's source: the members of a set it guessed, or the source that decided a guessed value. */
export function factAssumedSource(guess: { readonly members: readonly string[] } | { readonly decidedBy: string }): string {
  return "members" in guess ? `assumed: ${guess.members.join(", ")}.` : `assumed from ${guess.decidedBy}.`;
}
/** A turn rule only a shipped row stated: it describes the model on its vendor's own API, which a server the user declares
 *  may not match, so it is offered and never applied. */
export function turnSuggestedSource(value: string): string {
  return `A shipped row for this model says ${value}, for its vendor's own API, so it is not in effect here. Override opens with it, and saving states it for this server.`;
}
/** A row the `input-limit` derivation won names its arithmetic instead of reading as a reported figure. */
export const FACT_INPUT_LIMIT_SOURCE = "derived, because the vendor states only its context window and max output: window − max output.";
/** A row the `rerank-min-window` derivation won names the minimum it was raised to. */
export function factRaisedToMinimumSource(minimum: string): string {
  return `raised to the ${minimum}-token minimum a reranker runs at.`;
}
/** A guessed reply cap names the size it would run at, never just that it is a guess. */
export function connectionExplainGuessedOutput(reads: string): string {
  return `Guessed, so we assume a reply cap of ${reads}.`;
}
/** Under the tool-calls row of a server where a reply that calls a tool comes back with no text: what the server said, or what we assume of it. */
export const CONNECTION_TOOLS_SILENCE_NOTES = {
  stated: "On this server, a reply that calls a tool comes back with no text.",
  assumed: "Assumed: on this server a reply that calls a tool comes back with no text. Nothing stated otherwise.",
} as const;
/** The one miss a fact can name in place of a source: the list was read and has no row for this model. */
export const CONNECTION_EXPLAIN_CATALOG_MISS = "The model catalog lists no row for this model, so this number is a guess.";

/** The explain block's words for a fact the resolver recorded nothing about, and for an empty sampler set. */
export const CONNECTION_EXPLAIN_NO_SOURCE = "no source recorded";
export const CONNECTION_EXPLAIN_NONE_STATED = "none stated";
/** What the block's read failure names as the thing that did not load. */
export const CONNECTION_EXPLAIN_READ_LABEL = "what this task sends";

/** A fact row's controls, named for the fact: the override door, the typed value, its save and its reset. */
/** The control on a row that moves focus to the row it depends on. */
export function factGoToName(fact: string): string {
  return `Go to ${fact}`;
}
export function factOverrideName(fact: string): string {
  return `Override ${fact}`;
}
export function factYourValueName(fact: string): string {
  return `${fact}: your value`;
}
export function factSaveName(fact: string): string {
  return `Save your ${fact}`;
}
export function factResetName(fact: string): string {
  return `${FACT_RESET_VERB} ${fact}`;
}

/** The prompt-cache retention field's label, and its select, named for the connection it sets. */
export const PROMPT_CACHE_RETENTION_FIELD_LABEL = "Provider prefix retention";
export function promptCacheRetentionName(connection: string): string {
  return `${PROMPT_CACHE_RETENTION_FIELD_LABEL} on ${connection}`;
}

/** The add dialog's limits step, shown when a new connection's context window is a guess: its title, what it says, the
 *  field for each guessed limit (named as the Advanced rows name them), the image switch, and its two ways on. */
export const CONNECTION_LIMITS_TITLE = "How much can this model take?";
export const CONNECTION_LIMITS_DESCRIPTION = "This server doesn't say, so what follows is a guess. A window guessed too low cuts your chats short.";
// Where to find the real numbers, for a provider that keeps them somewhere other than the model's page: one line,
// keyed by provider id and by whether the step asks for the max output, that replaces the general where-to-look line.
// LiteRouter's list states a model's native window and usually its max output, but a plain or metered model runs at the
// account's chat memory setting (its Model naming page), which no read states; the line names only what is unlisted.
const CONNECTION_LIMITS_WHERE_BY_PROVIDER: ReadonlyMap<string, (asksOutput: boolean) => string> = new Map([
  [
    LITEROUTER_PROVIDER_ID,
    (asksOutput: boolean): string =>
      asksOutput
        ? "LiteRouter doesn't list this model's max output, or the context window your plan runs it at: that window is the chat memory setting in your LiteRouter dashboard."
        : "LiteRouter doesn't list the context window your plan runs this model at: it is the chat memory setting in your LiteRouter dashboard.",
  ],
]);
/** What the limits mean and where to find them; `asksOutput` ⇒ the step also asks for the max output. */
export function connectionLimitsLead(asksOutput: boolean, providerId: ProviderId): readonly string[] {
  return [
    asksOutput
      ? "A chat that runs past the context window loses its oldest messages, and a reply stops at the max output."
      : "A chat that runs past the context window loses its oldest messages.",
    CONNECTION_LIMITS_WHERE_BY_PROVIDER.get(providerId)?.(asksOutput) ??
      "A hosted provider lists these on the model's page. For a server you run yourself, use the context size you started it with.",
    "Numbers are in tokens; a token is about three quarters of a word. Leave a box empty to keep the guess. You can change these later under Advanced in this connection's settings.",
  ];
}
export const CONNECTION_LIMIT_FIELD_NAMES = { window: "Context window, in tokens", output: "Max output, in tokens" } as const;
export const CONNECTION_LIMITS_KEEP_NAME = "Keep the guess";
/** What one limit field says about the value now in use; `guess` is that number as the field prints it. */
export function connectionLimitGuessLabel(guess: string): string {
  return `Our guess: ${guess}.`;
}
/** What the window field says beside its guess when the server's list states the model's trained maximum; `trained` is
 *  that number as the field prints it. */
export function connectionLimitTrainedLabel(trained: string): string {
  return `The model takes up to ${trained}.`;
}
/** The one switch for image input, in the limits step and the connection editor. It states the same stored fact as the
 *  Advanced `takes` row, so its gloss says where the answer comes from in that row's own words. */
export const IMAGE_SWITCH_NAME = "Takes images";

/** The image switch's edit, as a refusal or a dropped notice names it: "Takes images on". */
export function imageSwitchEditName(on: boolean): string {
  return switchStateLabel(IMAGE_SWITCH_NAME, on);
}
export const IMAGE_SWITCH_ASSUMED_GLOSS =
  "Our guess: yes, because the server doesn't report what this model takes. Turn it off if the model can't read images.";
/** A hosted provider that reports nothing keeps images off until the user says the model reads them. */
export const IMAGE_SWITCH_ASSUMED_OFF_GLOSS =
  "Our guess: no, because the provider doesn't report what this model takes. Turn it on if the model can read images.";
export const IMAGE_SWITCH_STATED_GLOSS = "What this server and model report. Changing it tells us what to believe; it does not change what the server does.";
/** A set switch restates the answer it replaced, as the Advanced rows do. */
export function imageSwitchSetGloss(was: boolean): string {
  return `Your setting: it was ${was ? "yes" : "no"}.`;
}
/** What the limits step's read failure names as the thing that did not load. */
export const CONNECTION_LIMITS_READ_LABEL = "this connection's limits";
/** The limits step's line for a save the server refused; `reason` is the server's own words. */
export function connectionLimitsFailureLabel(reason: string): string {
  return `The limits weren't saved: ${reason}`;
}

/** The key field's notice when the provider refused the key the list was read under. */
export function keyRefusedNotice(listOwner: string): string {
  return `${listOwner} refused this key. Get a new key from your ${listOwner} account and paste it here.`;
}
/** The model field's notice while the key it would list under is refused. */
export const KEY_REFUSED_MODEL_NOTICE = "No models to list until the key is accepted.";
/** The key field's notice when the provider's key check gave no verdict: the add still saves. */
export function keyUncheckedNotice(listOwner: string): string {
  return `${listOwner} didn't answer the key check, so this key is unchecked. It will be saved, and the first chat says if it's wrong.`;
}
/** A save refused because the provider refused the draft's key: a connection on it would fail its first turn. */
export const KEY_REFUSED_SAVE_REASON = "the provider refused this key. Paste a new key, then add the connection";

/** The own-server section's words. */
export const OWN_SERVER_COPY = {
  serverType: "What is it?",
  modelNotLoaded: "This server runs the model only once it is loaded. Load it to let us recognise the server.",
  serverTypeHint: "Picks the protocols, samplers and spellings this kind of server uses. You can change the protocols under More.",
  basics: "OpenAI-compatible API (the basics)",
  more: "More",
  protocolsHint: "The protocols your server answers. Each one can hang off its own path, such as /v1.",
  path: "path",
  noProtocol: "Tick at least one protocol your server answers.",
  pinUnticked: "Pick Auto, or a protocol your server answers under More.",
  pathInvalid: "A path starts with / and holds no spaces, query or fragment.",
  replacesOwn: "The protocols you set on this connection are replaced by the ones this server type answers.",
} as const;

/** The Server URL field's help in the add dialog: the usual ports of the local servers and when `/v1` is added. */
export const SERVER_URL_HELP =
  "Your server's base URL. Ollama usually listens on port 11434, LM Studio on 1234, vLLM on 8000. We add /v1 unless the URL already names a version, like /v1 or /v4.";

/** What the connection editor's "What is it?" section says around the shared picker. */
export const SERVER_TYPE_EDITOR_COPY = {
  hint: "Picks the protocols, samplers and spellings this kind of server uses. Detection pre-selects it; your pick wins.",
  changesTitle: "If you save:",
  keeps: "Your declared facts, samplers, parameters and the statements for routes that stay are kept as they are.",
  save: "Save server type",
  cancel: "Keep it as it is",
} as const;

/** What the editor prints before the server it reads facts from: the user's own pick, or the guess detection made. */
export const BEHAVED_AS_LABELS = { picked: "Your choice", detected: "Detected" } as const satisfies Record<BehavedAs["source"], string>;

/** The Protocol pin, in the add dialog and the connection editor alike: which of the server's protocols the connection speaks. */
export const PROTOCOL_PIN_COPY = {
  hint: "Auto speaks the server's first protocol. Pin one when the server answers more than one and you want a particular one.",
  auto: "Auto",
} as const;

/** The editor's focus registry key for the "What is it?" picker, which takes focus back after its write settles. */
export const SERVER_TYPE_FOCUS_PATH = "server-type";

/** One protocol the picked server starts to answer. */
export function serverTypeStartsLine(api: DeclarableApi): string {
  return `Starts using the ${CHAT_API_LABELS[api]} protocol.`;
}

/** One protocol the picked server stops answering. */
export function serverTypeStopsLine(api: DeclarableApi): string {
  return `Stops using the ${CHAT_API_LABELS[api]} protocol.`;
}

/** One protocol that stays answered on a different path (`""` is the base URL as typed). */
export function serverTypeMovesLine(api: DeclarableApi, path: string): string {
  return `${CHAT_API_LABELS[api]} moves to ${path === "" ? "the base URL as typed" : path}.`;
}

/** A statement for a route the picked server does not answer: it stays stored, and Advanced offers its removal. */
export function serverTypeStaleLine(route: string): string {
  return `Your statements for ${route} stay stored, but nothing reads them while this server does not answer it. Advanced lists them with a way to remove each.`;
}

/** The Protocol pin names a protocol the picked server does not answer, so the same save sets it back to Auto. */
export function serverTypePinResetLine(pin: ChatApi): string {
  return `The Protocol pin on ${CHAT_API_LABELS[pin]} is set back to Auto: this server does not answer it.`;
}

/** The label of a protocol's path field. */
export function protocolPathLabel(api: DeclarableApi): string {
  return `${CHAT_API_LABELS[api]} ${OWN_SERVER_COPY.path}`;
}

/** The label of the switch that says the server answers a protocol. */
export function protocolSwitchLabel(api: DeclarableApi): string {
  return CHAT_API_LABELS[api];
}

/** The editor section for the parameters a connection's server takes beyond the knobs the preset models. */
export const SERVER_PARAMS_SECTION_NAME = "Server parameters";

/** What the section says about itself. */
export const SERVER_PARAMS_SECTION_GLOSS =
  "Fields this server takes that the preset has no control for. Each one gets a control in the preset while this connection is the Chat connection, and goes out in the request body under its key.";

/** The button that opens the preset's Params view, where a refused key's control already is. */
export const SERVER_PARAMS_OPEN_PARAMS_NAME = "Open Params";

/** What the editor says for a body key that is a spelling of a knob the preset already draws. */
export function serverParamKnobRefusal(key: string, knobLabel: string): string {
  return `"${key}" is the ${knobLabel} control the preset already has. Set it in the preset's Params, not as a server parameter.`;
}

/** The labels of the server-parameter form's fields. */
export const SERVER_PARAM_FIELD_NAMES = {
  label: "Label",
  key: "Body key",
  type: "Control",
  min: "Minimum",
  max: "Maximum",
  step: "Step",
  options: "Choices",
  default: "Default",
} as const;

/** What the editor says for a body key the app owns. */
export function serverParamOwnedRefusal(key: string): string {
  return `"${key}" is a request field the app owns, so a parameter cannot set it.`;
}

/** Each connection field an edit can move the owner's vector space through, in the words the editor names that edit by:
 *  its refusal line and the notice that says it was dropped. */
export const GUARDED_FIELD_NAMES = {
  providerId: CONNECTION_PROVIDER_FIELD_NAME,
  baseUrl: CONNECTION_SERVER_URL_FIELD_NAME,
  model: MODEL_FIELD_NAME,
  api: PROTOCOL_PIN_FIELD_NAME,
  declared: DECLARED_FACTS_LABEL,
  transport: TRANSPORT_SHAPING_NAME,
  credentialId: SAVED_KEY_FIELD_NAME,
  allowBackground: BACKGROUND_WORK_NAME,
} as const satisfies Record<SpacePatchField, string>;

/** A fact row's edit in the user's words: the row's name, then the value it sets when that value reads as a number or a
 *  word ("vector width 512"); a reset names the row alone. */
export function factEditName(row: string, value?: unknown): string {
  if (typeof value === "number") {
    return `${row} ${groupThousands(value)}`;
  }
  return typeof value === "string" ? `${row} ${value}` : row;
}

/** A guarded edit in the user's words: the field it sets, and the value where the value reads as words. */
export function guardedEditName(
  field: SpacePatchField,
  patch: { readonly model?: string | undefined; readonly baseUrl?: string | null | undefined; readonly allowBackground?: boolean | undefined },
): string {
  if (field === "allowBackground" && patch.allowBackground !== undefined) {
    return backgroundStateLabel(patch.allowBackground);
  }
  if (field === "model" && patch.model !== undefined) {
    return `${GUARDED_FIELD_NAMES.model} ${patch.model}`;
  }
  if (field === "baseUrl" && typeof patch.baseUrl === "string") {
    return `${GUARDED_FIELD_NAMES.baseUrl} ${patch.baseUrl}`;
  }
  return GUARDED_FIELD_NAMES[field];
}

/** First model setup's door that changes the model chat uses. */
export const FIRST_MODEL_CHANGE_CHAT_NAME = "Change";
