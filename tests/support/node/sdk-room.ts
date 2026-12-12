// A composed chat room whose native agent-sdk route spawns the one scripted child (`sdk-scripted-child.ts`). The SDK's
// Query, the production root and its accounting are real; only the executable's bytes are scripted. A policy room scripts
// the engine's turns and holds; a script room replays one reply file and reports raw cost and thinking.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { writeFile } from "node:fs/promises";
import type { ChatBusEvent } from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import type { UserIntent } from "@orb/contracts/preset";
import { CLAUDE_CONFIG_DIR_ENV } from "@orb/contracts/preset";
import type { JsonValue } from "@orb/kit/json";
import { jsonValueSchema } from "@orb/kit/json";
import { createSeededIds, present } from "../iso/index.ts";
import { readRoomCanon } from "./chat/canon.ts";
import type { CompactionMarker } from "./chat/compaction-marker.ts";
import { readCompactionMarker } from "./chat/compaction-marker.ts";
import type { ChatRoot, ChatRootOptions } from "./chat/composed.ts";
import { createChatRoot } from "./chat/composed.ts";
import { CORPUS_EMBED_MODEL, CORPUS_EMBEDDING_VECTOR, CORPUS_STRUCTURED_REPLIES, CORPUS_TEXT_MODEL, createCorpusProviderExecution } from "./corpus-provider.ts";
import type { TranscriptLine } from "./factories/chat.ts";
import type { ImportReceipt, ReplyReceipt, SdkPolicy, SdkReceipt, SdkScenario, SdkScriptedReply, TurnReceipt } from "./sdk-scenario.ts";
import {
  importReceiptSchema,
  receiptReader,
  replyReceiptSchema,
  SDK_ROOM_CREDENTIAL,
  SDK_ROOM_MODEL,
  sdkPolicySchema,
  sdkScriptedReplySchema,
  turnReceiptSchema,
} from "./sdk-scenario.ts";
import { scriptedSdkSpawner } from "./sdk-spawner.ts";
import { SECRET_BOX_TEST_KEY } from "./server.ts";
import { ownedTempDir } from "./temp-dir.ts";

export { SDK_ROOM_CREDENTIAL, SDK_ROOM_MARKER, SDK_ROOM_MODEL, SDK_ROOM_REPLY } from "./sdk-scenario.ts";

type SdkChild = ChildProcessWithoutNullStreams;

interface SdkRoomOptions extends Omit<ChatRootOptions, "providerFetch" | "transcript"> {
  readonly window?: number;
  /** The connection declares no window, so on a model no tier describes (`model`) the window is the kind floor's guess. */
  readonly windowGuessed?: true;
  /** A model id the connection names; the default is the curated one every agent-sdk case runs. */
  readonly model?: string;
}

export interface SdkPolicyRoomOptions extends SdkRoomOptions {
  /** Canon lines the room is born with, alternating owner and primary character. */
  readonly history?: number;
  readonly policy?: Partial<SdkPolicy>;
}

export interface SdkScriptRoomOptions extends SdkRoomOptions {
  /** The reply the child's first turn gives; `setReply` changes it between turns. */
  readonly script: SdkScriptedReply;
}

interface SdkRoomBase extends AsyncDisposable {
  readonly h: ChatRoot;
  readonly connection: Awaited<ReturnType<ChatRoot["root"]["services"]["connection"]["create"]>>;
  /** The physical children the root has spawned, and how many of them have closed. */
  readonly childCounts: () => { readonly spawned: number; readonly closed: number };
}

export interface SdkPolicyRoom extends SdkRoomBase {
  readonly receipts: readonly TurnReceipt[];
  readonly held: ReadonlySet<SdkChild>;
  /** Resolves when exactly `count` children are held: a child joins when its hold receipt arrives and leaves when it closes. */
  readonly whenHeld: (count: number) => Promise<void>;
  readonly setPolicy: (patch: Partial<SdkPolicy>) => void;
  readonly release: () => void;
  readonly turn: (intent?: UserIntent) => ReturnType<ChatRoot["root"]["services"]["chat"]["generate"]>;
  /** The checkpoint as the room's host reads it; pass the principal who holds the host seat after a handoff. */
  readonly marker: (host?: Principal) => Promise<CompactionMarker>;
  /** The stored seq of the room's nth canon row, counted from one; production owns the numbering. */
  readonly seqOfRow: (row: number) => Promise<number | undefined>;
  readonly warnings: () => Promise<Extract<ChatBusEvent, { type: "warning" }>[]>;
}

export interface SdkScriptRoom extends SdkRoomBase {
  readonly receipts: readonly ReplyReceipt[];
  /** The transcript each spawn was seeded with, as the child read it back from the materialized resume. */
  readonly imports: readonly ImportReceipt[];
  readonly setReply: (reply: SdkScriptedReply) => Promise<void>;
}

const SCRIPT_SEED: readonly TranscriptLine[] = [
  { role: "user", content: "An owned SDK seed." },
  { role: "assistant", content: "The prior assistant answers." },
];
const DEFAULT_WINDOW = 32_000;
const sdkRoomIds = createSeededIds();

