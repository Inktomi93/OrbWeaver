// Connection authoring values and validation; saved keys are metadata-only choices, while pasted secrets are minted before the connection.

import type {
  ChatApi,
  ConnectionApi,
  ConnectionRoute,
  DeclarableApi,
  DeclaredCapability,
  ProviderAuth,
  ProviderDef,
  ProviderId,
  Wire,
} from "@orb/contracts/inference";
import {
  borrowedRoutes,
  CONNECTION_API_AUTO,
  CONNECTION_OP_CODES,
  catalogReaderOf,
  catalogWire,
  coherentApis,
  DECLARABLE_APIS,
  DECLARED_PROTOCOLS,
  DIALECT,
  declaredPathSchema,
  LOCAL_LIGHT_MODELS,
  providerDialect,
  providerDisplayLabel,
  SERVER_TYPE_ROWS,
  serverTypeRowOf,
} from "@orb/contracts/inference";
import type { RefusalReason } from "@orb/contracts/refusal";
import { isLoopbackHost } from "@orb/kit/allowed-hosts";
import type { UserCredentialId } from "@orb/kit/ids";
import { stableStringify } from "@orb/kit/stable-stringify";
import type { ConnectionRefusalTarget } from "#lib";
import { ADD_CONNECTION_PATH, ALLOW_BACKGROUND_SETTING, CHAT_API_LABELS } from "#lib";
import { CONNECTION_LIMITS_DESCRIPTION, CONNECTION_LIMITS_TITLE, OWN_SERVER_COPY, PROTOCOL_PIN_COPY } from "./credentials-names.ts";
import { clauseOf, MODEL_REQUIRED_MESSAGE } from "./model-picker-model.ts";
import { headerLinesRefusal, parseHeaders, unreadableHeaderLines } from "./pasted-fields.ts";

/** A selected credential disappeared or was revoked while authoring. */
export const SAVED_KEY_UNAVAILABLE = "This saved key is no longer available. Choose another key or paste a new one.";
/** The command the Claude-subscription step asks the user to run (§5.3a: "a copyable `claude setup-token`"). */
export const CLAUDE_SETUP_TOKEN_COMMAND = "claude setup-token";

/** The Claude-subscription notice, shown at setup and on the saved connection. Conditional on purpose: the policy
 *  is Anthropic's to change. Sources, checked when this was written: support.claude.com articles 15036540
 *  (Agent SDK and third-party app usage draws from the plan's usage limits) and 12429409 (usage credits bill
 *  at API rates past the limits), and code.claude.com/docs/en/legal-and-compliance ("Authentication and
 *  credential use"). Re-verify both before changing the wording. */
export const CLAUDE_SUBSCRIPTION_NOTICE = {
  runtime:
    "This runs Anthropic's official Claude Code runtime on this server with your sign-in. Every request counts against your plan's usage limits, the same pool as Claude Code.",
  extraUsage:
    "Past those limits, Anthropic may bill requests as usage credits at API rates if you have usage credits turned on. Check Settings > Usage on claude.ai before long sessions.",
  terms:
    "Anthropic's terms reserve subscription sign-ins for its own apps and ordinary individual use, and do not permit third-party developers to route requests through Free, Pro or Max plan credentials. Using your subscription here may fall outside those terms, and Anthropic can limit or end access. For predictable billing and terms, use an Anthropic API key instead.",
  /** Why the first-model step does not put a subscription on background work by default (`first-model-setup.tsx`). */
  utility: "This starts at Not now because background summaries on a subscription would draw on your plan's usage limits.",
} as const;

/** A Claude subscription row: the provider whose sign-in is a pasted `claude setup-token`. Every place that warns
 *  about spending the plan's usage limits asks this, so the warnings cannot disagree about which rows they cover. */
export function isClaudeSubscription(provider: Pick<ProviderDef, "auth">): boolean {
  return provider.auth === "oauthToken";
}

