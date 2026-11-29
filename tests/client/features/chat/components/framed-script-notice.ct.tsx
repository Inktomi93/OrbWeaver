// A row's one character-trust notice: a framed card or styled reply whose controls need scripts the frame's posture does
// not run says why, naming the install's "Default for characters" step an inheriting character takes, the character's
// own step or the viewer's own script setting, with a control only for a viewer who may change it. Every combination of
// held scripts, held internet media and a plain row says so in ONE notice that lists each held kind, with one control.
// The real transcript (`MessageListSurface`) over a corpus room, its reads, `/api/auth/config` and the card-frame mint
// and serve answered by the corpus root, so the frame's posture and grant are the server's own. A static card shows none,
// and a card whose scripts run shows none while its script visibly runs, a character's own Interactive step under a
// lower default included.

import type { HeldKind, PlainRemedy, TrustCause } from "@orb/client/lib";
import { CHARACTER_TRUST_TAB_ID } from "@orb/client/state";
import type { HtmlTrustStep } from "@orb/contracts/chat";
import { renderPolicyOverrideForStep } from "@orb/contracts/chat";
import { DEFAULT_HTML_STEP_CONFIG_SETTING, MEDIA_TRUST_CONFIG_SUB } from "@orb/contracts/settings-catalog";
import type { CharacterId, ChatId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { ROOM_PROCEDURES, routeAuthConfig, routeCardFrames, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { CorpusPlayback } from "@orb/testkit/iso";
import { captureCookieAuth, createCorpusHarness } from "@orb/testkit/node/composed";
import type { Locator, Page } from "@playwright/test";
import { CHAT_MESSAGE_HANDLING_SUBCATEGORY } from "#client/features/chat/lib/chat-behavior-message-handling-model.ts";
import type { PlainContentNoticeStory } from "./_plain-content-notice-stories.tsx";

type Root = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Root["internalCallerFor"]>>;
type UserId = Root["ownerId"];

const STORY = "tests/client/features/chat/components/_plain-content-notice-stories/PlainContentNoticeStory";
const VIEWER_PASSWORD = "framed-script-viewer-password";
const NOTICE = '[data-slot="plain-notice"]';
const NOTICE_ACTION = '[data-slot="plain-notice-action"]';
const READOUT = '[data-slot="navigation-readout"]';
const CARD_FRAME = '[data-slot="immersive-card-panel"] [data-slot="sandbox-frame"]';
const REPLY_FRAME = '[data-slot="reply-frame"] [data-slot="sandbox-frame"]';
const STATIC_TEXT = "The tide clock is still.";
const RAN_TEXT = "The tide clock is wound.";
// A card whose own script rewrites its text: the text says whether the frame ran it.
const SCRIPTED_CARD = `:::card title="Tide clock"\n<p id="clock">${STATIC_TEXT}</p>\n<script>document.getElementById("clock").textContent = "${RAN_TEXT}";</script>\n:::`;
const STATIC_CARD = `:::card title="Tide clock"\n<details><summary>Tide</summary><p>${STATIC_TEXT}</p></details>\n:::`;
// A display script draws a styled panel whose own script rewrites it, so the reply frames and carries script.
const CLOCK_FIND = String.raw`/<tide_clock \/>/g`;
const CLOCK_TEMPLATE = `<div class="tide-clock" style="border-left:2px solid #F4A261"><p id="clock">${STATIC_TEXT}</p><script>document.getElementById("clock").textContent = "${RAN_TEXT}";</script></div>`;
const STYLED_REPLY = "<tide_clock />\n\nGuinevere sets down her goblet.";
const TRANSCRIPT_READS = [
  ...ROOM_PROCEDURES,
  "sessions.me",
  "settings.getUserSettings",
  "plugin.list",
  "plugin.listSurfaces",
  "regex.listScripts",
  "rpg.getGame",
  "rpg.listTurnToolCalls",
] as const;

interface ScriptRoom {
  readonly chatId: ChatId;
  readonly characterId: CharacterId;
}

/** A room `viewer` sits in, hosted by `host`, whose latest character reply now holds `body`. */
async function scriptRoom(host: Caller, viewer: Caller, body: string): Promise<ScriptRoom> {
  const hostRooms = new Set((await host.chat.listChats({ limit: 100 })).items.map((row) => row.id));
  for (const row of (await viewer.chat.listChats({ limit: 100 })).items) {
    const hosted = hostRooms.has(row.id) && (await host.chat.getChat({ chatId: row.id })).viewerIsHost;
    if (!hosted) {
      continue;
    }
    const { messages } = await host.chat.listMessages({ chatId: row.id });
    const reply = messages.findLast((message) => message.role === "assistant" && message.characterId !== null);
    if (reply?.characterId !== undefined && reply.characterId !== null) {
      await host.chat.editMessage({ chatId: row.id, messageId: reply.id, content: body, timeZone: UTC_TIME_ZONE });
      return { chatId: row.id, characterId: reply.characterId };
    }
  }
  throw new Error("No room the viewer sits in has a character reply its host can rewrite");
}

// The character's step: Inherit default, or its own Rich HTML or Interactive. Each renders trusted HTML under a default of
// Rich HTML or above, so the card keeps its sandboxed frame on every posture.
const INHERIT_DEFAULT = "inherit";
type FramedStep = Exclude<HtmlTrustStep, "untrusted">;

/** The two media consents: the install's ceiling and the character's own tighten-only block. */
interface MediaConsents {
  readonly installForbids: boolean;
  readonly characterForbids: boolean;
}

/** The consents the frame's script posture reads: the install's default, the character's step and the viewer's own. */
async function setConsents(
  owner: Caller,
  viewer: Caller,
  room: ScriptRoom,
  consents: {
    readonly defaultStep: FramedStep;
    readonly character: typeof INHERIT_DEFAULT | HtmlTrustStep;
    readonly viewerRuns: boolean;
    readonly media?: MediaConsents | undefined;
  },
): Promise<void> {
  await owner.settings.updateAppSettings({
    partial: { defaultHtmlStep: consents.defaultStep, ...(consents.media === undefined ? {} : { forbidExternalMedia: consents.media.installForbids }) },
  });
  const input = consents.character === INHERIT_DEFAULT ? { trustHtml: null, interactiveHtml: null } : renderPolicyOverrideForStep(consents.character);
  const media = consents.media === undefined ? {} : { forbidExternalMedia: consents.media.characterForbids ? true : null };
  await owner.character.update({ characterId: room.characterId, input: { ...input, ...media } });
  await viewer.settings.updateUserSettingsSection({ section: "chat", patch: { runCardScripts: consents.viewerRuns } });
}

/** The room's reads and card frames under `viewer`, with the install's auth config as the root serves it now. */
async function serveRoom(page: Page, root: Root, viewer: Caller, viewerId: UserId): Promise<void> {
  const { cookie } = await captureCookieAuth(root, await root.principalFor(viewerId), VIEWER_PASSWORD);
  const config = await root.http.request("/api/auth/config", { headers: { cookie } });
  await routeAuthConfig(page, await config.text());
  await routeTrpc(page, serveCorpusProcedures(viewer, TRANSCRIPT_READS));
  await routeCardFrames(page, root, cookie);
}

async function expectVerdict(page: Page, reason: TrustCause | readonly TrustCause[], remedy: PlainRemedy, held: readonly HeldKind[]): Promise<Locator> {
  const notice = page.locator(NOTICE);
  await expect(notice).toHaveCount(1);
  await expect(notice).toHaveAttribute("data-reason", typeof reason === "string" ? reason : reason.join(" "));
  await expect(notice).toHaveAttribute("data-held", held.join(" "));
  await expect(notice).toHaveAttribute("data-remedy", remedy);
  await expect(notice.locator("p")).toBeVisible();
  return notice;
}

async function sharedRoomPeople(root: Root, corpus: CorpusPlayback): Promise<{ readonly owner: Caller; readonly member: Caller; readonly memberId: UserId }> {
  const memberId = corpus.memberIdentities?.sharedMember.viewer.userId;
  if (memberId === undefined) {
    throw new Error("The corpus has no shared member");
  }
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { localMultiUser: true } });
  return { owner: await root.internalCallerFor(root.ownerId), member: await root.internalCallerFor(memberId), memberId };
}

