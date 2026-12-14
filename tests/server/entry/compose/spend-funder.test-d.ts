// Model work spends an `AdmittedFunder`, which only a read that proved an enabled account mints: the request
// Principal's `ownFunderOf`, the enabled read `admitFunder`, and the host consent read as its subtype. A raw `UserId`
// fails at every branded spend door, and no other id spelling stands in for the brand. A seam that resolves a
// connection for a funder takes the brand, never a Principal, so a stored-id resolver Principal cannot reach it.
import type { RoomRunAs } from "@orb/contracts/chat";
import type { CreateFromTextParams } from "@orb/contracts/databank";
import type { DocumentChunkStoreInput, MemoryEmbedSpace } from "@orb/contracts/embeddings";
import type { admitFunder, ownFunderOf, Principal } from "@orb/contracts/identity";
import type { PluginDocumentReads } from "@orb/contracts/plugin";
import type { RoleClientsFor } from "@orb/contracts/role-clients";
import type { CorpusParams, DocumentSearchParams, MemoryQueryOptions } from "@orb/contracts/search";
import type { requireWorkloadFunder, WorkloadRunContext } from "@orb/contracts/workloads";
import type { AdmittedFunder, ConsentingHostId, UserId, VerifiedUserId } from "@orb/kit/ids";
import { brandedId, createIdSource } from "@orb/kit/ids";
import type { AdminCardEmbedDeps } from "@orb/server/domain/admin";
import type { AutomationOps } from "@orb/server/domain/automation";
import type { ExtractQuietDeps } from "@orb/server/domain/chat";
import type { createResolveEmbeddingConnection, EmbeddingsService } from "@orb/server/domain/embeddings";
import type { createImageProviderOps } from "@orb/server/domain/imagery";
import type { ProfileDirImportDeps } from "@orb/server/domain/import";
import type { PluginHostOps } from "@orb/server/domain/plugin";
import type { createResolveStructuredBinding } from "@orb/server/domain/refinery";
import { expectTypeOf, test } from "vitest";
import type { createBuddyService } from "#server/domain/buddy/index.ts";
import type { PreviewTargetMoveOp } from "#server/ports/connection.needs.ts";
import type { ResolveEmbeddingConnectionOp } from "#server/ports/embeddings.needs.ts";
import type { CardTextStoreInput } from "#server/ports/embeddings.ts";
import type { SimilarCharactersParams } from "#server/ports/search.ts";

type RoleClientsFunder = Parameters<RoleClientsFor<AbortSignal>>[0];
type EncoderResolveOwner = Parameters<ResolveEmbeddingConnectionOp<unknown, AbortSignal>>[0];
type SummarizeFunder = Parameters<ExtractQuietDeps["summarize"]>[0];
type ImageResolveFunder = Parameters<ReturnType<typeof createImageProviderOps>["resolveGenerateImage"]>[0];
type BuddyResolveFunder = Parameters<Parameters<typeof createBuddyService>[0]["resolveBuddyConnection"]>[0];
type PrincipalOfSeam = (funder: AdmittedFunder) => Promise<Principal>;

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

test("a connection resolve for a funder takes the brand, and its Principal lookup keys on the brand", () => {
  expectTypeOf<ImageResolveFunder>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<BuddyResolveFunder>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<Parameters<typeof createImageProviderOps>[0]["principalOf"]>().toEqualTypeOf<PrincipalOfSeam>();
  expectTypeOf<Parameters<typeof createResolveEmbeddingConnection>[1]>().toEqualTypeOf<PrincipalOfSeam>();
  expectTypeOf<Parameters<typeof createResolveStructuredBinding>[0]["principalOf"]>().toEqualTypeOf<PrincipalOfSeam>();
});

test("a lane that spends a stored id's account names its funder", () => {
  expectTypeOf<Parameters<AutomationOps["imagery"]["generatePicture"]>[0]["authorUserId"]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<Parameters<PluginHostOps["imagery"]["generatePicture"]>[0]["authorUserId"]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<Parameters<PluginHostOps["databank"]["ingest"]>[0]["installerUserId"]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<ProfileDirImportDeps["funder"]>().toEqualTypeOf<AdmittedFunder>();
  expectTypeOf<CreateFromTextParams["funder"]>().toEqualTypeOf<AdmittedFunder>();
});

test("a resolver Principal cannot stand in for the funder of an image or familiar resolve", () => {
  const resolveAs = (principal: Principal): readonly [ImageResolveFunder, BuddyResolveFunder] => [
    // @ts-expect-error an image resolve spends the funder's connection, so it needs the admission proof, not a Principal
    principal,
    // @ts-expect-error the familiar's connection is its owner's, admitted by a fresh enabled read
    principal,
  ];
  expectTypeOf(resolveAs).toBeFunction();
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
