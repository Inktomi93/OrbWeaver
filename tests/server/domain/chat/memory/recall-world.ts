// The recall pipeline room: a transcript the production memory build digests, a scripted provider embedding edge and a physical rerank edge.
// Shared by the recall pipeline suite and the persistence suites that remove a stored row from the same room.

import { createCharacterSchema } from "@orb/contracts/character";
import type { MemoryItemKey, MemoryItemView, MemoryRecallCandidate, MemoryRecallSlice, MemoryRecallVerdict, MemoryView } from "@orb/contracts/chat";
import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY } from "@orb/contracts/identity";
import { CUSTOM_OPENAI_PROVIDER_ID, declaredCapabilitySchema, modelIdSchema, RERANK_REQUEST } from "@orb/contracts/inference";
import { resolveProseText } from "@orb/contracts/prose";
import type { StartWorkloadInput } from "@orb/contracts/workloads";
import type { ChatMemoryStrikeId } from "@orb/kit/ids";
import { makePromptConfig, present } from "@orb/testkit/iso";
import { expect } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  readRoomCanon,
  SECRET_BOX_TEST_KEY,
  SUMMARIZE_TRANSCRIPT_MARKER,
  summaryReply,
} from "@orb/testkit/node/composed";
import { z } from "zod";
import { wireOf } from "../scenario-physical.ts";

const RERANK_MODEL = modelIdSchema.parse("corpus-rerank");
const RERANK_WINDOW_TOKENS = 2048;
const TURN_INTENT = { maxContextTokens: 4096, maxOutputTokens: 64 } as const;
/** A window no history can fill: the whole transcript stays verbatim in the prompt. */
export const WHOLE_HISTORY_INTENT = { maxContextTokens: 400_000, maxOutputTokens: 64 } as const;
/** One scene per arc. A scene is two transcript lines, so with `blockSize` 2 each arc is one tier-0 block. */
export const ARCS = ["bath", "market", "duel", "shrine", "storm", "farewell"] as const;
export type Arc = (typeof ARCS)[number];
export const OFF_CORPUS = "elsewhere";
const FILLER_LINES = 10;
export const RECALL_STREAM_PASSWORD = "recall-phase-stream-password";
export const BLOCK_SIZE = 2;
export const FAN_OUT = 2;
export const STRADDLE_SCAN_WINDOWS = [0, 1, 2, 3, 4].map((step) => TURN_INTENT.maxContextTokens - step * 300);
const FILLER = "The caravan creaked on through the grey morning while the drivers argued about the weather and the oxen. ".repeat(18);
const VECTOR_WIDTH = CORPUS_EMBEDDING_VECTOR.length;
const EARLIER_PROBE_WEIGHT = 0.4;
const FILLER_AXIS = ARCS.length + 1;
const OFF_CORPUS_AXIS = ARCS.length;

export function probe(arc: Arc | typeof OFF_CORPUS): string {
  return `probe-${arc}.`;
}

function axisOf(name: string): number {
  const arc = ARCS.find((candidate) => candidate === name);
  return arc === undefined ? OFF_CORPUS_AXIS : ARCS.indexOf(arc);
}

function unit(axis: number, weight = 1): number[] {
  return Array.from({ length: VECTOR_WIDTH }, (_, index) => (index === axis ? weight : 0));
}

/** A probe in the text puts the vector on that arc's axis, later probes heavier; a digest names its own arc. */
export function embeddingFor(input: string): number[] {
  const probes = [...input.matchAll(/probe-([a-z]+)\./g)].map((match) => match[1] ?? OFF_CORPUS);
  if (probes.length > 0) {
    const sum = unit(FILLER_AXIS, 0);
    probes.forEach((name, index) => {
      sum[axisOf(name)] = (sum[axisOf(name)] ?? 0) + (index === probes.length - 1 ? 1 : EARLIER_PROBE_WEIGHT);
    });
    return sum;
  }
  const arc = ARCS.find((candidate) => input.includes(`-${candidate}.`));
  return unit(arc === undefined ? FILLER_AXIS : ARCS.indexOf(arc));
}

function lineText(arc: Arc): string {
  return `line-${arc}. They went on about the ${arc}.`;
}