test("a scripted card of an inheriting character held by the install's default names it, and the admin's control opens that setting", async ({
  mount,
  page,
}) => {
  await using root = await createCorpusHarness();
  const owner = await root.internalCallerFor(root.ownerId);
  const room = await scriptRoom(owner, owner, SCRIPTED_CARD);
  await setConsents(owner, owner, room, { defaultStep: "trusted", character: INHERIT_DEFAULT, viewerRuns: true });
  await serveRoom(page, root, owner, root.ownerId);
  await mount<typeof PlainContentNoticeStory>(STORY, { chatId: room.chatId });
  // The frame drew the card and ran none of its script.
  await expect(page.frameLocator(CARD_FRAME).getByText(STATIC_TEXT)).toBeVisible();
  const notice = await expectVerdict(page, "install-scripts", "system-trust", ["scripts"]);
  await notice.locator(NOTICE_ACTION).click();
  const readout = page.locator(READOUT);
  await expect(readout).toHaveAttribute("data-section", "config");
  await expect(readout).toHaveAttribute("data-config-target", `admin/${MEDIA_TRUST_CONFIG_SUB}/${DEFAULT_HTML_STEP_CONFIG_SETTING}`);
  await page.unrouteAll({ behavior: "wait" });
});

test("a scripted card of a character set to Interactive runs its script under a Rich HTML default, with no notice", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const owner = await root.internalCallerFor(root.ownerId);
  const room = await scriptRoom(owner, owner, SCRIPTED_CARD);
  await setConsents(owner, owner, room, { defaultStep: "trusted", character: "interactive", viewerRuns: true });
  await serveRoom(page, root, owner, root.ownerId);
  await mount<typeof PlainContentNoticeStory>(STORY, { chatId: room.chatId });
  await expect(page.frameLocator(CARD_FRAME).getByText(RAN_TEXT)).toBeVisible();
  await expect(page.locator(NOTICE)).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
});

