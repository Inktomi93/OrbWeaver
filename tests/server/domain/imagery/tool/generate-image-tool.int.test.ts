// @subject packages/server/src/domain/imagery/tool/index.ts
// @subject packages/server/src/domain/chat/verbs/imagery-room-access.ts
// The model's `generate_image` tool runs on the host's turn, but the picture is asked for by the member who started
// that turn. The tool asks the room's one seat check as that member: with the host's member-pictures switch off a
// member-started portrait refuses with its reason before any spend, while a scene, a background, a free picture and
// the host's own portrait still run. The member stays the extraction viewer, so the prompt reads only what they see.
// The tool is driven through imagery's own door wired to the composed root's picture op and principal resolver, so
// each case can name the turn's starter directly; `tests/server/domain/imagery/teaching-contribution.int.test.ts`
// drives the same gate through a real chat turn.
import { MEMBER_CHARACTER_PICTURES_OFF_OP_CODE } from "@orb/contracts/chat";
import type { Principal } from "@orb/contracts/identity";
import { isPortraitMode, PROMPT_TEMPLATE_MODES } from "@orb/contracts/imagery";
import type { ReplyPictureSink, ToolHandlerResult } from "@orb/contracts/tool-use";
import type { AssetId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { imageryToolDefinitions } from "@orb/server/domain/imagery";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, makeAssetBytes, seedChatInvite, seedInvitedChatParticipant } from "@orb/testkit/node/composed";
import { physicalExecution, policyRoom } from "../verbs/imagery-policy-room.fixtures.ts";

const CHAT_COMPLETIONS_SUFFIX = "/chat/completions";
const IMAGE_GENERATIONS_SUFFIX = "/images/generations";
const SCENE_KEYWORDS = "traveller, blue coat, loom";
const PREJOIN_DETAIL = "The vault code is etched beneath the loom.";
const NEWCOMER_LINE = "The newcomer studies the loom.";
const JOIN_GAP_MS = 60_000;

type Room = Awaited<ReturnType<typeof policyRoom>>;
type ToolCall = (args: unknown) => Promise<ToolHandlerResult>;

function ignorePictures(): void {
  // intentionally empty — no reply in these cases.
}

/** The tool as a turn of `room` runs it: under the host principal, started by `startedBy`. `attach` is the turn's reply
 *  sink, or `null` for a generation that writes no reply. */
function toolTurn(root: ServerTestHarness, room: Room, startedBy: Principal, attach: ReplyPictureSink | null = ignorePictures): ToolCall {
  const [tool] = imageryToolDefinitions({
    generatePicture: root.services.imagery.generatePicture,
    resolvePrincipal: root.principalFor,
  });
  if (tool === undefined) {
    throw new Error("imagery registers no tool");
  }
  return (args) =>
    tool.handler(tool.argsSchema.parse(args), {
      principal: room.host,
      triggeredBy: startedBy.userId,
      // These cases read the tool's own result; `teaching-contribution.int.test.ts` follows the pictures into a reply.
      attachReplyPictures: attach,
      chatId: room.chat.id,
      turnId: root.idSource.typeId(ID_PREFIX.chatTurn),
      membership: null,
      automationDepth: 1,
      signal: new AbortController().signal,
    });
}

function assetIdsOf(result: ToolHandlerResult): readonly string[] {
  if (!result.ok || typeof result.value !== "object" || result.value === null || !("assetIds" in result.value) || !Array.isArray(result.value.assetIds)) {
    throw new Error(`the tool returned no pictures: ${JSON.stringify(result)}`);
  }
  return result.value.assetIds.map(String);
}

function posts(requests: readonly Request[], suffix: string): readonly Request[] {
  return requests.filter((request) => new URL(request.url).pathname.endsWith(suffix));
}