/** What the setup-token copy button names as its subject: `Copy <this>`. */
export const CLAUDE_SETUP_TOKEN_COPY_SUBJECT = `the command ${CLAUDE_SETUP_TOKEN_COMMAND}`;

export interface AddConnectionFormValues {
  readonly providerId: ProviderId | "";
  /** DERIVED from the picked provider's row (`ProviderDef.auth`), written by the provider field's change
   *  listener — the validator runs at module scope with no registry in reach, so the auth kind rides the
   *  values. `""` until a provider is picked. */
  readonly auth: ProviderAuth | "";
  readonly label: string;
  /** Pasted inline for `apiKey` / `oauthToken` rows, optional for `endpoint` rows (the `--api-key` bearer).
   *  Emptied the moment the credential row is minted: from then on the dialog holds the row, not the secret. */
  readonly key: string;
  /** Set once THIS dialog minted the credential and the connection write then failed — the retry reuses the
   *  saved key, so the empty `key` is no longer a missing value. */
  readonly keyHeld: boolean;
  /** Explicit saved-key choice; never carries the secret. */
  readonly credentialId: UserCredentialId | null;
  /** `endpoint` rows only. */
  readonly baseUrl: string;
  /** `endpoint` rows only: the extra request headers as `Name: value` lines, sent when the draft lists models and kept on the saved connection. */
  readonly headers: string;
  readonly model: string;
  /** `"auto"` unless the draft offers more than one api to pin ({@link pinnableApis}). */
  readonly api: string;
  readonly allowBackground: boolean;
  /** `endpoint` rows only: the built-in server the user says runs behind the URL, or `""` for the picked row as it is. */
  readonly serverType: ProviderId | "";
  /** `endpoint` rows only: the protocols the server answers, each with its optional path. */
  readonly protocols: ProtocolTicks;
}

/** One protocol of the own-server section: whether the server answers it, and the path it answers on (`""` for the
 *  base URL as typed). */
interface ProtocolTick {
  readonly answers: boolean;
  readonly path: string;
}

/** A tick per protocol a server can be declared to answer; a new declarable protocol fails `tsc` where ticks are built. */
export type ProtocolTicks = Readonly<Record<DeclarableApi, ProtocolTick>>;

/** The ticks `row`'s routes give: each protocol one of them answers, on that route's path. */
export function protocolTicksOf(row: Pick<ProviderDef, "routes">): ProtocolTicks {
  const routes = borrowedRoutes(row);
  const tick = (api: DeclarableApi): ProtocolTick => {
    const route = routes.find((candidate) => candidate.apis.includes(api));
    return { answers: route !== undefined, path: route?.path ?? "" };
  };
  return { "chat-completions": tick("chat-completions"), responses: tick("responses"), "anthropic-messages": tick("anthropic-messages") };
}

/** The apis the draft's Protocol pin offers: on an endpoint row the protocols ticked, else every api the row speaks. The
 *  pin shows only past one, since a one-option combobox can only be gotten wrong. */
export function pinnableApis(provider: ProviderDef, protocols: ProtocolTicks): readonly ChatApi[] {
  return needsBaseUrl(provider) ? DECLARABLE_APIS.filter((api) => protocols[api].answers) : coherentApis(provider);
}

/** The Protocol pin's choices for `apis`: Auto, then each protocol by its name. The add dialog and the connection editor
 *  offer the same list. */
export function protocolPinItems(apis: readonly ChatApi[]): readonly { readonly label: string; readonly value: ConnectionApi }[] {
  return [{ label: PROTOCOL_PIN_COPY.auto, value: CONNECTION_API_AUTO }, ...apis.map((api) => ({ label: CHAT_API_LABELS[api], value: api }))];
}

/** The row a draft's protocols and features come from: the picked server type, else the provider itself. */
export function serverTypeBase(provider: ProviderDef, serverType: ProviderId | ""): ProviderDef {
  return (serverType === "" ? undefined : serverTypeRowOf(serverType)) ?? provider;
}

