// The embeddings domain's connection resolve: the owner's bound encoder, frozen into the credential-free snapshot
// a generation is minted from and embeds through. Kept apart from the keystone so the embeddings suites run this
// exact resolve instead of copies.

import type { EmbeddingTask } from "@orb/contracts/embeddings";
import type { Principal } from "@orb/contracts/identity";
import type { UserConnection } from "@orb/contracts/inference";
import { ENCODER_IDENTITY_NO_API } from "@orb/contracts/inference";
import type { EmbedResult, SoleEmbedResult } from "@orb/contracts/providers";
import type { ImageEmbedInput } from "@orb/contracts/role-clients";
import type { Resolved } from "@orb/inference";
import type { UserConnectionId, UserId } from "@orb/kit/ids";
import type { NonBlankText } from "@orb/kit/strings";
import { isUnresolvableBinding } from "#primitives/embedding-generation";
import type { EmbeddingRuntime } from "../contract/runtime-connection.ts";
import type { EmbeddingConnectionSnapshot, ResolveEmbeddingConnection, SoleImageTextInput } from "../contract/service.ts";

/** The op's call bag, read off the op so the shape has one home. */
type ResolveCall = Parameters<ResolveEmbeddingConnection>[2];

function isResolvedTask<T extends Resolved["task"]>(candidate: Resolved, task: T): candidate is Resolved<T> {
  return candidate.task === task;
}

/**
 * An EXPLICIT `connectionId` whose connection can no longer resolve answers `null` (the generation's own connection is
 * gone); an implicit resolve rethrows, because "no binding" is the caller's typed refusal to surface, never a silent
 * null. Any other failure rethrows on both forms.
 */
export function createResolveEmbeddingConnection(runtime: EmbeddingRuntime, principalOf: (userId: UserId) => Promise<Principal>): ResolveEmbeddingConnection {
  // The funnel turns the caller's knobs into the wire's: dimensions, input type and instruction.
  const embedKnobsOf = (
    encoderConnection: Resolved<"embed">,
    opts: Parameters<EmbeddingConnectionSnapshot["embed"]>[1],
  ): Pick<Parameters<typeof runtime.executor.embed>[0], "dimensions" | "inputType" | "instruction"> => {
    if (encoderConnection.capability.kind !== "embedding") {
      throw new Error("text embed connection has a non-embedding capability");
    }
    const knobs = runtime.funnel.embed(opts, encoderConnection.capability.embedding);
    return {
      ...(knobs.dimensions === undefined ? {} : { dimensions: knobs.dimensions }),
      ...(knobs.inputType === undefined ? {} : { inputType: knobs.inputType }),
      ...(knobs.instruction === undefined ? {} : { instruction: knobs.instruction }),
    };
  };
  const executeEmbed = (
    encoderConnection: Resolved<"embed">,
    input: string | readonly string[],
    opts: Parameters<EmbeddingConnectionSnapshot["embed"]>[1],
  ): Promise<EmbedResult> => runtime.executor.embed({ connection: encoderConnection, input, ...embedKnobsOf(encoderConnection, opts), signal: opts.signal });
  const executeEmbedSole = (
    encoderConnection: Resolved<"embed">,
    input: NonBlankText,
    opts: Parameters<EmbeddingConnectionSnapshot["embed"]>[1],
  ): Promise<SoleEmbedResult> =>
    runtime.executor.embedSole({ connection: encoderConnection, input, ...embedKnobsOf(encoderConnection, opts), signal: opts.signal });
  // A stated instruction replaces the wire's cookbook default, so the capability gate has to run on this path too.
  const honouredImageInput = (input: ImageEmbedInput, connection: Resolved): ImageEmbedInput =>
    input.instruction === undefined || connection.capability.kind !== "embedding"
      ? input
      : { ...input, instruction: runtime.funnel.embed({ instruction: input.instruction }, connection.capability.embedding).instruction };
  const honouredSoleImageInput = (input: SoleImageTextInput, connection: Resolved): SoleImageTextInput =>
    input.instruction === undefined || connection.capability.kind !== "embedding"
      ? input
      : { ...input, instruction: runtime.funnel.embed({ instruction: input.instruction }, connection.capability.embedding).instruction };
  const snapshotOf = (generationConnection: Resolved): EmbeddingConnectionSnapshot => ({
    connectionId: generationConnection.connectionId,
    providerId: generationConnection.providerId,
    model: generationConnection.model,
    capability: generationConnection.capability,
    facts: generationConnection.facts,
    api: generationConnection.api ?? ENCODER_IDENTITY_NO_API,
    wire: generationConnection.wire,
    baseUrl: generationConnection.baseUrl,
    features: generationConnection.features,
    extras: generationConnection.extras,
    transport: generationConnection.transport,
    execution: runtime.embeddingExecution(generationConnection),
    embed: (input, opts): ReturnType<EmbeddingConnectionSnapshot["embed"]> => {
      if (!isResolvedTask(generationConnection, "embed") || generationConnection.capability.kind !== "embedding") {
        throw new Error("generation is not a text embed connection");
      }
      return executeEmbed(generationConnection, input, opts);
    },
    embedSole: (input, opts): ReturnType<EmbeddingConnectionSnapshot["embedSole"]> => {
      if (!isResolvedTask(generationConnection, "embed") || generationConnection.capability.kind !== "embedding") {
        throw new Error("generation is not a text embed connection");
      }
      return executeEmbedSole(generationConnection, input, opts);
    },
    imageEmbedSole: (input, opts): ReturnType<EmbeddingConnectionSnapshot["imageEmbedSole"]> => {
      if (!isResolvedTask(generationConnection, "imageEmbed")) {
        throw new Error("generation is not an image embed connection");
      }
      return runtime.executor.imageEmbedSole({
        connection: generationConnection,
        input: honouredSoleImageInput(input, generationConnection),
        signal: opts.signal,
      });
    },
    imageEmbed: (input, opts): ReturnType<EmbeddingConnectionSnapshot["imageEmbed"]> => {
      if (!isResolvedTask(generationConnection, "imageEmbed")) {
        throw new Error("generation is not an image embed connection");
      }
      return runtime.executor.imageEmbed({
        connection: generationConnection,
        input: honouredImageInput(input, generationConnection),
        signal: opts.signal,
      });
    },
  });
  // The overloads are the op's own: only an explicit id with no previewed connection can answer `null`.
  function resolveConnection(
    ownerId: UserId,
    task: EmbeddingTask,
    call: ResolveCall & ({ readonly connectionId?: undefined } | { readonly connectionId: UserConnectionId; readonly previewConnection: UserConnection }),
  ): Promise<EmbeddingConnectionSnapshot>;
  function resolveConnection(ownerId: UserId, task: EmbeddingTask, call: ResolveCall): Promise<EmbeddingConnectionSnapshot | null>;
  async function resolveConnection(
    ownerId: UserId,
    task: EmbeddingTask,
    { signal, connectionId, previewConnection }: ResolveCall,
  ): Promise<EmbeddingConnectionSnapshot | null> {
    const principal = await principalOf(ownerId);
    let outcome: Awaited<ReturnType<typeof runtime.resolve>>;
    try {
      outcome = await runtime.resolve({
        task,
        principal,
        signal,
        reach: "full",
        ...(connectionId === undefined ? {} : { connectionId }),
        ...(previewConnection === undefined ? {} : { previewConnection }),
      });
    } catch (error) {
      if (connectionId === undefined || previewConnection !== undefined || !isUnresolvableBinding(error)) {
        throw error;
      }
      return null;
    }
    return snapshotOf(outcome.resolved);
  }
  return resolveConnection;
}
