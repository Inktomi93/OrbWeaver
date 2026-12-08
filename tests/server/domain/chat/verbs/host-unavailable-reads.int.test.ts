// A member's composer reads in a room whose host is disabled: the send-availability read answers unavailable with the
// host-unavailable cause, the next-turn connection read describes no binding, and none of them reads the disabled
// host's connection. A stranger and an unknown room read the same plain not found, with no cause, on those two reads
// and on the context-fit read. Re-enabling the host restores the endpoint's verdict. The member's attach offer is empty
// while the host cannot run a turn.
// @subject packages/server/src/domain/chat/verbs/read.ts

import { PDF_MIME, WAV_MIME } from "@orb/contracts/assets";
import { TURN_HOST_UNAVAILABLE_OP_CODE } from "@orb/contracts/chat";
import { CSRF_HEADER } from "@orb/contracts/identity";
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { ChatId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { AuthModeRoot, SignedIn } from "@orb/testkit/node/auth";
import { createAuthModeRoot, mintMember, signIn } from "@orb/testkit/node/auth";
import { seedChat, seedChatInvite, seedInvitedChatParticipant, servePhysicalPeer } from "@orb/testkit/node/composed";
import { z } from "zod";

const ENGINE_PROVIDER = VLLM_PROVIDER_ID;
const ENGINE_MODEL = "room-model";
const AVAILABILITY_ROUTE = "/api/trpc/chat.checkSendAvailability";
const CONTEXT_FIT_ROUTE = "/api/trpc/chat.previewContextFit";
const ROOM_INPUT_ROUTE = "/api/trpc/chat.getRoomInput";
const ENGINE_WINDOW = 32_000;
const ENDPOINT_DOWN_STATUS = 503;
const answerSchema = z.union([
  z.strictObject({ result: z.strictObject({ data: z.unknown() }) }),
  z.strictObject({ error: z.looseObject({ message: z.string(), data: z.looseObject({ code: z.string(), reason: z.string().optional() }) }) }),
]);

// Well past the window in which availability reads share one endpoint verdict, so every read below asks afresh.
const PAST_SHARED_VERDICT_MS = 60_000;

type WireAnswer = z.infer<typeof answerSchema>;

async function readOverWire(root: AuthModeRoot, who: SignedIn, route: string, chatId: ChatId): Promise<WireAnswer> {
  root.timers.advance(PAST_SHARED_VERDICT_MS);
  const response = await root.http.request(route, {
    method: "POST",
    headers: { ...who.headers, [CSRF_HEADER]: "1", "content-type": "application/json" },
    body: JSON.stringify({ chatId }),
  });
  return answerSchema.parse(await response.json());
}

interface DisabledHostRoom extends AsyncDisposable {
  readonly root: AuthModeRoot;
  readonly room: ChatId;
  readonly asPlayer: SignedIn;
  /** Every path the host's endpoint has been asked for. */
  readonly dialled: readonly string[];
  readonly setHostEnabled: (enabled: boolean) => Promise<unknown>;
  /** Whether the host's endpoint answers its model listing, or fails as an engine that went away does. */
  readonly setEndpointUp: (up: boolean) => void;
}

/** A local-mode room hosted by a second account whose chat role is bound to a loopback engine, with a third seated. */
async function disabledHostRoom(): Promise<DisabledHostRoom> {
  const dialled: string[] = [];
  let endpointUp = true;
  const answer = (request: Request): Promise<Response> => {
    dialled.push(new URL(request.url).pathname);
    return Promise.resolve(
      endpointUp ? Response.json({ object: "list", data: [{ id: ENGINE_MODEL, object: "model" }] }) : new Response(null, { status: ENDPOINT_DOWN_STATUS }),
    );
  };
  await using construction = new AsyncDisposableStack();
  const engineOrigin = construction.use(await servePhysicalPeer(answer)).origin;
  const root = construction.use(await createAuthModeRoot("local", { providerFetch: fetch }));
  const admin = await root.principalFor(root.ownerId);
  const host = await mintMember(root);
  const player = await mintMember(root);
  const hostPrincipal = await root.principalFor(host.userId);
  const playerPrincipal = await root.principalFor(player.userId);
  // A multi-user install admits no private endpoint until its admin names one.
  await root.services.settings.updateAppSettings({ principal: admin, partial: { privateEndpointAllowlist: [new URL(engineOrigin).host] } });
  const row = await root.services.connection.create({
    principal: hostPrincipal,
    providerId: ENGINE_PROVIDER,
    credentialId: null,
    baseUrl: `${engineOrigin}/v1`,
    model: ENGINE_MODEL,
    modelCheck: "listed",
    allowBackground: true,
    declared: { kind: "generation", generation: { context: { window: ENGINE_WINDOW }, input: ["text", "audio", "file"] }, server: { detectServer: false } },
  });
  await root.services.connection.setBinding({ principal: hostPrincipal, task: "chat", connectionId: row.id });
  const room = (await seedChat(root, { principal: hostPrincipal, characterIds: [] })).view.chat.id;
  const invite = await seedChatInvite(root, { principal: hostPrincipal, chatId: room, input: { invitedHandle: player.handle } });
  await seedInvitedChatParticipant(root, { principal: playerPrincipal, inviteId: invite.inviteId });
  const asPlayer = await signIn(root, player);
  const lifetime = construction.move();
  return {
    root,
    room,
    asPlayer,
    dialled,
    setHostEnabled: (enabled) => root.services.admin.setEnabled({ principal: admin, userId: host.userId, enabled }),
    setEndpointUp: (up): void => {
      endpointUp = up;
    },
    [Symbol.asyncDispose]: () => lifetime.disposeAsync(),
  };
}

test("a member's send-availability read names the unavailable host without dialling its endpoint, and reads the endpoint again once re-enabled", async () => {
  await using box = await disabledHostRoom();
  const { root, room, asPlayer, dialled } = box;

  // Positive control: an enabled host's endpoint answers the member's read.
  const beforeRead = dialled.length;
  expect(await readOverWire(root, asPlayer, AVAILABILITY_ROUTE, room)).toEqual({ result: { data: { available: true } } });
  expect(dialled.length).toBeGreaterThan(beforeRead);

  await box.setHostEnabled(false);
  const beforeDisabled = dialled.length;
  expect(await readOverWire(root, asPlayer, AVAILABILITY_ROUTE, room)).toEqual({
    result: { data: { available: false, cause: TURN_HOST_UNAVAILABLE_OP_CODE } },
  });
  expect(dialled).toHaveLength(beforeDisabled);

  await box.setHostEnabled(true);
  const beforeResume = dialled.length;
  expect(await readOverWire(root, asPlayer, AVAILABILITY_ROUTE, room)).toEqual({ result: { data: { available: true } } });
  expect(dialled.length).toBeGreaterThan(beforeResume);
});

const STRANGER_READS = [
  { route: AVAILABILITY_ROUTE, hostDisabled: true },
  // The context-fit read answers not found to a disabled host's own members, so only an enabled host's room tells its
  // seat check from its consent check: without the seat check the stranger would be answered.
  { route: CONTEXT_FIT_ROUTE, hostDisabled: false },
] as const;

test.for(STRANGER_READS)("a stranger's $route read reads exactly as an unknown room does", async ({ route, hostDisabled }) => {
  await using box = await disabledHostRoom();
  const { root, room, dialled } = box;
  if (hostDisabled) {
    await box.setHostEnabled(false);
  }
  const asStranger = await signIn(root, await mintMember(root));
  const unknown = root.idSource.typeId(ID_PREFIX.chat);

  const beforeReads = dialled.length;
  const stranger = await readOverWire(root, asStranger, route, room);
  const missing = await readOverWire(root, asStranger, route, unknown);
  if ("result" in stranger || "result" in missing) {
    throw new Error(`a stranger's read answered ${JSON.stringify(stranger)} and an unknown room's ${JSON.stringify(missing)}`);
  }
  expect(stranger.error.data.code).toBe("NOT_FOUND");
  expect(stranger.error.data.reason).toBeUndefined();
  expect(stranger.error.data).toEqual({ ...missing.error.data });
  expect(stranger.error.message.replace(room, unknown)).toBe(missing.error.message);
  expect(dialled).toHaveLength(beforeReads);
  // Positive control: the same room, read by its member, answers.
  expect(await readOverWire(root, box.asPlayer, route, room)).toMatchObject({ result: { data: expect.any(Object) } });
});

test("a member's context-fit read in a disabled host's room refuses before it dials the host's endpoint", async () => {
  await using box = await disabledHostRoom();
  const { root, room, asPlayer, dialled } = box;

  // Positive control: an enabled host's fit read reaches the endpoint.
  const beforeRead = dialled.length;
  expect(await readOverWire(root, asPlayer, CONTEXT_FIT_ROUTE, room)).toMatchObject({ result: { data: { ceilingTokens: expect.any(Number) } } });
  expect(dialled.length).toBeGreaterThan(beforeRead);

  await box.setHostEnabled(false);
  const beforeDisabled = dialled.length;
  expect(await readOverWire(root, asPlayer, CONTEXT_FIT_ROUTE, room)).toMatchObject({ error: { data: { code: "NOT_FOUND" } } });
  expect(dialled).toHaveLength(beforeDisabled);
});

test("a member's attach offer is empty while the host cannot run a turn, whether disabled or its endpoint is down", async () => {
  await using box = await disabledHostRoom();
  const { root, room, asPlayer } = box;
  // Positive control: a host whose route takes recordings and files offers them to the member.
  const offered = await readOverWire(root, asPlayer, ROOM_INPUT_ROUTE, room);
  expect(offered).toMatchObject({ result: { data: { attachable: expect.arrayContaining([WAV_MIME, PDF_MIME]) } } });

  box.setEndpointUp(false);
  expect(await readOverWire(root, asPlayer, ROOM_INPUT_ROUTE, room)).toEqual({ result: { data: { attachable: [] } } });
  box.setEndpointUp(true);
  expect(await readOverWire(root, asPlayer, ROOM_INPUT_ROUTE, room)).toEqual(offered);

  await box.setHostEnabled(false);
  expect(await readOverWire(root, asPlayer, ROOM_INPUT_ROUTE, room)).toEqual({ result: { data: { attachable: [] } } });
});