test("a scripted card of a character below Interactive names her, and the host's control opens her Trust tab", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const owner = await root.internalCallerFor(root.ownerId);
  const room = await scriptRoom(owner, owner, SCRIPTED_CARD);
  await setConsents(owner, owner, room, { defaultStep: "interactive", character: "trusted", viewerRuns: true });
  await serveRoom(page, root, owner, root.ownerId);
  await mount<typeof PlainContentNoticeStory>(STORY, { chatId: room.chatId });
  await expect(page.frameLocator(CARD_FRAME).getByText(STATIC_TEXT)).toBeVisible();
  const notice = await expectVerdict(page, "character-scripts", "character-trust", ["scripts"]);
  await expect(notice).toContainText((await owner.character.get({ characterId: room.characterId })).name);
  await notice.locator(NOTICE_ACTION).click();
  const readout = page.locator(READOUT);
  await expect(readout).toHaveAttribute("data-section", "characters");
  await expect(readout).toHaveAttribute("data-character", room.characterId);
  await expect(readout).toHaveAttribute("data-context-tab", CHARACTER_TRUST_TAB_ID);
  await page.unrouteAll({ behavior: "wait" });
});

test("a styled reply whose panel carries script, viewed with the viewer's own scripts off, sends them to that setting", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const owner = await root.internalCallerFor(root.ownerId);
  const script = await owner.regex.createScript({
    input: { name: "Tide clock", findRegex: CLOCK_FIND, replaceString: CLOCK_TEMPLATE, targets: ["AI_OUTPUT"], passes: ["display"] },
  });
  await owner.regex.attachGlobal({ scriptId: script.id });
  const room = await scriptRoom(owner, owner, STYLED_REPLY);
  await setConsents(owner, owner, room, { defaultStep: "interactive", character: "interactive", viewerRuns: false });
  await serveRoom(page, root, owner, root.ownerId);
  await mount<typeof PlainContentNoticeStory>(STORY, { chatId: room.chatId });
  await expect(page.frameLocator(REPLY_FRAME).getByText(STATIC_TEXT)).toBeVisible();
  const notice = await expectVerdict(page, "viewer-scripts", "own-scripts", ["scripts"]);
  await notice.locator(NOTICE_ACTION).click();
  const readout = page.locator(READOUT);
  await expect(readout).toHaveAttribute("data-section", "config");
  const runScripts = CHAT_MESSAGE_HANDLING_SUBCATEGORY.settings?.find((setting) => setting.key === "runCardScripts")?.id;
  await expect(readout).toHaveAttribute("data-config-target", `chat-behavior/${CHAT_MESSAGE_HANDLING_SUBCATEGORY.id}/${runScripts ?? ""}`);
  await page.unrouteAll({ behavior: "wait" });
});