/** One transcript line of `arc`'s scene, long enough that a few later lines push it out of the prompt's window. */
export function sceneLine(arc: Arc): string {
  return `${lineText(arc)} ${FILLER}`;
}

/** One long transcript line that names no arc, so its block is summarized as filler. */
export function fillerLine(index: number): string {
  return `Filler ${index}: ${FILLER}`;
}

function digestText(arc: Arc): string {
  return summaryReply({ anchor: `Arc ${arc}`, facts: `arc-${arc}. The ${arc} scene happened here.`, keywords: [arc] });
}

const rerankBodySchema = z.object({ model: z.literal(RERANK_MODEL), documents: z.array(z.string()) });

interface RecallWorld extends AsyncDisposable {
  readonly h: ChatRoot;
  /** The arc the scripted cross-encoder scores highest. */
  readonly rerankPrefers: (arc: Arc) => void;
  /** Run one production sweep to completion, as the sweeps that built this room did: the owner's, or `as`'s, which
   *  reaches the rooms `as` hosts. */
  readonly sweep: (input: StartWorkloadInput, as?: ChatRoot["owner"]) => Promise<void>;
  /** The sweeps that built this room, in order: they put the memory built so far in the active vector space. */
  readonly activate: (as?: ChatRoot["owner"]) => Promise<void>;
}

export interface World {
  readonly build: (config: {
    readonly mode: "off" | "mixA" | "mixB" | "mixC" | "tiered";
    readonly maxTier: number;
    readonly scout?: boolean;
    /** Serve the transport with its local sign-in, so a test can open the owner's event stream. */
    readonly signIn?: boolean;
    /** A case's own reply for a model body, or undefined to keep the scripted one ({@link generatedText}). */
    readonly replyFor?: (body: string) => string | undefined;
  }) => Promise<RecallWorld>;
}

// The consolidation prompt leads with this slot; its default text is the one production sends when the host sets no override.
const CONSOLIDATION_LEAD = resolveProseText("chat.memory.consolidationLead", {});

/** The facts the scripted consolidation reply carries. */
export const MERGED_FACTS = "The scenes merged into one arc.";
/** The storm arc's consolidation, told apart from the other merged arcs so the prompt shows which one it carries. */
export const STORM_ARC = "The storm arc was merged into one telling.";

export function generatedText(body: string): string {
  if (body.includes(CONSOLIDATION_LEAD)) {
    return summaryReply({ anchor: "Merged arc", facts: MERGED_FACTS, keywords: ["merged"] });
  }
  if (!body.includes(SUMMARIZE_TRANSCRIPT_MARKER)) {
    return "The keeper answers.";
  }
  const arc = ARCS.find((candidate) => body.includes(`line-${candidate}.`));
  return arc === undefined ? summaryReply({ anchor: "Filler", facts: "The caravan rested.", keywords: ["rest"] }) : digestText(arc);
}

