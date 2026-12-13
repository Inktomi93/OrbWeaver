// The corpus actors, connections and recall room seeded through production verbs: the composed door's corpus seeds.
// This file may not import the rows tier; the corpus publication reads rows through `factories/rows/` captures.

import { createCharacterSchema } from "@orb/contracts/character";
import type { Principal, RequestPrincipal } from "@orb/contracts/identity";
import { CUSTOM_OPENAI_PROVIDER_ID, modelIdSchema, WIRE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { BUDDY_HATCH_PROMPT_NEVER } from "@orb/contracts/settings";
import type { ChatId, UserConnectionId, UserId } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { SECOND_HUMAN_HANDLE } from "@orb/tooling/seed";
import { makePromptConfig } from "../iso/preset-config.ts";
import { seedCorpusAccount } from "./corpus-auth.ts";
import { CORPUS_EMBED_MODEL, CORPUS_EMBEDDING_VECTOR, CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL } from "./corpus-provider.ts";
import { settleCorpusWorkloads } from "./corpus-workloads.ts";
import { backfillCustomBake } from "./factories/custom-backfill.ts";
import type { createServerHarness } from "./server.ts";

type ServerHarness = Awaited<ReturnType<typeof createServerHarness>>;
type CorpusCaller = Awaited<ReturnType<ServerHarness["internalCallerFor"]>>;
type CorpusTurn = Awaited<ReturnType<ServerHarness["services"]["chat"]["send"]>>;
type RecallRecord = ReturnType<ServerHarness["app"]["recallRecorder"]["recent"]>[number];

const RECALL_INTENT = { maxContextTokens: 2048, maxOutputTokens: 64 };

export interface SeedRecallCorpusOptions {
  readonly chatConnectionId: UserConnectionId;
  readonly embedConnectionId: UserConnectionId;
  readonly summarizeConnectionId: UserConnectionId;
  readonly beforeRecall?: () => void;
  /** Awaited once the memory workloads settle, before the recall turn; the rows twin captures memory here. */
  readonly afterSettle?: (chatId: ChatId) => Promise<void>;
}

export interface SeededRecallCorpus {
  readonly chatId: ChatId;
  readonly historyTurn: CorpusTurn;
  readonly first: CorpusTurn;
  readonly recalled: CorpusTurn;
  readonly jobs: Awaited<ReturnType<CorpusCaller["workloads"]["list"]>>;
  readonly traces: readonly RecallRecord["trace"][];
}

/** Author the room and host preset through their real public writes; `params` are the generation knobs the preset sends on every turn. */
export async function seedRecallRoom(caller: CorpusCaller, params?: UserIntent): Promise<ChatId> {
  const preset = await caller.preset.create({
    name: "Funding control preset",
    kind: "custom",
    ...(params === undefined ? {} : { config: makePromptConfig({ params }) }),
  });
  await caller.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
  const card = await caller.character.create({
    input: createCharacterSchema.parse({ handle: "funding-control", name: "Funding control", description: "A deterministic funding control." }),
  });
  return (await caller.chat.startChat({ characterIds: [card.id], opening: "none" })).chat.id;
}

/** Produce memory through actual turns and workers; only fresh, owner-parsed recall traces are captured. */
export async function seedRecallCorpus(root: ServerHarness, options: SeedRecallCorpusOptions): Promise<SeededRecallCorpus> {
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.settings.updateUserSettingsSection({ section: "memory", patch: { enabled: true } });
  await caller.settings.updateAppSettings({ partial: { memoryDefaults: { mode: "mixB", maxTier: 0 } } });
  const chatId = await seedRecallRoom(caller, RECALL_INTENT);
  await caller.chat.setGroupConfig({ chatId, config: { output: "per-speaker", cardScope: "scoped", policy: "list" } });
  await caller.connection.setBinding({ task: "chat", connectionId: options.chatConnectionId });
  await caller.connection.setBinding({ task: "summarize", connectionId: options.summarizeConnectionId });
  await caller.connection.setBinding({ task: "embed", connectionId: options.embedConnectionId });
  const principal = await root.principalFor(root.ownerId);
  const historyTurn = await root.services.chat.send({ principal, chatId, content: "Witness the opening ledger scene." });
  if (historyTurn.aborted || historyTurn.messages.length === 0) {
    throw new Error("synthetic recall corpus produced no completed history turn");
  }
  // The turn's detached memory build would otherwise draw seeded ids beside the next writes, in an order the I/O timing picks.
  await root.settleBackground();
  for (let seq = 0; seq < 16; seq += 1) {
    await caller.chat.commitMessage({
      chatId,
      timeZone: UTC_TIME_ZONE,
      content: `Funding memory scene ${seq}: ${"The ledger records the remembered scene and its witnesses. ".repeat(32)}`,
    });
  }
  const first = await root.services.chat.send({ principal, chatId, content: "Remember the ledger." });
  if (first.aborted || first.messages.length === 0) {
    throw new Error("synthetic recall corpus produced no completed first turn");
  }
  await root.settleBackground();
  const started = [
    await caller.workloads.start({ input: { kind: "index", params: { source: "text" } }, mode: "singular" }),
    await caller.workloads.start({ input: { kind: "memory-backfill", params: {} }, mode: "singular" }),
    await caller.workloads.start({ input: { kind: "databank-reindex", params: { scope: { kind: "owner" }, mode: "chunk-embed" } }, mode: "singular" }),
  ];
  const jobs = await settleCorpusWorkloads(root, caller, started);
  await options.afterSettle?.(chatId);
  const previous = new Set(root.app.recallRecorder.recent({ chatId }).map((record) => record.seq));
  options.beforeRecall?.();
  const recalled = await root.services.chat.send({ principal, chatId, content: "Which remembered scene held the ledger?" });
  if (recalled.aborted || recalled.messages.length === 0) {
    throw new Error("synthetic recall corpus produced no completed scoped recall turn");
  }
  const traces = root.app.recallRecorder
    .recent({ chatId })
    .filter((record) => !previous.has(record.seq))
    .map((record) => record.trace);
  if (!traces.some((trace) => trace.queryEmbedded && trace.poolSize > 0)) {
    throw new Error("synthetic recall corpus produced no fresh nonempty recall trace");
  }
  return { chatId, historyTurn, first, recalled, jobs, traces };
}

export interface CorpusActors {
  readonly owner: RequestPrincipal;
  readonly secondUserId: Awaited<ReturnType<ServerHarness["app"]["sessions"]["ensureUser"]>>;
  readonly connections: Awaited<ReturnType<typeof seedCorpusConnections>>;
}

/** Configure actual actors and hosted execution bindings through their owners, not a runtime resolver substitute. */
export async function seedCorpusActors(root: ServerHarness, freshAccount = false): Promise<CorpusActors> {
  const owner = await root.requestPrincipalFor(root.ownerId);
  await root.services.settings.updateAppSettings({ principal: owner, partial: { privateEndpointAllowlist: [new URL(CORPUS_PROVIDER_ENDPOINT).hostname] } });
  const connections = await seedCorpusConnections(root, owner);
  const secondUserId = freshAccount
    ? (await seedCorpusAccount(root)).userId
    : await root.app.sessions.ensureUser(brandedId("Handle").parse(SECOND_HUMAN_HANDLE));
  await seedCorpusConnections(root, await root.principalFor(secondUserId));
  return { owner, secondUserId, connections };
}

/**
 * Answer the buddy's hatch prompt "never" as each account, through its own caller. The prompt opens over the shell of
 * every account that has not hatched, so a journey that signs in as one would start on it. The notification reader
 * hatches in the notifications seeder, and a hatched buddy never prompts, so it is not listed.
 */
export async function silenceCorpusHatchPrompt(root: ServerHarness, userIds: readonly UserId[]): Promise<void> {
  for (const userId of userIds) {
    // A write through an internal caller waits for the detached work the one before it started.
    await root.settleBackground();
    const caller = await root.internalCallerFor(userId);
    await caller.settings.updateUserSettingsSection({ section: "buddy", patch: { hatchPrompt: BUDDY_HATCH_PROMPT_NEVER } });
  }
}

type CorpusConnectionView = Awaited<ReturnType<ServerHarness["services"]["connection"]["create"]>>;

export interface CorpusConnections {
  readonly embed: CorpusConnectionView;
  readonly text: CorpusConnectionView;
}

/** The model id of the second embedding encoder a case adds beside the corpus encoder. */
export const CORPUS_ALTERNATE_EMBED_MODEL = modelIdSchema.parse(`${CORPUS_EMBED_MODEL}-alternate`);

/** One embedding connection on the corpus endpoint, unbound: the declaration every corpus encoder carries, over the model it names
 *  and the inputs it takes. A different model is a different encoder identity, so binding it moves the owner's embedding space. */
export function seedEmbeddingConnection(
  root: ServerHarness,
  principal: Principal,
  options: { readonly model: string; readonly input?: readonly ("text" | "image")[] },
): Promise<CorpusConnectionView> {
  return root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: options.model,
    allowBackground: true,
    // A Custom connection states the image route its server takes; the row bakes none.
    declared: backfillCustomBake({
      kind: "embedding",
      embedding: { dims: CORPUS_EMBEDDING_VECTOR.length, maxInputTokens: 8192, ...(options.input === undefined ? {} : { input: [...options.input] }) },
      server: { detectServer: false },
    }),
  });
}

/** Configure explicit physical corpus models through real owner admission; no runtime/role resolver is replaced. */
export async function seedCorpusConnections(root: ServerHarness, principal: Principal): Promise<CorpusConnections> {
  const embed = await seedEmbeddingConnection(root, principal, { model: CORPUS_EMBED_MODEL });
  const text = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text", "image"], context: { window: 32_000 }, output: { structured: ["schema"] } },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { structuredMode: "guided-decoding" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { structuredMode: "guided-decoding" } },
      ],
    },
  });
  await root.services.connection.setBinding({ principal, task: "embed", connectionId: embed.id });
  await root.services.connection.setBinding({ principal, task: "chat", connectionId: text.id });
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: text.id });
  await root.services.connection.setBinding({ principal, task: "imageEmbed", connectionId: null });
  return { embed, text };
}
