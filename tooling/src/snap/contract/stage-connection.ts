// What `--stage-connection` may name: the box's local model engine, one of the repository keys whose canned
// connection is fixed here, or any hosted builtin provider with its model (`<providerId>:<model>`). A live turn runs
// on Sonnet 5 or the local engine, so each canned chat key picks Sonnet 5; a Gemini key binds the image role instead.
// Every seeded row declares tool calls and allows background work: the familiar's build loop is all tool calls and
// runs after the tab closes, and its hatch refuses a row that cannot say either.

import type { Task } from "@orb/contracts/inference";
import { BUILTIN_PROVIDERS, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import type { ProviderKeyName } from "../../floor/process/operator-keys.ts";
import { operatorKeyNamesForProvider, providerIdForKeyName } from "../../floor/process/operator-keys.ts";
import type { PrivateText } from "./disk-safe-argv.ts";

/** The choice that binds the box's local generation engine; it needs no key, and its base URL is the run's
 *  `LOCAL_ENGINE_URL` — this repository reserves no port for an engine it does not start. */
export const STAGE_LOCAL_ENGINE = "local";

/** Every seeded credential and connection label starts with this; a later run finds its own rows by the label. */
export const STAGE_CONNECTION_LABEL_PREFIX = "snap stage";

// The routable tasks a seeded connection may be bound to: the owner's chat role, the image role for an image model, or
// the familiar's buddy role when its owner has hatched it. A restriction of the contract's task union, not a parallel
// list: a task the ledger retires leaves this subset, and a push of it fails tsc.
export type StageBindingTask = Extract<Task, "chat" | "generateImage" | "buddy">;

/** The provider a hosted key is sealed for, the model its connection picks and the task it serves. */
export interface StageHostedConnection {
  readonly providerId: string;
  readonly model: string;
  readonly task: StageBindingTask;
}

const OPENROUTER_SONNET: StageHostedConnection = { providerId: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-sonnet-5", task: "chat" };
const ANTHROPIC_SONNET: StageHostedConnection = { providerId: "anthropic", model: "claude-sonnet-5", task: "chat" };
// A Gemini key serves imagery, so it binds the image role and leaves the owner's chat role untouched.
const GOOGLE_IMAGE: StageHostedConnection = { providerId: "google", model: "gemini-3-pro-image", task: "generateImage" };

/** The key names that ARE a connection on their own, each with ONE canned model. Every other operator key is
 *  reachable as `<providerId>:<model>`, because a router has no model a tool may pick for its owner. */
const STAGE_KEY_CHOICES = [
  "OPENROUTER_API_KEY",
  "OPENROUTER_PROBE_KEY",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_PROBE_KEY",
  "GEMINI_PROBE_KEY",
] as const satisfies readonly ProviderKeyName[];
export type StageKeyChoice = (typeof STAGE_KEY_CHOICES)[number];

export const STAGE_HOSTED_CONNECTIONS: Readonly<Record<StageKeyChoice, StageHostedConnection>> = {
  ["OPENROUTER_API_KEY"]: OPENROUTER_SONNET,
  ["OPENROUTER_PROBE_KEY"]: OPENROUTER_SONNET,
  ["ANTHROPIC_API_KEY"]: ANTHROPIC_SONNET,
  ["ANTHROPIC_PROBE_KEY"]: ANTHROPIC_SONNET,
  ["GEMINI_PROBE_KEY"]: GOOGLE_IMAGE,
};

/** The fixed values `--stage-connection` takes; a `<providerId>:<model>` pair is the other form. */
const STAGE_CONNECTION_CHOICES = [STAGE_LOCAL_ENGINE, ...STAGE_KEY_CHOICES] as const;

/** A value `--stage-connection` may take: a fixed choice or a `provider:model` pair. */
export type StageConnectionChoice = (typeof STAGE_CONNECTION_CHOICES)[number] | `${string}:${string}`;

/** The hosted builtin providers an operator key can reach, in registry order. */
const HOSTED_PROVIDER_IDS: readonly string[] = BUILTIN_PROVIDERS.filter(
  (provider) => provider.auth === "apiKey" && operatorKeyNamesForProvider(String(provider.id)).length > 0,
).map((provider) => String(provider.id));

export function isStageKeyChoice(value: string): value is StageKeyChoice {
  return STAGE_KEY_CHOICES.some((choice) => choice === value);
}

/** A `<providerId>:<model>` reading of a choice, both halves already judged. */
export interface StageProviderModelChoice {
  readonly providerId: string;
  readonly model: string;
}

/** Why a `provider:model` pair is not one an operator key can seed, or null when it is. */
function providerModelRefusal(providerId: string, model: string): string | null {
  const provider = BUILTIN_PROVIDERS.find((candidate) => String(candidate.id) === providerId);
  if (provider === undefined) {
    // The value may be a key typed where its name belongs, so the unknown half is never echoed: a key can hold a colon.
    return `not a builtin provider; name one of ${HOSTED_PROVIDER_IDS.join(" | ")} as <providerId>:<model>`;
  }
  if (provider.auth === "oauthToken") {
    return `${providerId} takes a sign-in, not an operator key; it cannot be seeded from the environment`;
  }
  if (provider.auth !== "apiKey") {
    return `${providerId} takes an endpoint, not an operator key; --stage-connection local binds the box's own engine`;
  }
  if (operatorKeyNamesForProvider(providerId).length === 0) {
    return `${providerId} has no operator key name an environment variable can hold`;
  }
  return model.trim() === "" || /\s/u.test(model) ? `${providerId}:<model> needs a model id with no spaces` : null;
}

/** The `<providerId>:<model>` reading of a choice, or null when it is a fixed choice or malformed. */
export function stageProviderModelChoice(value: string): StageProviderModelChoice | null {
  const colon = value.indexOf(":");
  if (colon <= 0 || colon === value.length - 1) {
    return null;
  }
  const choice = { providerId: value.slice(0, colon), model: value.slice(colon + 1) };
  return providerModelRefusal(choice.providerId, choice.model) === null ? choice : null;
}

/** What a `--stage-connection` value judged to: the choice, or the line to print instead. The two arms are
 *  exclusive, so a caller that passes the judgement on has no value to mistake for provenance. */
export type StageConnectionJudgement = { readonly choice: StageConnectionChoice; readonly refusal: null } | { readonly choice: null; readonly refusal: string };

/** Judge one `--stage-connection` value. The refusal names the grammar and, for a key that is merely missing its
 *  model, the `provider:model` spelling; it never echoes the value itself, which may be a key typed where its name
 *  belongs. */
export function judgeStageConnection(value: string | undefined): StageConnectionJudgement {
  if (value === undefined || value === "") {
    return { choice: null, refusal: `--stage-connection needs a value: ${STAGE_CONNECTION_CHOICES.join(" | ")}, or <providerId>:<model>` };
  }
  const fixed = STAGE_CONNECTION_CHOICES.find((choice) => choice === value);
  if (fixed !== undefined) {
    return { choice: fixed, refusal: null };
  }
  const colon = value.indexOf(":");
  if (colon > 0 && colon < value.length - 1) {
    const providerId = value.slice(0, colon);
    const model = value.slice(colon + 1);
    const refusal = providerModelRefusal(providerId, model);
    return refusal === null ? { choice: `${providerId}:${model}`, refusal: null } : { choice: null, refusal };
  }
  const providerId = providerIdForKeyName(value);
  return {
    choice: null,
    refusal:
      providerId === null
        ? `--stage-connection takes ${STAGE_CONNECTION_CHOICES.join(" | ")}, or <providerId>:<model> for ${HOSTED_PROVIDER_IDS.join(" | ")}; never a key`
        : `${value} is a key name, not a connection: name its model as ${providerId}:<model>`,
  };
}

/** Whether a `--stage-connection` value may be written down as provenance: a fixed choice, a judged
 *  `provider:model` pair, or a key NAME. Anything else may be the key itself, typed where its name belongs. */
export function stageConnectionIsProvenance(value: string): boolean {
  return judgeStageConnection(value).refusal === null || providerIdForKeyName(value) !== null;
}

/** A resolved choice: the local engine's endpoint, or a key's value held private. */
export type StageConnectionSeed =
  | { readonly kind: "local"; readonly baseUrl: string }
  | { readonly kind: "key"; readonly name: StageKeyChoice; readonly key: PrivateText }
  | { readonly kind: "provider-model"; readonly providerId: string; readonly model: string; readonly keyName: ProviderKeyName; readonly key: PrivateText };

/** The connection the seed bound to the stage owner's roles. It holds no key. */
export interface SeededStageConnection {
  readonly label: string;
  readonly providerId: string;
  readonly model: string;
  /** Every owner role the seed pointed at the connection, in the order they were written. */
  readonly tasks: readonly StageBindingTask[];
}