export const world: World = {
  async build(config): Promise<RecallWorld> {
    let preferred: Arc = ARCS[0];
    const physical = createCorpusProviderExecution({
      modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL, RERANK_MODEL],
      embedding: embeddingFor,
      structuredReplies: CORPUS_STRUCTURED_REPLIES,
      images: [],
      chatText: (body) => config.replyFor?.(body) ?? generatedText(body),
    });
    await using construction = new AsyncDisposableStack();
    const h = construction.use(
      await createChatRoot({
        promptConfig: makePromptConfig({ params: TURN_INTENT }),
        providerFetch: async (input, init) => {
          const request = new Request(input, init);
          if (new URL(request.url).pathname !== "/v1/rerank") {
            return await physical.execute(request);
          }
          const body = rerankBodySchema.parse(await request.json());
          const results = body.documents.map((document, index) => ({ index, ["relevance_score"]: document.includes(`arc-${preferred}.`) ? 1 : 0 }));
          return Response.json({ results });
        },
        ...(config.signIn === true ? { server: { env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "deny" }, secretBoxKey: SECRET_BOX_TEST_KEY } } : {}),
        memoryEnabled: true,
        memoryDefaults: { mode: "mixB", blockSize: BLOCK_SIZE, verbatimWindow: 0, fanOut: FAN_OUT, maxTier: config.maxTier },
        characters: [
          createCharacterSchema.parse({ handle: "keeper", name: "Keeper", description: "The keeper of the caravan ledger." }),
          ...(config.scout === true ? [createCharacterSchema.parse({ handle: "scout", name: "Scout", description: "The scout who rides ahead." })] : []),
        ],
        ...(config.scout === true ? { group: { output: "per-speaker" as const, policy: "list" as const, cardScope: "scoped" as const } } : {}),
        transcript: [
          ...ARCS.flatMap((arc) => [0, 1].map(() => ({ role: "assistant" as const, content: sceneLine(arc) }))),
          ...Array.from({ length: FILLER_LINES }, (_, index) => ({ role: "assistant" as const, content: fillerLine(index) })),
        ],
      }),
    );
    const connection = await h.root.services.connection.create({
      principal: h.owner,
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      credentialId: null,
      baseUrl: CORPUS_PROVIDER_ENDPOINT,
      model: RERANK_MODEL,
      label: "Corpus reranker",
      allowBackground: true,
      declared: declaredCapabilitySchema.parse({
        kind: "rerank",
        rerank: { maxInputTokens: RERANK_WINDOW_TOKENS, input: ["text"], instructionAware: false },
        server: { detectServer: false, rerankPath: "/rerank", rerankRequest: RERANK_REQUEST.scoreParams },
      }),
    });
    await h.caller.connection.setBinding({ task: "rerank", connectionId: connection.id });
    const keeper = h.characters[0];
    if (keeper === undefined) {
      throw new Error("the recall world has no speaker");
    }
    // The warm-up turn builds the room's digests through the live memory pass; the sweeps put them in the active space.
    const built = await h.root.services.chat.forceCharacterTurn({ principal: h.owner, chatId: h.chatId, characterId: keeper.id });
    if (built.aborted) {
      throw new Error("the memory warm-up turn aborted");
    }
    await h.root.settleBackground();
    const lifetime = new AbortController();
    construction.defer(() => lifetime.abort());
    const runAdmittedWorkload = h.root.runAdmittedWorkload;
    if (runAdmittedWorkload === undefined) {
      throw new Error("the recall world has no admitted-workload driver");
    }
    const sweep = async (input: StartWorkloadInput, as: ChatRoot["owner"] = h.owner): Promise<void> => {
      const job = await h.root.services.workloads.start({ caller: as, ownerId: as.userId, mode: "singular", input });
      await runAdmittedWorkload(job.id, lifetime.signal);
    };
    const activation: readonly StartWorkloadInput[] = [
      { kind: "index", params: { source: "text" } },
      { kind: "memory-backfill", params: {} },
      { kind: "databank-reindex", params: { scope: { kind: "owner" }, mode: "chunk-embed" } },
    ];
    const activate = async (as?: ChatRoot["owner"]): Promise<void> => {
      for (const input of activation) {
        await sweep(input, as);
      }
    };
    await activate();
    // The build runs under mixB: a room with memory off has nothing to back fill. The case's own mode applies after it.
    await h.caller.settings.updateAppSettings({ partial: { memoryDefaults: { mode: config.mode } } });
    const kept = construction.move();
    return {
      h,
      rerankPrefers: (arc): void => {
        preferred = arc;
      },
      sweep,
      activate,
      [Symbol.asyncDispose]: () => kept.disposeAsync(),
    };
  },
};

export interface TurnIntent {
  readonly maxContextTokens: number;
  readonly maxOutputTokens: number;
}

export interface RecallRun {
  readonly trace: MemoryRecallSlice;
  readonly prompt: string;
}

/** A turn's context window and output ceiling are its preset's params: the default preset of the person whose turn
 *  runs carries them, laid over the preset's own. A person with no default preset gets one that carries them. */
export async function setTurnParams(h: ChatRoot, principal: ChatRoot["owner"], params: TurnIntent = TURN_INTENT): Promise<void> {
  const caller = await h.root.internalCallerFor(principal.userId);
  const { defaultPresetId } = (await caller.settings.getUserSettings()).config.seeds;
  if (defaultPresetId === null) {
    const preset = await caller.preset.create({ name: "Recall turns", kind: "custom", config: makePromptConfig({ params }) });
    await caller.settings.updateUserSettingsSection({ section: "seeds", patch: { defaultPresetId: preset.id } });
    return;
  }
  const preset = await caller.preset.get({ id: defaultPresetId });
  await caller.preset.update({ id: defaultPresetId, config: { ...preset.config, params: { ...preset.config.params, ...params } } });
}