test("a member who cannot change the character's step is told who can, with no control", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const { owner, member, memberId } = await sharedRoomPeople(root, corpus);
  const room = await scriptRoom(owner, member, SCRIPTED_CARD);
  await setConsents(owner, member, room, { defaultStep: "interactive", character: "trusted", viewerRuns: true });
  await serveRoom(page, root, member, memberId);
  await mount<typeof PlainContentNoticeStory>(STORY, { chatId: room.chatId });
  await expect(page.frameLocator(CARD_FRAME).getByText(STATIC_TEXT)).toBeVisible();
  await expectVerdict(page, "character-scripts", "ask-host", ["scripts"]);
  await expect(page.locator(NOTICE_ACTION)).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
});

test("a scripted card whose scripts run shows no notice, and neither does a static card on a script-dead frame", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const owner = await root.internalCallerFor(root.ownerId);
  const room = await scriptRoom(owner, owner, SCRIPTED_CARD);
  await setConsents(owner, owner, room, { defaultStep: "interactive", character: "interactive", viewerRuns: true });
  await serveRoom(page, root, owner, root.ownerId);
  const running = await mount<typeof PlainContentNoticeStory>(STORY, { chatId: room.chatId });
  // The script ran inside the frame, so its controls work and there is nothing to explain.
  await expect(page.frameLocator(CARD_FRAME).getByText(RAN_TEXT)).toBeVisible();
  await expect(page.locator(NOTICE)).toHaveCount(0);
  await running.unmount();
  await page.unrouteAll({ behavior: "wait" });

  await owner.chat.editMessage({ chatId: room.chatId, messageId: await latestReplyId(owner, room), content: STATIC_CARD, timeZone: UTC_TIME_ZONE });
  await setConsents(owner, owner, room, { defaultStep: "trusted", character: "trusted", viewerRuns: false });
  await serveRoom(page, root, owner, root.ownerId);
  await mount<typeof PlainContentNoticeStory>(STORY, { chatId: room.chatId });
  await expect(page.frameLocator(CARD_FRAME).getByText("Tide", { exact: true })).toBeVisible();
  await expect(page.locator(NOTICE)).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
});

async function latestReplyId(host: Caller, room: ScriptRoom): Promise<Awaited<ReturnType<Caller["chat"]["listMessages"]>>["messages"][number]["id"]> {
  const { messages } = await host.chat.listMessages({ chatId: room.chatId });
  const reply = messages.findLast((message) => message.role === "assistant" && message.characterId === room.characterId);
  if (reply === undefined) {
    throw new Error("The room's character reply is gone");
  }
  return reply.id;
}