/** The routes the ticks state, in protocol order. A protocol the base row answers keeps that route's transport and
 *  task list; any other is the protocol's standard route. */
function ticksAsRoutes(base: ProviderDef, ticks: ProtocolTicks): ConnectionRoute[] {
  const borrowed = borrowedRoutes(base);
  return DECLARABLE_APIS.flatMap((api) => {
    const tick = ticks[api];
    if (!tick.answers) {
      return [];
    }
    const { wire, dialect } = DECLARED_PROTOCOLS[api];
    const route = borrowed.find((candidate) => candidate.apis.includes(api)) ?? { wire, ...(dialect === undefined ? {} : { dialect }), apis: [api] };
    const path = tick.path.trim();
    const { path: _rowPath, ...rest } = route;
    return [{ ...rest, apis: [api], ...(path === "" ? {} : { path: declaredPathSchema.parse(path) }) }];
  });
}

/** What the own-server section states for an endpoint draft: the picked server type and the protocols ticked. `undefined`
 *  when the draft keeps the provider row as it is, so the connection follows the row. A type that was only detected
 *  (`serverTypePicked` false) is never stated, and a draft that left its protocols as that type has them states nothing. */
export function ownServerDeclaration(
  provider: ProviderDef,
  values: Pick<AddConnectionFormValues, "serverType" | "protocols">,
  serverTypePicked = true,
): Pick<DeclaredCapability, "ownRoutes" | "serverType"> | undefined {
  if (!needsBaseUrl(provider)) {
    return undefined;
  }
  const base = serverTypeBase(provider, values.serverType);
  const unchanged = DECLARABLE_APIS.every((api) => {
    const row = protocolTicksOf(base)[api];
    return row.answers === values.protocols[api].answers && (!row.answers || row.path === values.protocols[api].path.trim());
  });
  if ((values.serverType === "" || !serverTypePicked) && unchanged) {
    return undefined;
  }
  // A detected type is a guess: the editor detects it again and says so, so the connection does not state it as a pick.
  return { ...(values.serverType === "" || !serverTypePicked ? {} : { serverType: values.serverType }), ownRoutes: ticksAsRoutes(base, values.protocols) };
}

/** What the own-server section states for the draft's model list: {@link ownServerDeclaration} once the ticks are
 *  well-formed, else nothing, since a half-ticked draft is refused at the save and not at a list. */
export function listedOwnServer(
  provider: ProviderDef,
  values: Pick<AddConnectionFormValues, "serverType" | "protocols">,
): Pick<DeclaredCapability, "ownRoutes" | "serverType"> | undefined {
  return Object.keys(protocolIssues(values.protocols, "auto")).length > 0 ? undefined : ownServerDeclaration(provider, values);
}

/** A path a protocol tick names that no route can hang off, or `null` for an empty or well-formed one. */
function protocolPathIssue(path: string): string | null {
  const trimmed = path.trim();
  return trimmed === "" || declaredPathSchema.safeParse(trimmed).success ? null : OWN_SERVER_COPY.pathInvalid;
}

/** The protocol ticks' refusals, by field: none ticked lands on the leading protocol's switch, the one a user turns back
 *  on, and a malformed path on its own field. */
function protocolIssues(ticks: ProtocolTicks, pin: AddConnectionFormValues["api"]): Record<string, string> {
  const issues: Record<string, string> = {};
  // A pin names one protocol of the server's; unticking it leaves the pin naming one the server does not answer.
  if (pin !== "auto" && !DECLARABLE_APIS.some((api) => api === pin && ticks[api].answers)) {
    issues["api"] = OWN_SERVER_COPY.pinUnticked;
  }
  if (!DECLARABLE_APIS.some((api) => ticks[api].answers)) {
    issues[`protocols.${DECLARABLE_APIS[0] ?? ""}.answers`] = OWN_SERVER_COPY.noProtocol;
  }
  for (const api of DECLARABLE_APIS) {
    const issue = protocolPathIssue(ticks[api].path);
    if (issue !== null) {
      issues[`protocols.${api}.path`] = issue;
    }
  }
  return issues;
}