// Alternating owner and primary-character lines; the import attributes each assistant line to the primary seat.
function engineHistory(through: number): readonly TranscriptLine[] {
  return Array.from({ length: through }, (_, index) => {
    const seq = index + 1;
    return { role: seq % 2 === 1 ? "user" : "assistant", content: `turn ${seq} — ${"lorem ipsum dolor sit amet ".repeat(8)}` };
  });
}

interface OpenSpec {
  readonly options: SdkRoomOptions;
  readonly transcript: readonly TranscriptLine[] | undefined;
  /** Read at each spawn, so a policy changed between turns reaches the next child. */
  readonly scenario: (runtime: string | undefined) => SdkScenario;
  readonly onSpawn?: (child: SdkChild) => void;
  readonly onReceipt: (receipt: SdkReceipt, child: SdkChild) => void;
}

interface OpenRoom {
  readonly h: ChatRoot;
  readonly connection: SdkRoomBase["connection"];
  readonly childCounts: SdkRoomBase["childCounts"];
}

// A child the root left running after it closed is a leak in the product, so it fails the case that owns the room.
function refuseLeakedChildren(
  construction: AsyncDisposableStack,
  children: readonly SdkChild[],
  closed: ReadonlySet<SdkChild>,
  closeReceipts: readonly Promise<void>[],
): void {
  construction.defer(async () => {
    const failures: Error[] = [];
    const live = children.filter((child) => !closed.has(child) && child.exitCode === null && child.signalCode === null);
    if (live.length > 0) {
      failures.push(new Error("the real SDK root left its physical child running"));
    }
    for (const child of live) {
      try {
        if (!child.kill("SIGTERM")) {
          failures.push(new Error("the owned SDK child refused its cleanup signal"));
        }
      } catch (error) {
        failures.push(new Error("the owned SDK cleanup signal failed", { cause: error }));
      }
    }
    await Promise.all(closeReceipts);
    if (failures.length > 0) {
      throw new AggregateError(failures, "the controlled SDK root did not release its physical children");
    }
  });
}

async function openSdkRoom(construction: AsyncDisposableStack, spec: OpenSpec): Promise<OpenRoom> {
  const { window = DEFAULT_WINDOW, windowGuessed, model = SDK_ROOM_MODEL, ...rootOptions } = spec.options;
  const spawn = scriptedSdkSpawner((input) => spec.scenario(input.env[CLAUDE_CONFIG_DIR_ENV]));
  const children: SdkChild[] = [];
  const closed = new Set<SdkChild>();
  const closeReceipts: Promise<void>[] = [];
  refuseLeakedChildren(construction, children, closed, closeReceipts);
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No agent-sdk test requests an HTTP generation.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      group: { output: "per-speaker", policy: "list", allowSelfResponses: true },
      ...rootOptions,
      ...(spec.transcript === undefined ? {} : { transcript: spec.transcript }),
      providerFetch: physical.execute,
      server: {
        secretBoxKey: SECRET_BOX_TEST_KEY,
        ids: sdkRoomIds,
        ...rootOptions.server,
        sdkSpawn: (input) => {
          const child = spawn(input);
          children.push(child);
          spec.onSpawn?.(child);
          closeReceipts.push(
            new Promise<void>((resolve) => {
              child.once("close", () => {
                closed.add(child);
                resolve();
              });
            }),
          );
          child.stderr.on(
            "data",
            receiptReader((receipt) => spec.onReceipt(receipt, child)),
          );
          return child;
        },
      },
    }),
  );
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: "claude-sub", key: SDK_ROOM_CREDENTIAL });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: "claude-sub",
    credentialId: credential.id,
    baseUrl: null,
    model,
    allowBackground: true,
    ...(windowGuessed === true ? {} : { declared: { kind: "generation", generation: { context: { window } } } }),
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  await h.root.services.stats.reconcile(h.owner.userId);
  return { h, connection, childCounts: () => ({ spawned: children.length, closed: closed.size }) };
}