// A card that asks for both scripts and an internet image, so each consent can hold either kind back.
const MEDIA_URL = "https://media.example.test/tide.png";
const SCRIPTED_MEDIA_CARD = `:::card title="Tide clock"\n<p id="clock">${STATIC_TEXT}</p><img src="${MEDIA_URL}" alt="The tide">\n<script>document.getElementById("clock").textContent = "${RAN_TEXT}";</script>\n:::`;
const MEDIA_CARD = `:::card title="Tide clock"\n<p>${STATIC_TEXT}</p><img src="${MEDIA_URL}" alt="The tide">\n:::`;
const PLAIN_CARD = `:::card title="Tide clock"\n<p>${STATIC_TEXT}</p>\n:::`;
const TWO_SCRIPTED_CARDS = `${SCRIPTED_CARD}\n\nBetween the clocks.\n\n${SCRIPTED_CARD}`;
const MEDIA_OPEN: MediaConsents = { installForbids: false, characterForbids: false };
const CHARACTER_BLOCKS_MEDIA: MediaConsents = { installForbids: false, characterForbids: true };
const INSTALL_BLOCKS_MEDIA: MediaConsents = { installForbids: true, characterForbids: false };

/** Every combination of held kinds one row can owe, each the one notice the host reads and the control it opens. A plain
 *  row is the character at Plain text; its card's script and image are held by the same consents a frame's are. */
const COMBINATIONS = [
  {
    name: "a framed card whose scripts alone are held",
    body: SCRIPTED_MEDIA_CARD,
    character: "trusted",
    media: MEDIA_OPEN,
    reason: ["character-scripts"],
    held: ["scripts"],
    remedy: "character-trust",
  },
  {
    name: "a framed card whose internet media alone is held",
    body: MEDIA_CARD,
    character: "interactive",
    media: CHARACTER_BLOCKS_MEDIA,
    reason: ["character-media"],
    held: ["media"],
    remedy: "character-trust",
  },
  {
    name: "a framed card whose scripts and media are both held by the character",
    body: SCRIPTED_MEDIA_CARD,
    character: "trusted",
    media: CHARACTER_BLOCKS_MEDIA,
    reason: ["character-scripts", "character-media"],
    held: ["scripts", "media"],
    remedy: "character-trust",
  },
  {
    name: "a plain row alone",
    body: PLAIN_CARD,
    character: "untrusted",
    media: MEDIA_OPEN,
    reason: ["character"],
    held: ["styling"],
    remedy: "character-trust",
  },
  {
    name: "a plain row whose card holds script",
    body: SCRIPTED_CARD,
    character: "untrusted",
    media: MEDIA_OPEN,
    reason: ["character"],
    held: ["styling", "scripts"],
    remedy: "character-trust",
  },
  {
    name: "a plain row whose card's media the character blocks",
    body: MEDIA_CARD,
    character: "untrusted",
    media: CHARACTER_BLOCKS_MEDIA,
    reason: ["character", "character-media"],
    held: ["styling", "media"],
    remedy: "character-trust",
  },
  {
    name: "a plain row whose card holds script and media the install blocks",
    body: SCRIPTED_MEDIA_CARD,
    character: "untrusted",
    media: INSTALL_BLOCKS_MEDIA,
    reason: ["character", "install-media"],
    held: ["styling", "scripts", "media"],
    remedy: "character-trust",
  },
] as const satisfies readonly {
  readonly name: string;
  readonly body: string;
  readonly character: HtmlTrustStep;
  readonly media: MediaConsents;
  readonly reason: readonly TrustCause[];
  readonly held: readonly HeldKind[];
  readonly remedy: PlainRemedy;
}[];