/** Send one user line and read the single recall the turn recorded, with the prompt the chat model received. */
export async function recallTurn(h: ChatRoot, content: string, params: TurnIntent = TURN_INTENT): Promise<RecallRun> {
  await setTurnParams(h, h.owner, params);
  const before = h.root.app.recallRecorder.recent({ chatId: h.chatId }).at(-1)?.seq ?? 0;
  const { outcome, bodies } = await wireOf(h, () => h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content }));
  expect(outcome.aborted).toBe(false);
  const recalls = h.root.app.recallRecorder.recent({ chatId: h.chatId }).filter((record) => record.seq > before);
  expect(recalls).toHaveLength(1);
  const trace = recalls[0]?.trace;
  if (trace === undefined) {
    throw new Error("the turn recorded no recall");
  }
  const prompts = bodies.map((body) => JSON.stringify(body)).filter((body) => !body.includes(SUMMARIZE_TRANSCRIPT_MARKER));
  return { trace, prompt: present(prompts.at(-1)) };
}

export function admitted(trace: MemoryRecallSlice): readonly number[] {
  return trace.candidates.filter((candidate) => candidate.verdict === "admitted").map((candidate) => candidate.blockIdx);
}

export function verdicts(trace: MemoryRecallSlice, verdict: MemoryRecallVerdict): readonly MemoryRecallCandidate[] {
  return trace.candidates.filter((candidate) => candidate.verdict === verdict);
}

/** The block index an arc's digest sits at: the transcript lists the arcs in order, two lines each. */
export function blockOf(arc: Arc): number {
  return ARCS.indexOf(arc);
}

export const ask = (arc: Arc | typeof OFF_CORPUS): string => `Tell me about the scene. ${probe(arc)}`;

/** Two scenes in one query, the storm scene weighted first; both clear the floor, so both are admitted unstruck. */
export const BOTH = `Tell me about the scene. ${probe("bath")} ${probe("storm")}`;
export const RECALL_KNOBS = { minScore: 0.05, queryWindow: 1, keywordMatch: false } as const;

export function itemAt(view: MemoryView, tier: number, blockIdx: number): MemoryItemView {
  return present(view.items.find((item) => item.key.tier === tier && item.key.blockIdx === blockIdx));
}

export function sceneOf(view: MemoryView, arc: Arc): MemoryItemView {
  return itemAt(view, 0, blockOf(arc));
}

/** Strike `item` as the room's host and return the strike id the host's own view then carries on it: the wire answer to a strike names nothing. */
export async function strikeItem(h: ChatRoot, item: MemoryItemKey): Promise<ChatMemoryStrikeId> {
  await h.caller.chat.strikeMemory({ chatId: h.chatId, item });
  const view = await h.caller.chat.memoryView({ chatId: h.chatId });
  const struck = view.items.find(
    (candidate) => candidate.key.tier === item.tier && candidate.key.blockIdx === item.blockIdx && candidate.key.scopedCharacterId === item.scopedCharacterId,
  );
  return present(present(struck?.strike).strikeId);
}

/** Rebuild the room's memory after a canon change: the live pass after a turn, then the corpus sweep. */
export async function redigest(w: Pick<RecallWorld, "h" | "sweep">): Promise<void> {
  const keeper = present(w.h.characters[0]);
  const turn = await w.h.root.services.chat.forceCharacterTurn({ principal: w.h.owner, chatId: w.h.chatId, characterId: keeper.id });
  expect(turn.aborted).toBe(false);
  await w.h.root.settleBackground();
  await w.sweep({ kind: "memory-backfill", params: {} });
}

/** Rewrite the first transcript line of `arc`'s scene, keeping the marker the scripted summarizer keys on. */
export async function editScene(h: ChatRoot, arc: Arc): Promise<void> {
  const line = (await readRoomCanon(h.root, h.owner, h.chatId)).find((message) => message.content.includes(`line-${arc}.`));
  if (line === undefined) {
    throw new Error(`the room holds no ${arc} line`);
  }
  await h.root.services.chat.editMessage({ principal: h.owner, chatId: h.chatId, messageId: line.id, content: `line-${arc}. The ${arc} was told again.` });
}