/** The server-type choices for an endpoint draft: the provider as it is, then every other built-in local server. The
 *  provider names itself the basics when it answers chat completions alone, the protocol standard. */
export function serverTypeItems(provider: ProviderDef): readonly { readonly label: string; readonly value: ProviderId | "" }[] {
  const ticks = protocolTicksOf(provider);
  const basics = DECLARABLE_APIS.every((api) => ticks[api].answers === (api === DECLARABLE_APIS[0]));
  return [
    { label: basics ? OWN_SERVER_COPY.basics : providerDisplayLabel(provider), value: "" },
    ...SERVER_TYPE_ROWS.filter((row) => row.id !== provider.id).map((row) => ({ label: providerDisplayLabel(row), value: row.id })),
  ];
}

/** What a draft listing's detected server sets on the draft's "What is it?": the type, with the protocol ticks that type's
 *  row gives while the user has not edited them. `null` when nothing changes: the user already picked a type (`picked`),
 *  the draft already holds the one detected, or detection named a server the picker does not offer, which reads as
 *  "the row as it is". A later listing for another URL moves a type an earlier listing set. */
export function detectedServerPreselect(
  provider: ProviderDef,
  values: Pick<AddConnectionFormValues, "serverType" | "protocols">,
  detected: ProviderId | null,
  picked: boolean,
): Pick<AddConnectionFormValues, "serverType" | "protocols"> | null {
  const offered = serverTypeItems(provider).find((item) => item.value === detected);
  const serverType = offered?.value ?? "";
  if (picked || serverType === values.serverType) {
    return null;
  }
  const edited = stableStringify(values.protocols) !== stableStringify(protocolTicksOf(serverTypeBase(provider, values.serverType)));
  return { serverType, protocols: edited ? values.protocols : protocolTicksOf(serverTypeBase(provider, serverType)) };
}

/** Seed for every open — no provider picked (F16: the picker is the only way anything gets set). Chat completions is the
 *  protocol every OpenAI-compatible server answers, so it starts ticked. */
export const ADD_CONNECTION_DEFAULTS: AddConnectionFormValues = {
  providerId: "",
  auth: "",
  label: "",
  key: "",
  keyHeld: false,
  credentialId: null,
  baseUrl: "",
  headers: "",
  model: "",
  api: "auto",
  allowBackground: false,
  serverType: "",
  protocols: {
    "chat-completions": { answers: true, path: "" },
    responses: { answers: false, path: "" },
    "anthropic-messages": { answers: false, path: "" },
  },
};

/** Whether the picked provider's rows carry a base URL (the "Your own server" group). */
export function needsBaseUrl(provider: ProviderDef | undefined): boolean {
  return provider?.auth === "endpoint";
}

/** Whether the picked provider's rows NEED a pasted secret (a key or a setup-token). */
export function needsKey(provider: ProviderDef | undefined): boolean {
  return provider?.auth === "apiKey" || provider?.auth === "oauthToken";
}

/** Whether a key MAY be pasted (endpoint rows take an optional bearer). */
export function acceptsKey(provider: ProviderDef | undefined): boolean {
  return needsKey(provider) || provider?.auth === "endpoint";
}

/** Whether a typed server URL names this machine (`localhost`, 127.0.0.0/8, `::1`). From a server in Docker
 *  that is the container itself, which is the most common reason an own-server row cannot reach its box. */
export function namesLoopback(baseUrl: string): boolean {
  const host = URL.parse(baseUrl.trim())?.hostname.toLowerCase() ?? "";
  return host !== "" && isLoopbackHost(host);
}

/** With key storage off a provider whose rows NEED a secret cannot be added: the input is refused before
 *  anyone types a live key into a form that cannot keep it. A keyless own-server row still can be. */
export function keyStorageBlocks(provider: ProviderDef, keyStorage: boolean): boolean {
  return !keyStorage && needsKey(provider);
}

