// Model work spends an `AdmittedFunder`, which only a read that proved an enabled account mints: the request
// Principal's `ownFunderOf`, the enabled read `admitFunder`, and the host consent read as its subtype. A raw `UserId`
// fails at every branded spend door, and no other id spelling stands in for the brand.
import type { RoomRunAs } from "@orb/contracts/chat";
import type {
  CardTextStoreInput,
  DocumentChunkStoreInput,
  MemoryEmbedSpace,
  PreviewTargetMoveOp,
  ResolveEmbeddingConnectionOp,
} from "@orb/contracts/embeddings";
import type { admitFunder, ownFunderOf } from "@orb/contracts/identity";
import type { PluginDocumentReads } from "@orb/contracts/plugin";
import type { RoleClientsFor } from "@orb/contracts/role-clients";
import type { CorpusParams, DocumentSearchParams, MemoryQueryOptions, SimilarCharactersParams } from "@orb/contracts/search";
import type { requireWorkloadFunder, WorkloadRunContext } from "@orb/contracts/workloads";
import type { AdmittedFunder, ConsentingHostId, UserId, VerifiedUserId } from "@orb/kit/ids";
import { brandedId, createIdSource } from "@orb/kit/ids";
import type { AdminCardEmbedDeps } from "@orb/server/domain/admin";
import type { ExtractQuietDeps } from "@orb/server/domain/chat";
import type { EmbeddingsService } from "@orb/server/domain/embeddings";
import { expectTypeOf, test } from "vitest";

type RoleClientsFunder = Parameters<RoleClientsFor<AbortSignal>>[0];
type EncoderResolveOwner = Parameters<ResolveEmbeddingConnectionOp<unknown, AbortSignal>>[0];
type SummarizeFunder = Parameters<ExtractQuietDeps["summarize"]>[0];

test("the mints are the only sources of the brand, and a consenting host is one", () => {
  expectTypeOf<ReturnType<typeof ownFunderOf>>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<Awaited<ReturnType<typeof admitFunder>>>().toEqualTypeOf<AdmittedFunder | null>();
  expectTypeOf<ReturnType<typeof requireWorkloadFunder>>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<ConsentingHostId>().toExtend<AdmittedFunder>();
  expectTypeOf<AdmittedFunder>().not.toExtend<ConsentingHostId>();
  expectTypeOf<AdmittedFunder>().toExtend<UserId>();
  expectTypeOf<UserId>().not.toExtend<AdmittedFunder>();
});

test("every branded spend door takes the brand", () => {
  expectTypeOf<RoleClientsFunder>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<Parameters<AdminCardEmbedDeps["roleClientsFor"]>[0]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<SummarizeFunder>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<EncoderResolveOwner>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<Parameters<PreviewTargetMoveOp<AbortSignal>>[0]["ownerId"]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<Parameters<EmbeddingsService["resolveGeneration"]>[0]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<MemoryEmbedSpace["ownerId"]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<CardTextStoreInput["ownerId"]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<DocumentChunkStoreInput["ownerId"]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<WorkloadRunContext["funderUserId"]>().toEqualTypeOf<AdmittedFunder | null>();
  expectTypeOf<RoomRunAs["funder"]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<Parameters<PluginDocumentReads<AbortSignal>["documents"]>[0]["installerUserId"]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<MemoryQueryOptions["ownerId"]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<CorpusParams["ownerId"]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<DocumentSearchParams["ownerId"]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<SimilarCharactersParams["ownerId"]>().toEqualTypeOf<AdmittedFunder>();
});

test("a raw user id cannot fund role clients, a summary or an encoder resolve", () => {
  const spend = (userId: UserId): readonly [RoleClientsFunder, SummarizeFunder, EncoderResolveOwner] => [
    // @ts-expect-error role clients spend the funder's connections, so they need the admission proof
    userId,
    // @ts-expect-error a summary is a paid generation on the funder's account
    userId,
    // @ts-expect-error an encoder resolve can wake and probe the owner's embedder
    userId,
  ];
  expectTypeOf(spend).toBeFunction();
});

test("no other id source builds the brand", () => {
  const forge = (verified: VerifiedUserId, spelled: UserId & { readonly funderAdmitted: true }): readonly AdmittedFunder[] => [
    // @ts-expect-error a session-verified id proves a sign-in, not an enabled account at spend time
    verified,
    // @ts-expect-error the brand's phantom key is private to the id module, so a spelled intersection is another type
    spelled,
    // @ts-expect-error a fresh user id carries no admission
    createIdSource().userId(),
    // @ts-expect-error the request-boundary parser brands a user id, never admission
    brandedId("UserId").parse("user"),
  ];
  expectTypeOf(forge).toBeFunction();
});
