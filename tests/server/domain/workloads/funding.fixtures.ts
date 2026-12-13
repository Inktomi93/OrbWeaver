import { createCharacterSchema } from "@orb/contracts/character";
import type { Principal, RequestPrincipal } from "@orb/contracts/identity";
import { refineryScorePayloadSchema } from "@orb/contracts/refinery";
import type { StartWorkloadInput, WorkloadRunnableRow } from "@orb/contracts/workloads";
import type { WorkloadId } from "@orb/kit/ids";
import { runWorkload } from "@orb/server/domain/workloads";
import type { ServerTestHarness, seedRecallRoom } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createQueueScanner,
  seedCorpusConnections,
} from "@orb/testkit/node/composed";

export const QUEUE_OBSERVATION_DELAY_MS = 60_000;
export const WORKLOAD_FUNDER_HEADER = "x-workload-funder";
export const DISTILL = { kind: "distill-characters", params: {} } satisfies StartWorkloadInput;

export async function fundedOwner(root: ServerTestHarness, principal: Principal): Promise<Awaited<ReturnType<typeof seedCorpusConnections>>> {
  const rows = await seedCorpusConnections(root, principal);
  await root.services.connection.update({
    principal,
    connectionId: rows.text.id,
    patch: { transport: { headers: { [WORKLOAD_FUNDER_HEADER]: principal.userId } } },
  });
  return rows;
}

export async function card(root: ServerTestHarness, principal: Principal): Promise<Awaited<ReturnType<ServerTestHarness["services"]["character"]["create"]>>> {
  return await root.services.character.create({
    principal,
    input: createCharacterSchema.parse({
      name: "Funding subject",
      handle: "funding-subject",
      description: "An authored paragraph about a traveller repairing the orbital loom.",
    }),
  });
}

type CorpusExecution = ReturnType<typeof createCorpusProviderExecution>;
type CorpusScript = Parameters<typeof createCorpusProviderExecution>[0];
interface FundingWire extends CorpusExecution {
  readonly funders: (string | null)[];
  readonly bodies: string[];
}
export interface HostedFundingRoom {
  readonly chatId: Awaited<ReturnType<typeof seedRecallRoom>>;
  readonly host: RequestPrincipal;
  readonly connectionId: Awaited<ReturnType<typeof seedCorpusConnections>>["embed"]["id"];
}

export function physicalWire(completion?: CorpusScript["completion"]): FundingWire {
  const physical = createCorpusProviderExecution({
    ...(completion === undefined ? {} : { completion }),
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: [...CORPUS_EMBEDDING_VECTOR],
    chatText: "The traveller repairs the loom.",
    structuredReplies: new Map([
      ...CORPUS_STRUCTURED_REPLIES,
      [
        "refinery_score",
        JSON.stringify(
          refineryScorePayloadSchema.parse({
            fieldScores: [{ field: "description", score: 7, strengths: "Clear motive.", weaknesses: "Sparse setting.", suggestions: "Name the habitat." }],
            overallScore: 7,
            priorityImprovements: ["Name the habitat."],
            summary: "The writing gives a concrete motive.",
          }),
        ),
      ],
    ]),
    images: [],
  });
  const funders: (string | null)[] = [];
  const bodies: string[] = [];
  const execute: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")) {
      funders.push(request.headers.get(WORKLOAD_FUNDER_HEADER));
      bodies.push(await request.clone().text());
    }
    return await physical.execute(request);
  };
  return { ...physical, execute, funders, bodies };
}

/** A sweep's structured retry, held. Once armed with a card's marker text, the first summarize request that carries it
 *  answers with no JSON, so the sweep retries that card; the retry is held until the caller's signal ends it, as a
 *  provider that never answers is. The promise `arm` returns settles when the retry arrives. */
export interface HeldRetryWire extends FundingWire {
  readonly arm: (marker: string) => Promise<void>;
}

export function heldRetryWire(): HeldRetryWire {
  let armed: { readonly marker: string; seen: number; readonly held: () => void } | null = null;
  const wire = physicalWire((body) =>
    armed !== null && armed.seen === 1 && body.includes(armed.marker) ? { text: "The card reads well.", toolCalls: [] } : undefined,
  );
  const execute: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (armed !== null && request.method === "POST" && (await request.clone().text()).includes(armed.marker)) {
      armed.seen += 1;
      if (armed.seen === 2) {
        armed.held();
        const { promise, reject } = Promise.withResolvers<never>();
        request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
        return await promise;
      }
    }
    return await wire.execute(request);
  };
  return {
    ...wire,
    execute,
    arm: (marker): Promise<void> => {
      const { promise, resolve } = Promise.withResolvers<void>();
      armed = { marker, seen: 0, held: resolve };
      return promise;
    },
  };
}

export async function executeAdmitted(root: ServerTestHarness, id: WorkloadId, signal: AbortSignal = new AbortController().signal): Promise<void> {
  const row = await root.services.workloads.get({ caller: null, id });
  if (row.poison) {
    throw new Error("admitted workload has malformed params");
  }
  await executeRow(root, row, signal);
}

export async function executeRow(root: ServerTestHarness, row: WorkloadRunnableRow, signal: AbortSignal = new AbortController().signal): Promise<void> {
  await runWorkload({ ...root.workloadExecution, heartbeatMs: 0, cancelPollMs: 0 }, row, signal);
}

export async function observeQueued(root: ServerTestHarness, id: WorkloadId): Promise<WorkloadRunnableRow> {
  const nextRunnable = createQueueScanner(root);
  let row = await nextRunnable(root.clock.now() + QUEUE_OBSERVATION_DELAY_MS, "sweep");
  while (row !== null && row.id !== id) {
    await executeRow(root, row);
    row = await nextRunnable(root.clock.now() + QUEUE_OBSERVATION_DELAY_MS, "sweep");
  }
  if (row === null) {
    throw new Error("admitted workload is absent from the actual queue");
  }
  return row;
}
