// `--stage-connection`: bind the stage owner's working roles to a connection through the product's own verbs, as the
// owner fallback of a loopback call. A key is read by name and held private; it reaches the stage only as the body of
// `credentials.add` or `credentials.replace` and is never printed or returned. Every seeded row declares tool calls and
// allows background work, so the familiar's build loop can run on it, and the local engine's row also declares the
// context window its own model list stated; the buddy role is pointed at the row too when its owner has hatched a
// familiar, because before that the hatch itself binds the model. The local engine is admitted the
// way the owner's Admit admits it: on the refusal, its exact host and port join the stage copy's private-endpoint
// allowlist, because a cloned allowlist names the source box's hosts and a multi-user stage starts with none.
import { BUDDY_TASK } from "@orb/contracts/inference";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import { LOCAL_ENGINE_PROVIDER, localEngineDeclaration, resolveLocalEngineModel, TOOLS_DECLARED_CAPABILITY } from "../../floor/http/local-engine.ts";
import type { OrbApi } from "../../floor/http/stage-trpc.ts";
import type { ProviderKeyName } from "../../floor/process/operator-keys.ts";
import { MAIN_ENV_FILE, operatorKey, operatorKeyNamesForProvider, readMainEnv } from "../../floor/process/operator-keys.ts";
import type { PrivateText } from "../contract/disk-safe-argv.ts";
import type { SeededStageConnection, StageBindingTask, StageConnectionChoice, StageConnectionSeed } from "../contract/stage-connection.ts";
import {
  isStageKeyChoice,
  STAGE_CONNECTION_LABEL_PREFIX,
  STAGE_HOSTED_CONNECTIONS,
  STAGE_LOCAL_ENGINE,
  stageProviderModelChoice,
} from "../contract/stage-connection.ts";
import { privateText } from "../lib/private-values.ts";

refuseDirectInvocation(import.meta.url, "pnpm snap <route>");

const LOCAL_ENGINE_TASK = "chat";
const LOCAL_ENGINE_LABEL = `${STAGE_CONNECTION_LABEL_PREFIX} local engine`;

/** The env variable (process env, else the main checkout's `.env`) that names the local engine's base URL. The run is
 *  the ONLY source of that address: orbweaver neither starts nor reserves the operator's engine, so `local` cannot
 *  carry a port of its own. */
export const LOCAL_ENGINE_URL_ENV = "LOCAL_ENGINE_URL";

// What every seeded row says about itself: the familiar's build loop is every step a tool call and keeps running
// after the tab closes, so a row the hatch may pick declares tools and funds background work.
const SEEDED_DECLARATION = { declared: TOOLS_DECLARED_CAPABILITY, allowBackground: true } as const;

// A create input that names its label, provider and model, so the result can report them.
type ConnectionDraft = Parameters<OrbApi["connection"]["create"]["mutate"]>[0] & Pick<SeededStageConnection, "label" | "providerId" | "model">;

/** Resolve a choice before the stage boots, so a missing key refuses without a rebuild. The process env wins over the
 *  main checkout's `.env`. */
export function resolveStageConnectionSeed(choice: StageConnectionChoice): StageConnectionSeed {
  if (choice === STAGE_LOCAL_ENGINE) {
    const baseUrl = operatorKey(LOCAL_ENGINE_URL_ENV, readMainEnv())?.trim() ?? "";
    if (baseUrl === "") {
      throw new Error(
        `--stage-connection ${STAGE_LOCAL_ENGINE}: ${LOCAL_ENGINE_URL_ENV} is set in neither the environment nor the main checkout's ${MAIN_ENV_FILE}`,
      );
    }
    return { kind: "local", baseUrl };
  }
  const mainEnv = readMainEnv();
  if (isStageKeyChoice(choice)) {
    const value = operatorKey(choice, mainEnv);
    if (value === null) {
      throw new Error(`--stage-connection ${choice}: ${choice} is set in neither the environment nor the main checkout's ${MAIN_ENV_FILE}`);
    }
    return { kind: "key", name: choice, key: privateText(value) };
  }
  const parsed = stageProviderModelChoice(choice);
  if (parsed === null) {
    // Never echo the value: its model half may be a key typed in the wrong place.
    throw new Error("--stage-connection: not a provider:model pair this box's operator keys can seed");
  }
  for (const name of operatorKeyNamesForProvider(parsed.providerId)) {
    const value = operatorKey(name, mainEnv);
    if (value !== null) {
      return { kind: "provider-model", providerId: parsed.providerId, model: parsed.model, keyName: name, key: privateText(value) };
    }
  }
  const names = operatorKeyNamesForProvider(parsed.providerId);
  // The provider half is a builtin id; the model half stays a placeholder for the same reason.
  throw new Error(
    `--stage-connection ${parsed.providerId}:<model>: ${names.join(" and ")} are set in neither the environment nor the main checkout's ${MAIN_ENV_FILE}`,
  );
}

