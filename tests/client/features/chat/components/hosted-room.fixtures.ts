import type { ChatId, UserId } from "@orb/kit/ids";
import { routeAuthConfig, routeTrpc, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import type { CorpusPlayback } from "@orb/testkit/iso";
import { present } from "@orb/testkit/iso";
import type { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";

/** The reads the preset editor makes once a notice's door has opened it. */
export const PRESET_EDITOR_PROCEDURES = [
  "settings.getUserSettings",
  "sessions.me",
  "preset.get",
  "preset.update",
  "preset.list",
  "preset.resolveEffective",
  "preset.listUsage",
  "wordLists.list",
  "wordLists.status",
  "connection.resolveChatCapability",
  "connection.providersAvailable",
  "connection.list",
] as const;

type Harness = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;

/** A corpus room the owner hosts and `accepts` admits, read through the owner's own root. */
export async function findHostedRoom(host: Caller, accepts: (chatId: ChatId) => Promise<boolean> = () => Promise.resolve(true)): Promise<ChatId> {
  for (const room of (await host.chat.listChats({ limit: 100 })).items) {
    if ((await host.chat.getChat({ chatId: room.id })).viewerIsHost && (await accepts(room.id))) {
      return room.id;
    }
  }
  throw new Error("The corpus has no room the owner hosts that the case accepts");
}

/** A corpus room the owner hosts, with `procedures` answered by that owner's own root. */
export async function hostedRoom(
  root: Harness,
  page: Page,
  procedures: Parameters<typeof serveCorpusProcedures>[1],
): Promise<{ readonly chatId: ChatId; readonly host: Caller }> {
  const host = await root.internalCallerFor(root.ownerId);
  const chatId = await findHostedRoom(host);
  await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
  await routeTrpc(page, serveCorpusProcedures(host, procedures));
  return { chatId, host };
}

interface SharedRoom {
  readonly host: Caller;
  readonly memberId: UserId;
  readonly chatId: ChatId;
  /** The name of the room's one character, as the room states it. */
  readonly name: string;
}

/** A new room the owner hosts with one corpus character, so each send is one reply, and the corpus's shared member
 *  seated through the room's invite. */
export async function sharedRoom(root: Harness, corpus: CorpusPlayback): Promise<SharedRoom> {
  const memberId = corpus.memberIdentities?.sharedMember.viewer.userId;
  if (memberId === undefined) {
    throw new Error("The corpus has no shared member");
  }
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { localMultiUser: true } });
  // The multi-user toggle is read when a caller is built, so both callers are made after it is set.
  const host = await root.internalCallerFor(root.ownerId);
  const member = await root.internalCallerFor(memberId);
  const corpusRoom = await host.chat.getChat({ chatId: await findHostedRoom(host) });
  const characterId = present(corpusRoom.participants.find((person) => person.characterId !== null)?.characterId);
  const { chat } = await host.chat.startChat({ characterIds: [characterId], opening: "none" });
  const invite = await host.invites.createInvite({ chatId: chat.id, input: { maxUses: 1 } });
  await member.invites.redeemInvite({ token: invite.token });
  const room = await host.chat.getChat({ chatId: chat.id });
  return { host, memberId, chatId: room.id, name: present(room.participants.find((person) => person.characterId === characterId)?.displayName) };
}

/** Serve one room to `viewer`'s own browser, with `procedures` answered by that viewer's own root. The page's shell state
 *  is the case's to seed: its driver is a browser-world helper this Node-world module cannot import. */
export async function routeRoomAs(
  page: Page,
  {
    root,
    viewer,
    chatId,
    procedures,
  }: { readonly root: Harness; readonly viewer: UserId; readonly chatId: ChatId; readonly procedures: Parameters<typeof serveCorpusProcedures>[1] },
): Promise<void> {
  await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
  const caller = await root.internalCallerFor(viewer);
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, procedures),
    "stream.attach": ({ ref }) => (ref.channel === "chat" && ref.chatId !== chatId ? trpcError({ code: "NOT_FOUND" }) : null),
    "stream.detach": ({ ref }) => (ref.channel === "chat" && ref.chatId !== chatId ? trpcError({ code: "NOT_FOUND" }) : null),
  });
}
