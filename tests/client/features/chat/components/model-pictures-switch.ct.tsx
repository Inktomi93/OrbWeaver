// @subject packages/client/src/features/chat/components/model-pictures-control.tsx
// The host's "let the model make pictures" switch, through the This-chat tab over the composed corpus server. Each case
// names the defect it catches: the host band not offering the switch, a flip that never reaches `chat.setModelPictures`
// or does not repaint from the server's answer, and a member shown the host's switch.
import type { ChatId, UserId } from "@orb/kit/ids";
import type { TrpcRecorder } from "@orb/testkit/ct";
import { routeAuthConfig, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { MODEL_PICTURES_LABEL } from "#client/features/chat/lib/chat-settings-names.ts";
import type { ChatContextTabStory } from "./_chat-forks-stories.tsx";

const TAB_STORY = "tests/client/features/chat/components/_chat-forks-stories/ChatContextTabStory";
const TAB_PROCEDURES = [
  "sessions.me",
  "settings.getUserSettings",
  "chat.getChat",
  "chat.setModelPictures",
  "chat.listForks",
  "chat.listChatInjections",
  "databank.listActiveForChat",
  "worldInfo.listForChat",
  "regex.listForChat",
  "regex.listScripts",
  "regex.listGlobal",
  "regex.listDisplayScripts",
  "chat.listEffectiveRegex",
  "chat.getUserMacroPicks",
  "chat.getVariablePicks",
  "preset.get",
] as const;
// The host band's disclosure; its kicker is spelled only in the tab's `.tsx`, so no production module exports it.
const HOST_CONTROLS = /^Host controls/u;

type Harness = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;

async function hostRoom(root: Harness): Promise<{ readonly chatId: ChatId; readonly host: Caller }> {
  const host = await root.internalCallerFor(root.ownerId);
  for (const room of (await host.chat.listChats({ limit: 100 })).items) {
    if ((await host.chat.getChat({ chatId: room.id })).viewerIsHost) {
      return { chatId: room.id, host };
    }
  }
  throw new Error("The corpus has no room the owner hosts");
}

/** A room the corpus's second human hosts and the owner joins as a plain member. */
async function memberRoom(
  root: Harness,
  memberIdentities: { readonly sharedMember: { readonly viewer: { readonly userId: UserId } } } | undefined,
): Promise<{ readonly chatId: ChatId; readonly host: Caller; readonly viewer: Caller }> {
  const hostUserId = memberIdentities?.sharedMember.viewer.userId;
  if (hostUserId === undefined) {
    throw new Error("The corpus has no second human");
  }
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { localMultiUser: true } });
  // The multi-user toggle is read when a caller is built, so both callers are made after it is set.
  const host = await root.internalCallerFor(hostUserId);
  const viewer = await root.internalCallerFor(root.ownerId);
  const chatId = (await host.chat.startChat({ characterIds: [], opening: "none" })).chat.id;
  await viewer.invites.redeemInvite({ token: (await host.invites.createInvite({ chatId, input: {} })).token });
  return { chatId, host, viewer };
}

/** Serve the tab as one caller, and say whether that caller hosts the room as the room's own read does. */
async function serveAs(
  root: Harness,
  page: Page,
  caller: Caller,
  chatId: ChatId,
): Promise<{ readonly props: { readonly chatId: ChatId; readonly isHost: boolean }; readonly trpc: TrpcRecorder }> {
  await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
  const trpc = await routeTrpc(page, serveCorpusProcedures(caller, TAB_PROCEDURES));
  return { props: { chatId, isHost: (await caller.chat.getChat({ chatId })).viewerIsHost }, trpc };
}

/** The model-pictures switch, with the host band open. The band's open state persists across mounts, so a remount
 *  may find it open already. */
async function modelPicturesSwitch(page: Page): Promise<ReturnType<Page["getByRole"]>> {
  const band = page.getByRole("button", { name: HOST_CONTROLS });
  await expect(band).toBeVisible();
  if ((await band.getAttribute("aria-expanded")) !== "true") {
    await band.click();
  }
  return page.getByRole("switch", { name: MODEL_PICTURES_LABEL, exact: true });
}

test("the host's flip is stored through chat.setModelPictures, and a fresh tab reads the stored answer", async ({ mount, page, corpusMedia }) => {
  await using root = await createCorpusHarness();
  const { chatId, host } = await hostRoom(root);
  const { props, trpc } = await serveAs(root, page, host, chatId);
  await corpusMedia();
  await mount<typeof ChatContextTabStory>(TAB_STORY, props);
  const off = await modelPicturesSwitch(page);
  await expect(off).toHaveAttribute("aria-checked", "false");

  // The verb repaints the open tab from the chat bus, which a component mount does not carry, so the round trip is
  // the stored answer and a fresh tab's read of it.
  await off.click();
  await expect.poll(() => trpc.lastInput("chat.setModelPictures")).toEqual({ chatId, enabled: true });
  await expect.poll(async () => (await host.chat.getChat({ chatId })).modelPictures).toBe(true);
  await mount<typeof ChatContextTabStory>(TAB_STORY, props);
  const on = await modelPicturesSwitch(page);
  await expect(on).toHaveAttribute("aria-checked", "true");

  await on.click();
  await expect.poll(() => trpc.lastInput("chat.setModelPictures")).toEqual({ chatId, enabled: false });
  await expect.poll(async () => (await host.chat.getChat({ chatId })).modelPictures).toBe(false);
  await mount<typeof ChatContextTabStory>(TAB_STORY, props);
  await expect(await modelPicturesSwitch(page)).toHaveAttribute("aria-checked", "false");
});

test("a member's tab omits the host's switch, even while the host has it on", async ({ corpus, mount, page, corpusMedia }) => {
  await using root = await createCorpusHarness();
  const { chatId, host, viewer } = await memberRoom(root, corpus.memberIdentities);
  await host.chat.setModelPictures({ chatId, enabled: true });
  const { props } = await serveAs(root, page, viewer, chatId);
  expect(props.isHost).toBe(false);
  await corpusMedia();
  await mount<typeof ChatContextTabStory>(TAB_STORY, props);

  // The positive control: the member's tab did render its own sections.
  await expect(page.getByRole("button", { name: /^Regex/u })).toBeVisible();
  await expect(page.getByRole("button", { name: HOST_CONTROLS })).toHaveCount(0);
  await expect(page.getByRole("switch", { name: MODEL_PICTURES_LABEL, exact: true })).toHaveCount(0);
});