/** Why the key step is closed while key storage is off. */
export const KEY_STORAGE_OFF_COPY = {
  title: "Key storage is turned off on this server",
  description:
    "The server has no usable encryption key, so a provider key saved here could not be stored. It generates one beside its database on first boot; the server log says why it could not. Fix that file, or set CREDENTIALS_KEY in the server environment, restart, and add the connection then.",
  keylessNote: "Key storage is off on this server, so this connection can't carry an API key. A local server that needs no key works.",
} as const;

/** Whether the provider's list is read the moment it is picked, because the read needs nothing from the user: a
 *  built-in catalog is closed, and the OpenRouter catalog reader's list is public (the dial ignores the key,
 *  `packages/inference/src/catalog/listing.ts`). Such a list never depends on a key, so a pasted key is not a
 *  second read. */
export function listsOnPick(provider: ProviderDef): boolean {
  return provider.catalog === "builtin" || catalogReaderOf(provider) === "openrouter";
}

/** Whether the dialog lists this draft's models under what the user supplies: an endpoint under its URL, on
 *  "List models", and a hosted provider under its API key, when the key is pasted, when the key field is left
 *  with a changed key, or when a saved key is chosen. A key typed by hand is never read while it is typed: a
 *  partial key is a secret sent to the vendor. A subscription token lists only once it is saved. */
export function listsUnderDraft(provider: ProviderDef): boolean {
  return needsBaseUrl(provider) || (provider.auth === "apiKey" && !listsOnPick(provider));
}

/** Why the dialog offers a typed model id before any list is read, per auth kind. A draft that lists on pick
 *  has its list the moment it is picked, so its reason is only the list's own. */
const DRAFT_MODEL_REASONS: Record<ProviderAuth, (provider: ProviderDef) => string> = {
  endpoint: () => "Type the model id your server serves, or list them from the URL above.",
  apiKey: (provider) => `Paste your key to list the models it can use, or type the id as ${providerDisplayLabel(provider)} spells it.`,
  oauthToken: (provider) => `Type the model id as ${providerDisplayLabel(provider)} spells it.`,
  none: (provider) => `Pick one of the models ${providerDisplayLabel(provider)} runs.`,
};

export function draftModelReason(provider: ProviderDef): string {
  return DRAFT_MODEL_REASONS[provider.auth](provider);
}

/** A model id in the provider's own spelling, for the typed field's placeholder. Keyed by the wire (and the
 *  OpenRouter dialect, whose ids carry a vendor prefix), because a provider is a data row, never a code
 *  entry; an endpoint row serves whatever its owner loaded, so it shows the shape of a hub id. */
const WIRE_MODEL_EXAMPLES: Record<Wire, string> = {
  "openai-compat": "gpt-5",
  "anthropic-messages": "claude-opus-5",
  "google-generative-ai": "gemini-3-flash-preview",
  "agent-sdk": "opus",
  // A builtin catalog is closed, so its example is a model it actually runs: the seeded encoder's id.
  "local-light": LOCAL_LIGHT_MODELS.encoder,
};

export function modelIdExample(provider: ProviderDef): string {
  if (provider.auth === "endpoint") {
    return "e.g. Qwen/Qwen3-32B";
  }
  return `e.g. ${providerDialect(provider) === DIALECT.openrouter ? "anthropic/claude-opus-5" : WIRE_MODEL_EXAMPLES[catalogWire(provider)]}`;
}

/** The plain-function field validator — provider picked, secret present where the auth kind needs one, a
 *  URL on an endpoint row, and a model (never defaulted). Reads the DERIVED `auth` value, never a registry. */