for (const combination of COMBINATIONS) {
  test(`${combination.name} says it in one notice with one control to her Trust tab`, async ({ mount, page }) => {
    await using root = await createCorpusHarness();
    const owner = await root.internalCallerFor(root.ownerId);
    const room = await scriptRoom(owner, owner, combination.body);
    await setConsents(owner, owner, room, { defaultStep: "interactive", character: combination.character, viewerRuns: true, media: combination.media });
    await serveRoom(page, root, owner, root.ownerId);
    await mount<typeof PlainContentNoticeStory>(STORY, { chatId: room.chatId });
    // The row drew its text, framed or plain, so the notice explains a row that is on screen.
    const drawn = combination.character === "untrusted" ? page.getByText(STATIC_TEXT) : page.frameLocator(CARD_FRAME).getByText(STATIC_TEXT);
    await expect(drawn).toBeVisible();
    const notice = await expectVerdict(page, combination.reason, combination.remedy, combination.held);
    await expect(notice.locator(NOTICE_ACTION)).toHaveCount(1);
    await notice.locator(NOTICE_ACTION).click();
    const readout = page.locator(READOUT);
    await expect(readout).toHaveAttribute("data-character", room.characterId);
    await expect(readout).toHaveAttribute("data-context-tab", CHARACTER_TRUST_TAB_ID);
    await page.unrouteAll({ behavior: "wait" });
  });
}

test("held scripts and held media with two different holders share one notice, whose one control is the first the admin can change", async ({
  mount,
  page,
}) => {
  await using root = await createCorpusHarness();
  const owner = await root.internalCallerFor(root.ownerId);
  const room = await scriptRoom(owner, owner, SCRIPTED_MEDIA_CARD);
  await setConsents(owner, owner, room, { defaultStep: "interactive", character: "interactive", viewerRuns: false, media: INSTALL_BLOCKS_MEDIA });
  await serveRoom(page, root, owner, root.ownerId);
  await mount<typeof PlainContentNoticeStory>(STORY, { chatId: room.chatId });
  await expect(page.frameLocator(CARD_FRAME).getByText(STATIC_TEXT)).toBeVisible();
  const notice = await expectVerdict(page, ["viewer-scripts", "install-media"], "own-scripts", ["scripts", "media"]);
  await expect(notice.locator(NOTICE_ACTION)).toHaveCount(1);
  await notice.locator(NOTICE_ACTION).click();
  await expect(page.locator(READOUT)).toHaveAttribute("data-section", "config");
  await page.unrouteAll({ behavior: "wait" });
});

test("a row with two framed cards that hold the same kind says it once", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const owner = await root.internalCallerFor(root.ownerId);
  const room = await scriptRoom(owner, owner, TWO_SCRIPTED_CARDS);
  await setConsents(owner, owner, room, { defaultStep: "interactive", character: "trusted", viewerRuns: true });
  await serveRoom(page, root, owner, root.ownerId);
  await mount<typeof PlainContentNoticeStory>(STORY, { chatId: room.chatId });
  // Both cards drew, so both frames reported before the one notice is read.
  await expect(page.frameLocator(`${CARD_FRAME} >> nth=1`).getByText(STATIC_TEXT)).toBeVisible();
  await expectVerdict(page, "character-scripts", "character-trust", ["scripts"]);
  await page.unrouteAll({ behavior: "wait" });
});

test("a member reads every held kind with who can change each, and gets no control", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const { owner, member, memberId } = await sharedRoomPeople(root, corpus);
  const room = await scriptRoom(owner, member, SCRIPTED_MEDIA_CARD);
  await setConsents(owner, member, room, { defaultStep: "interactive", character: "trusted", viewerRuns: true, media: INSTALL_BLOCKS_MEDIA });
  await serveRoom(page, root, member, memberId);
  await mount<typeof PlainContentNoticeStory>(STORY, { chatId: room.chatId });
  await expect(page.frameLocator(CARD_FRAME).getByText(STATIC_TEXT)).toBeVisible();
  await expectVerdict(page, ["character-scripts", "install-media"], "ask-host", ["scripts", "media"]);
  await expect(page.locator(NOTICE_ACTION)).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
});
