// What `--stage-connection` may name: the box's local model engine, or an operator provider key whose value becomes the
// stage owner's credential. A live turn runs on Sonnet 5 or the local engine, so each chat key picks Sonnet 5; a Gemini key
// binds the image role instead.
import type { ProviderKeyName } from "../../floor/process/operator-keys.ts";
import { PROVIDER_KEY_NAMES } from "../../floor/process/operator-keys.ts";
import type { PrivateText } from "./disk-safe-argv.ts";

/** The choice that binds the box's local generation engine; it needs no key. */
export const STAGE_LOCAL_ENGINE = "local";

/** Every seeded credential and connection label starts with this; a later run finds its own rows by the label. */
export const STAGE_CONNECTION_LABEL_PREFIX = "snap stage";

/** Every value `--stage-connection` takes. */
export const STAGE_CONNECTION_CHOICES = [STAGE_LOCAL_ENGINE, ...PROVIDER_KEY_NAMES] as const;
export type StageConnectionChoice = (typeof STAGE_CONNECTION_CHOICES)[number];

/** The routable task a seeded connection is bound to: the owner's chat role, or the image role for an image model. */
export type StageBindingTask = "chat" | "generateImage";

/** The provider a hosted key is sealed for, the model its connection picks and the task it serves. */
export interface StageHostedConnection {
  readonly providerId: string;
  readonly model: string;
  readonly task: StageBindingTask;
}

const OPENROUTER_SONNET: StageHostedConnection = { providerId: "openrouter", model: "anthropic/claude-sonnet-5", task: "chat" };
const ANTHROPIC_SONNET: StageHostedConnection = { providerId: "anthropic", model: "claude-sonnet-5", task: "chat" };
// A Gemini key serves imagery, so it binds the image role and leaves the owner's chat role untouched.
const GOOGLE_IMAGE: StageHostedConnection = { providerId: "google", model: "gemini-3-pro-image", task: "generateImage" };

export const STAGE_HOSTED_CONNECTIONS: Readonly<Record<ProviderKeyName, StageHostedConnection>> = {
  ["OPENROUTER_API_KEY"]: OPENROUTER_SONNET,
  ["OPENROUTER_PROBE_KEY"]: OPENROUTER_SONNET,
  ["ANTHROPIC_API_KEY"]: ANTHROPIC_SONNET,
  ["ANTHROPIC_PROBE_KEY"]: ANTHROPIC_SONNET,
  ["GEMINI_PROBE_KEY"]: GOOGLE_IMAGE,
};

/** A resolved choice: the local engine's endpoint, or a key's value held private. */
export type StageConnectionSeed =
  | { readonly kind: "local"; readonly baseUrl: string }
  | { readonly kind: "key"; readonly name: ProviderKeyName; readonly key: PrivateText };

/** The connection the seed bound to one of the stage owner's roles. It holds no key. */
export interface SeededStageConnection {
  readonly label: string;
  readonly providerId: string;
  readonly model: string;
  readonly task: StageBindingTask;
}