export function validateAddConnection(value: AddConnectionFormValues): { fields: Record<string, string> } | undefined {
  const fields: Record<string, string> = {};
  if (value.providerId === "" || value.auth === "") {
    fields["providerId"] = "Pick a provider.";
  }
  if ((value.auth === "apiKey" || value.auth === "oauthToken") && !value.keyHeld && value.credentialId === null && value.key.trim() === "") {
    fields["key"] = value.auth === "oauthToken" ? `Paste the token from \`${CLAUDE_SETUP_TOKEN_COMMAND}\`.` : "Paste your API key.";
  }
  if (value.auth === "endpoint" && value.baseUrl.trim() === "") {
    fields["baseUrl"] = "Your server's base URL is required.";
  }
  // Headers ride endpoint rows only; a line the request cannot carry is refused here, never saved without its header.
  const unreadable = value.auth === "endpoint" ? unreadableHeaderLines(value.headers) : [];
  if (unreadable.length > 0) {
    fields["headers"] = headerLinesRefusal(unreadable);
  }
  if (value.auth === "endpoint") {
    Object.assign(fields, protocolIssues(value.protocols, value.api));
  }
  if (value.model.trim() === "") {
    fields["model"] = MODEL_REQUIRED_MESSAGE;
  }
  return Object.keys(fields).length > 0 ? { fields } : undefined;
}

/** The copy every connection-writing form shares, so the add dialog and the saved-key dialog name the same
 *  fields and the same switch the same way. */
export const CONNECTION_FORM_COPY = {
  labelHint: "Optional. Defaults to “provider · model”.",
  headersHint: "Optional. One per line, as Name: value. Sent when we list your server's models and on every request this connection makes.",
  backgroundLabel: ALLOW_BACKGROUND_SETTING,
  backgroundDescription: "Let summaries, captions and memory digests run on this connection unattended.",
  submit: ADD_CONNECTION_PATH.leaf,
  submitFailed: "Couldn't submit the connection.",
} as const;

/** The add dialog's steps: an add, the limits step a saved row whose limits are a guess opens, the first-model step a
 *  first chat-capable add opens, and the Utility add that step can ask for (`add-connection-dialog.tsx`). */
const ADD_DIALOG_STEPS = ["add", "limits", "setup", "add-utility"] as const;

/** Each step's dialog title and description. */
export const ADD_DIALOG_COPY: Record<(typeof ADD_DIALOG_STEPS)[number], { readonly title: string; readonly description: string }> = {
  add: { title: "Add a connection", description: "One provider, one model. Keys are encrypted at rest and never shown again." },
  limits: { title: CONNECTION_LIMITS_TITLE, description: CONNECTION_LIMITS_DESCRIPTION },
  setup: { title: "Set up your first model", description: "Pick the model background work runs on. You can change both under Model roles later." },
  "add-utility": { title: "Add a Utility model", description: "One provider, one model, for background work. A cheaper model is fine." },
};

/** The draft a model-list answer is ABOUT (a verdict must carry the inputs it was taken for, so an
 *  edited provider, URL or key retires it in the same commit). The provider is part of it because the list is
 *  read under that provider, and a saved key opens only under the provider it was saved for. */
export function draftKeyOf(
  draft: Pick<AddConnectionFormValues, "providerId" | "baseUrl" | "key"> & {
    readonly credentialId?: UserCredentialId | null;
    readonly headers?: string;
    /** The protocols and server type the draft states: the list is read through the reader the leading protocol names. */
    readonly ownServer?: Pick<DeclaredCapability, "ownRoutes" | "serverType"> | undefined;
  },
): string {
  return JSON.stringify([
    draft.providerId,
    draft.baseUrl.trim(),
    draft.key.trim(),
    draft.credentialId ?? null,
    headerLinesOf(draft.headers ?? ""),
    draft.ownServer ?? null,
  ]);
}

/** The headers a draft names, as the request carries them: the draft is the same draft however its lines are spaced. */
function headerLinesOf(raw: string): readonly (readonly [string, string])[] {
  return Object.entries(parseHeaders(raw));
}

/** Whether two drafts are the same, field for field — a failure statement stands only for the draft it failed. */
export function sameFormValues(a: AddConnectionFormValues, b: AddConnectionFormValues): boolean {
  return (Object.keys(a) as (keyof AddConnectionFormValues)[]).every((field) => a[field] === b[field]);
}