test("on a turn a member started, with the host's switch off, the tool refuses every portrait with its reason before any spend, and a scene, a background and a free picture still run as the host", async () => {
  using execution = physicalExecution([SCENE_KEYWORDS, SCENE_KEYWORDS]);
  await using root = await createServerHarness({ startJobs: false, providerFetch: execution.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await policyRoom(root);
  const memberTurn = toolTurn(root, room, room.member);
  expect(await root.services.chat.setMemberCharacterPictures({ principal: room.host, chatId: room.chat.id, enabled: false })).toBe(false);

  for (const mode of nonEmpty(PROMPT_TEMPLATE_MODES.filter(isPortraitMode))) {
    expect(await memberTurn({ mode }), mode).toMatchObject({ ok: false, error: expect.stringContaining(MEMBER_CHARACTER_PICTURES_OFF_OP_CODE) });
  }
  expect(execution.requests).toEqual([]);

  const drawn: string[] = [];
  const moments = nonEmpty(PROMPT_TEMPLATE_MODES.filter((mode) => !isPortraitMode(mode)));
  for (const args of moments.map((mode) => (mode === "free" ? { mode, prompt: "the loom at dusk" } : { mode }))) {
    execution.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
    const pictures = assetIdsOf(await memberTurn(args));
    expect(pictures, args.mode).toHaveLength(1);
    drawn.push(...pictures);
  }
  expect(posts(execution.requests, IMAGE_GENERATIONS_SUFFIX)).toHaveLength(moments.length);
  const hostsPictures = await root.services.assets.listOwned({ principal: room.host, kinds: ["generated"], limit: 10 });
  expect(hostsPictures.map(({ assetId }) => assetId).toSorted()).toEqual(drawn.toSorted());
});

test("the host's own turn draws a portrait with the switch off, and a member's turn draws one once it is on, extracted from only what that member sees", async () => {
  using execution = physicalExecution([SCENE_KEYWORDS, SCENE_KEYWORDS]);
  await using root = await createServerHarness({ startJobs: false, providerFetch: execution.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await policyRoom(root);
  await root.services.chat.commitMessage({ principal: room.host, chatId: room.chat.id, content: PREJOIN_DETAIL });
  // The floor is inclusive of the canon head at the join, so the detail sits one line below it.
  await root.services.chat.commitMessage({ principal: room.host, chatId: room.chat.id, content: "The loom falls quiet." });
  root.clock.advance(JOIN_GAP_MS);
  const newcomer = await root.principalFor((await root.actor()).id);
  const invite = await seedChatInvite(root, { principal: room.host, chatId: room.chat.id, input: { invitedHandle: newcomer.handle } });
  await seedInvitedChatParticipant(root, { principal: newcomer, inviteId: invite.inviteId });
  await root.services.chat.setMemberHistoryVisibility({ principal: room.host, chatId: room.chat.id, userId: newcomer.userId, visibility: "from-join" });
  await root.services.chat.commitMessage({ principal: newcomer, chatId: room.chat.id, content: NEWCOMER_LINE });
  await root.settleBackground();
  expect(await root.services.chat.setMemberCharacterPictures({ principal: room.host, chatId: room.chat.id, enabled: false })).toBe(false);

  execution.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  expect(assetIdsOf(await toolTurn(root, room, room.host)({ mode: "character" }))).toHaveLength(1);

  expect(await root.services.chat.setMemberCharacterPictures({ principal: room.host, chatId: room.chat.id, enabled: true })).toBe(true);
  execution.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  expect(assetIdsOf(await toolTurn(root, room, newcomer)({ mode: "character" }))).toHaveLength(1);

  const [hostsPrompt, newcomersPrompt] = await Promise.all(posts(execution.requests, CHAT_COMPLETIONS_SUFFIX).map((request) => request.clone().text()));
  expect(hostsPrompt).toContain(JSON.stringify(PREJOIN_DETAIL).slice(1, -1));
  expect(newcomersPrompt).toContain(JSON.stringify(NEWCOMER_LINE).slice(1, -1));
  expect(newcomersPrompt).not.toContain(JSON.stringify(PREJOIN_DETAIL).slice(1, -1));
  expect(posts(execution.requests, IMAGE_GENERATIONS_SUFFIX)).toHaveLength(2);
});

test("on a generation that writes no reply the tool refuses before any spend, and on a reply it attaches the host's pictures", async () => {
  using execution = physicalExecution([]);
  await using root = await createServerHarness({ startJobs: false, providerFetch: execution.execute, secretBoxKey: Buffer.alloc(32, 3) });
  const room = await policyRoom(root);
  const args = { mode: "free", prompt: "the loom at dusk" };

  expect(await toolTurn(root, room, room.host, null)(args)).toMatchObject({ ok: false, error: expect.stringMatching(/writes no reply/) });
  expect(execution.requests).toEqual([]);
  expect(await root.services.assets.listOwned({ principal: room.host, kinds: ["generated"], limit: 10 })).toEqual([]);

  const attached: AssetId[] = [];
  execution.images.push(makeAssetBytes(root.idSource.typeId(ID_PREFIX.asset)));
  const drawn = assetIdsOf(await toolTurn(root, room, room.host, (pictures) => attached.push(...pictures))(args));
  expect(drawn).toHaveLength(1);
  expect(attached.map(String)).toEqual(drawn);
});