/** Create the seed's connection, or bring an earlier run's row (found by its label) to this draft, and point the owner's
 *  roles at it: chat for the local engine and a chat model, the image role for an image key, and the familiar's buddy
 *  role when the owner has hatched one and left it on. */
export async function seedStageConnection(api: OrbApi, seed: StageConnectionSeed): Promise<SeededStageConnection> {
  const draft = await draftFor(api, seed);
  const existing = (await api.connection.list.query()).find((connection) => connection.label === draft.label);
  const { model, credentialId, baseUrl } = draft;
  const connectionId =
    existing === undefined
      ? (await api.connection.create.mutate(draft)).id
      : (
          await api.connection.update.mutate({
            connectionId: existing.id,
            patch: { model, credentialId, baseUrl, declared: draft.declared, allowBackground: draft.allowBackground },
          })
        ).id;
  const task = seed.kind === "key" ? STAGE_HOSTED_CONNECTIONS[seed.name].task : LOCAL_ENGINE_TASK;
  await api.connection.setBinding.mutate({ task, connectionId });
  const tasks: StageBindingTask[] = [task];
  // A buddy role exists only once its owner hatched a familiar and left it on; before that the hatch itself binds the
  // model, so there is nothing to re-point. A row seeded for chat is the one the build loop can run on.
  const buddy = await api.buddy.status.query();
  if (task === LOCAL_ENGINE_TASK && buddy.hatched && buddy.on) {
    await api.connection.setBinding.mutate({ task: BUDDY_TASK, connectionId });
    tasks.push(BUDDY_TASK);
  }
  return { label: draft.label, providerId: draft.providerId, model: draft.model, tasks };
}

async function draftFor(api: OrbApi, seed: StageConnectionSeed): Promise<ConnectionDraft> {
  if (seed.kind === "local") {
    return await localEngineDraft(api, seed.baseUrl);
  }
  const { providerId, model } = seed.kind === "key" ? STAGE_HOSTED_CONNECTIONS[seed.name] : seed;
  const label = seed.kind === "key" ? `${STAGE_CONNECTION_LABEL_PREFIX} ${seed.name}` : `${STAGE_CONNECTION_LABEL_PREFIX} ${seed.providerId}:${seed.model}`;
  const keyName = seed.kind === "key" ? seed.name : seed.keyName;
  return await hostedDraft(api, { label, providerId, model, keyName, key: seed.key });
}

interface HostedDraftRequest {
  readonly label: string;
  readonly providerId: string;
  readonly model: string;
  /** The credential's label: the key NAME, so two choices that share a key share one credential row. */
  readonly keyName: ProviderKeyName;
  readonly key: PrivateText;
}

async function hostedDraft(api: OrbApi, request: HostedDraftRequest): Promise<ConnectionDraft> {
  const { label, providerId, model, keyName, key } = request;
  if (!(await api.credentials.storageStatus.query()).enabled) {
    throw new Error("credential storage is off on the stage, so it cannot hold a key");
  }
  const credentialLabel = `${STAGE_CONNECTION_LABEL_PREFIX} ${keyName}`;
  // A seed from an earlier run is re-keyed, so a rotated key, or one that replaces a revoked key, takes effect.
  const stored = (await api.credentials.list.query()).find((credential) => credential.provider === providerId && credential.label === credentialLabel);
  const credentialId =
    stored === undefined
      ? (await api.credentials.add.mutate({ provider: providerId, label: credentialLabel, key: key.reveal() })).id
      : (await api.credentials.replace.mutate({ credentialId: stored.id, key: key.reveal() })).id;
  return { label, providerId, credentialId, baseUrl: null, model, ...SEEDED_DECLARATION };
}

// A refusal other than the private-address one is rethrown to configureStage, which prints it as a STAGE ERROR.
async function localEngineDraft(api: OrbApi, baseUrl: string): Promise<ConnectionDraft> {
  const { model, contextLength } = await resolveLocalEngineModel(api, { baseUrl, fallbackModel: null, admit: true });
  return {
    label: LOCAL_ENGINE_LABEL,
    providerId: LOCAL_ENGINE_PROVIDER,
    credentialId: null,
    baseUrl,
    model,
    modelCheck: "listed",
    ...SEEDED_DECLARATION,
    // The window the row states is the one the engine's own list just answered with, never a fabricated size.
    declared: localEngineDeclaration(contextLength),
  };
}