async function policyRoom(options: SdkPolicyRoomOptions): Promise<SdkPolicyRoom> {
  await using construction = new AsyncDisposableStack();
  const { history = 0, policy: initialPolicy, ...rootOptions } = options;
  let policy = sdkPolicySchema.parse({ marker: "reply", foreground: "reply", inputTokens: 4, ...initialPolicy });
  const receipts: TurnReceipt[] = [];
  const held = new Set<SdkChild>();
  const released = new WeakSet<SdkChild>();
  const heldWaiters = new Set<{ readonly count: number; readonly resolve: () => void }>();
  const heldChanged = (): void => {
    for (const waiter of heldWaiters) {
      if (waiter.count === held.size) {
        heldWaiters.delete(waiter);
        waiter.resolve();
      }
    }
  };
  const { h, connection, childCounts } = await openSdkRoom(construction, {
    options: rootOptions,
    transcript: history === 0 ? undefined : engineHistory(history),
    scenario: (runtime) => ({ kind: "policy", policy, runtime }),
    onSpawn: (child) => {
      child.once("close", () => {
        held.delete(child);
        heldChanged();
      });
    },
    onReceipt: (receipt, child) => {
      if (receipt.kind !== "turn") {
        throw new Error(`a policy child reported a ${receipt.kind} receipt`);
      }
      receipts.push(turnReceiptSchema.parse(receipt));
      if (receipt.held) {
        held.add(child);
        heldChanged();
      }
    },
  });
  const release = (): void => {
    for (const child of held) {
      if (!released.has(child)) {
        released.add(child);
        child.kill("SIGUSR2");
      }
    }
  };
  construction.defer(release);
  const lifetime = construction.move();
  return {
    h,
    connection,
    childCounts,
    receipts,
    held,
    whenHeld: (count): Promise<void> => {
      if (held.size === count) {
        return Promise.resolve();
      }
      const reached = Promise.withResolvers<void>();
      heldWaiters.add({ count, resolve: reached.resolve });
      return reached.promise;
    },
    setPolicy: (patch): void => {
      policy = sdkPolicySchema.parse({ ...policy, ...patch });
    },
    release,
    turn: async (params): ReturnType<ChatRoot["root"]["services"]["chat"]["generate"]> => {
      if (params === undefined) {
        return await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });
      }
      // The knobs belong to this turn alone: the preset is put back so a later turn runs the room's own params.
      const id = present((await h.caller.settings.getUserSettings()).config.seeds.defaultPresetId);
      const preset = await h.caller.preset.get({ id });
      await h.caller.preset.update({ id, config: { ...preset.config, params: { ...preset.config.params, ...params } } });
      try {
        return await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });
      } finally {
        await h.caller.preset.update({ id, config: preset.config });
      }
    },
    marker: async (host = h.owner) => await readCompactionMarker(h.root, host, h.chatId),
    seqOfRow: async (row) => (await readRoomCanon(h.root, h.owner, h.chatId))[row - 1]?.seq,
    warnings: async () =>
      (await h.root.services.chat.replayChatEvents({ principal: h.owner, chatId: h.chatId })).flatMap(({ event }) => (event.type === "warning" ? [event] : [])),
    [Symbol.asyncDispose]: () => lifetime.disposeAsync(),
  };
}

async function scriptRoom(options: SdkScriptRoomOptions): Promise<SdkScriptRoom> {
  await using construction = new AsyncDisposableStack();
  const { script, ...rootOptions } = options;
  const scriptPath = `${await ownedTempDir(construction, "orb-sdk-room-")}/reply.json`;
  const setReply = async (reply: SdkScriptedReply): Promise<void> => {
    await writeFile(scriptPath, JSON.stringify(sdkScriptedReplySchema.parse(reply)));
  };
  await setReply(script);
  const receipts: ReplyReceipt[] = [];
  const imports: ImportReceipt[] = [];
  const { h, connection, childCounts } = await openSdkRoom(construction, {
    options: rootOptions,
    transcript: SCRIPT_SEED,
    scenario: (runtime) => ({ kind: "script", scriptPath, runtime }),
    onReceipt: (receipt) => {
      if (receipt.kind === "reply") {
        receipts.push(replyReceiptSchema.parse(receipt));
      } else if (receipt.kind === "import") {
        imports.push(importReceiptSchema.parse(receipt));
      } else {
        throw new Error("a script child reported a turn receipt");
      }
    },
  });
  const lifetime = construction.move();
  return { h, connection, childCounts, receipts, imports, setReply, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
}

/** A room over the scripted child: `script` replays one reply file; otherwise the policy scripts the engine's turns. */
export async function sdkRoom(options: SdkScriptRoomOptions): Promise<SdkScriptRoom>;
export async function sdkRoom(options?: SdkPolicyRoomOptions): Promise<SdkPolicyRoom>;
export async function sdkRoom(options: SdkScriptRoomOptions | SdkPolicyRoomOptions = {}): Promise<SdkScriptRoom | SdkPolicyRoom> {
  return "script" in options ? await scriptRoom(options) : await policyRoom(options);
}

/** The room's turn outcomes as the authenticated debug door serves them, after its recorder state is checked. */
export async function readDebugOutcomes(h: ChatRoot, debugToken: string): Promise<JsonValue[]> {
  const response = await h.root.http.request(`/api/_debug/wire/outcomes?chatId=${h.chatId}`, {
    headers: { "x-debug-token": debugToken },
  });
  if (response.status !== 200) {
    throw new Error(`the real debug outcome door answered ${response.status}`);
  }
  const body = jsonValueSchema.parse(await response.json());
  if (body === null || typeof body !== "object" || Array.isArray(body) || !Array.isArray(body["outcomes"])) {
    throw new Error("the real debug outcome response has no outcome list");
  }
  if (body["enabled"] !== true || body["count"] !== body["outcomes"].length) {
    throw new Error("the real debug outcome response disagrees with its own recorder state");
  }
  return body["outcomes"];
}
