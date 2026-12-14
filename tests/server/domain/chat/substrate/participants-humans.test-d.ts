// Work on a room host's account takes a `ConsentingHostId`, which only the consent read mints. A raw `UserId` fails
// at a connection resolve, a picture spend, a memory embed-space resolve, the digest search and its query embed, and
// the memory vector stores. An admitted funder is not consent either, and no other id spelling stands in for the brand.

import type { ResolveMemoryEmbedSpaceOp } from "@orb/contracts/embeddings";
import type { AdmittedFunder, ChatId, ConsentingHostId, UserId, VerifiedUserId } from "@orb/kit/ids";
import { brandedId, createIdSource } from "@orb/kit/ids";
import type {
  ChatServiceDeps,
  createChatMemorySearchOps,
  createChatRoomInputs,
  createLoadConsentingHostUserId,
  ImageryRoomAccessDeps,
} from "@orb/server/domain/chat";
import type { createMemoryEmbeddingOps, EmbeddingsAssemblyContext } from "@orb/server/domain/embeddings";
import { expectTypeOf, test } from "vitest";
import type { MemoryDigestInput, StoreSegmentParams } from "#server/ports/chat.needs.ts";

type ResolveArgs = Parameters<ChatServiceDeps["resolveConnection"]>[0];
type RunAs = Parameters<ImageryRoomAccessDeps["resolveHostPrincipal"]>[0];
type EmbedSpaceOwner = Parameters<ResolveMemoryEmbedSpaceOp>[0];
type DigestSearchHost = Parameters<ReturnType<typeof createChatMemorySearchOps>["searchDigests"]>[0]["ownerId"];
type DigestQueryEmbedOwner = Parameters<Parameters<typeof createChatMemorySearchOps>[0]["digests"]>[0]["ownerId"];
type DigestStoreOwner = MemoryDigestInput["ownerId"];
type SegmentStoreOwner = StoreSegmentParams["ownerId"];
type StoreGuardHost = Awaited<ReturnType<Parameters<typeof createMemoryEmbeddingOps>[0]["resolveConsentingHostUserId"]>>;
type PruneHost = Awaited<ReturnType<EmbeddingsAssemblyContext["resolveConsentingHostUserId"]>>;
type RoomSettingsHost = NonNullable<Awaited<ReturnType<Parameters<typeof createChatRoomInputs>[0]["readPresentHostUserId"]>>>;

test("the consent read is the source of the brand and the doors take only it", () => {
  type Consented = Awaited<ReturnType<ReturnType<typeof createLoadConsentingHostUserId>>>;
  expectTypeOf<Consented>().toEqualTypeOf<ConsentingHostId | null>();
  // The vector stores re-read the room's host per write to catch a host who left or was disabled mid-sweep; a
  // presence-only read would keep spending a disabled host's encoder.
  expectTypeOf<StoreGuardHost>().toEqualTypeOf<ConsentingHostId | null>();
  // A memory prune resolves the host's target generation, which can probe the encoder.
  expectTypeOf<PruneHost>().toEqualTypeOf<ConsentingHostId | null>();
  expectTypeOf<ResolveArgs["funderUserId"]>().toEqualTypeOf<ConsentingHostId>();
  expectTypeOf<RunAs>().toEqualTypeOf<ConsentingHostId>();
  expectTypeOf<EmbedSpaceOwner>().toEqualTypeOf<ConsentingHostId>();
  expectTypeOf<DigestSearchHost>().toEqualTypeOf<ConsentingHostId>();
  expectTypeOf<DigestQueryEmbedOwner>().toEqualTypeOf<ConsentingHostId>();
  expectTypeOf<DigestStoreOwner>().toEqualTypeOf<ConsentingHostId>();
  expectTypeOf<SegmentStoreOwner>().toEqualTypeOf<ConsentingHostId>();
  // The proof widens to the plain id every read takes, never the reverse.
  expectTypeOf<ConsentingHostId>().toExtend<UserId>();
  expectTypeOf<UserId>().not.toExtend<ConsentingHostId>();
});

test("a raw user id cannot fund a room host's connection, picture, memory embed space, digest search or vector store", () => {
  const spend = (
    userId: UserId,
    chatId: ChatId,
  ): readonly [ResolveArgs, RunAs, EmbedSpaceOwner, DigestSearchHost, DigestQueryEmbedOwner, DigestStoreOwner, SegmentStoreOwner] => [
    // @ts-expect-error a connection resolve on a room host's account needs the consent proof
    { funderUserId: userId, chatId },
    // @ts-expect-error a picture runs as a room host only with the consent proof
    userId,
    // @ts-expect-error a memory embed-space resolve can probe the host's encoder, so it needs the consent proof
    userId,
    // @ts-expect-error the digest search embeds the recall query on the host's encoder, so it needs the consent proof
    userId,
    // @ts-expect-error the query embed the digest search runs spends the host's encoder
    userId,
    // @ts-expect-error a digest vector write spends the host's encoder
    userId,
    // @ts-expect-error a segment vector write spends the host's encoder
    userId,
  ];
  expectTypeOf(spend).toBeFunction();
});

test("an admitted funder is not a room host's consent at the memory doors", () => {
  const spend = (funder: AdmittedFunder): readonly [DigestSearchHost, DigestQueryEmbedOwner, DigestStoreOwner, SegmentStoreOwner] => [
    // @ts-expect-error a caller's own admission does not prove the room host consents
    funder,
    // @ts-expect-error a caller's own admission does not prove the room host consents
    funder,
    // @ts-expect-error a caller's own admission does not prove the room host consents
    funder,
    // @ts-expect-error a caller's own admission does not prove the room host consents
    funder,
  ];
  expectTypeOf(spend).toBeFunction();
});

test("the room settings reads take the present host from an un-gated read, which never stands in for consent", () => {
  expectTypeOf<RoomSettingsHost>().toEqualTypeOf<UserId>();
  const spend = (host: RoomSettingsHost): DigestSearchHost =>
    // @ts-expect-error the present host the settings reads resolve is not consent, so it cannot fund the digest search
    host;
  expectTypeOf(spend).toBeFunction();
});

test("no other id source builds the brand", () => {
  const forge = (verified: VerifiedUserId, spelled: UserId & { readonly hostConsented: true }): readonly ConsentingHostId[] => [
    // @ts-expect-error a session-verified id is not host consent
    verified,
    // @ts-expect-error the brand's phantom key is private to the id module, so a spelled intersection is another type
    spelled,
    // @ts-expect-error a fresh user id carries no consent
    createIdSource().userId(),
    // @ts-expect-error the request-boundary parser brands a user id, never consent
    brandedId("UserId").parse("user"),
  ];
  expectTypeOf(forge).toBeFunction();
});