/** The refusals that are about the Server URL itself — they land on that field, where the fix is typed. */
export const URL_REFUSAL_CODES: ReadonlySet<RefusalReason> = new Set([CONNECTION_OP_CODES.baseUrlInvalid, CONNECTION_OP_CODES.baseUrlRefused]);

/** The saved key as the dialog names it: the label the user gave it, or "unnamed" when they gave none. */
export function savedKeyName(label: string | null): string {
  return label === null ? "Key saved (unnamed)" : `Key saved as “${label}”`;
}

/** Whether the add form holds a control for a refusal's target, so the refusal is said under that control with its step. */
export function formHoldsRefusalTarget(target: ConnectionRefusalTarget, provider: ProviderDef): boolean {
  switch (target) {
    case "label":
    case "provider":
    case "model":
      return true;
    case "baseUrl":
      return needsBaseUrl(provider);
    case "api":
    case "credential":
    case "route":
    case "connection":
      return false;
    default:
      throw new Error("Unreachable connection refusal target", { cause: target satisfies never });
  }
}

/** A field refusal as the clause the footer names after its colon, in lower case so it reads as the middle of a sentence. A
 *  refusal the form says under a control gives only its reason, since the control carries the step; one the form has no control
 *  for gives its whole copy, so the step is said once, here. `null` for a failure that is not a field refusal. */
export function refusalClauseOf(refusal: { readonly reason: string; readonly copy: string } | null, onControl: boolean): string | null {
  if (refusal === null) {
    return null;
  }
  const said = onControl ? refusal.reason : refusal.copy;
  return `${said.charAt(0).toLowerCase()}${said.slice(1)}`;
}

/** The one inline sentence for a failed submit. With a key minted it says the key IS saved (and as which
 *  Saved-keys row), the connection is NOT, and what the two exits do; with none, that nothing was saved. */
export function submitFailureSentence(args: { readonly heldKeyLabel: string | null | undefined; readonly reason: string }): string {
  const reason = clauseOf(args.reason);
  if (args.heldKeyLabel === undefined) {
    return `Nothing was saved: ${reason}.`;
  }
  const key = args.heldKeyLabel === null ? "Your key (unnamed) was saved in Saved keys" : `Your key was saved as “${args.heldKeyLabel}” in Saved keys`;
  return `${key}, but the connection wasn't created: ${reason}. Adding again reuses the saved key. If you cancel, the key stays in Saved keys.`;
}

/** Whether the dialog itself reads this provider's list: under the draft's URL or key, or on pick. */
export function listsInDialog(provider: ProviderDef): boolean {
  return listsUnderDraft(provider) || listsOnPick(provider);
}

/** The draft a list answer is about: the provider, plus the URL where the draft names one and the key where the
 *  list is read under it. A list read on pick depends on the provider alone. */
export function listingKeyFor(
  provider: ProviderDef,
  values: Pick<AddConnectionFormValues, "baseUrl" | "key"> &
    Partial<Pick<AddConnectionFormValues, "serverType" | "protocols">> & { readonly credentialId?: UserCredentialId | null; readonly headers?: string },
): string {
  const onPick = listsOnPick(provider);
  const { serverType, protocols } = values;
  return draftKeyOf({
    providerId: provider.id,
    baseUrl: needsBaseUrl(provider) ? values.baseUrl : "",
    headers: needsBaseUrl(provider) ? (values.headers ?? "") : "",
    key: onPick ? "" : values.key,
    credentialId: onPick ? null : (values.credentialId ?? null),
    ownServer: serverType === undefined || protocols === undefined ? undefined : listedOwnServer(provider, { serverType, protocols }),
  });
}

/** A draft listing that identified nothing: no server, and no model proxy. */
export const NO_DETECTION = { detectedServer: null, proxy: false, modelNotLoaded: false } as const;
