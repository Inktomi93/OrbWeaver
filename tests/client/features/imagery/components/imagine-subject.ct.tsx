// @subject packages/client/src/features/imagery/components/imagine-subject.tsx
// @subject packages/client/src/features/imagery/hooks/use-imagine-commit.tsx
// A room member's /imagine picture of a host character: the subject and the avatar choice travel on the request, the
// host's switch hides the picker behind its reason, and a refusal the switch raised mid-dialog names that reason.
import type { CharacterId, ChatId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { TrpcRecorder } from "@orb/testkit/ct";
import { routeTrpc, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { CorpusPlayback } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import {
  IMAGINE_GENERATE_NAME,
  IMAGINE_PROMPT_NAME,
  IMAGINE_SUBJECT_NAME,
  IMAGINE_SUBJECTS_WITHHELD_TEXT,
  IMAGINE_SUBJECTS_WITHHELD_TOAST,
  imagineAvatarReferenceName,
} from "#client/features/imagery/lib/imagine-names.ts";
import type { ImagineOptionsStory } from "./_imagine-options-stories.tsx";

const STORY = "tests/client/features/imagery/components/_imagine-options-stories/ImagineOptionsStory";
const READ_THE_CHAT_NAME = "Read the chat first";
type Root = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Root["internalCallerFor"]>>;

let root: Root;
test.beforeAll(async () => {
  root = await createCorpusHarness();
});
test.afterAll(async () => {
  await root[Symbol.asyncDispose]();
});

interface SharedRoom {
  readonly chatId: ChatId;
  readonly host: Caller;
  readonly member: Caller;
  readonly subject: { readonly characterId: CharacterId; readonly displayName: string };
}

// A room both people sit in, and the first character it seats. The host is whoever the room read says it is.
async function sharedRoom(corpus: CorpusPlayback): Promise<SharedRoom> {
  const memberId = corpus.memberIdentities?.sharedMember.viewer.userId;
  const room = corpus.reads["chat.getChat"].find(({ output }) => output.participants.some((person) => person.userId === memberId))?.output;
  if (memberId === undefined || room === undefined) {
    throw new Error("The corpus has no shared human room");
  }
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { localMultiUser: true } });
  // The multi-user toggle is read when a caller is built, so both callers are made after it is set.
  const owner = await root.internalCallerFor(root.ownerId);
  const guest = await root.internalCallerFor(memberId);
  const chatId = typeIdSchema(ID_PREFIX.chat).parse(room.id);
  const read = await owner.chat.getChat({ chatId });
  const seat = read.participants.find((person) => person.kind === "character" && person.leftSeq === null && person.avatarAssetId !== null);
  if (seat?.characterId === undefined || seat.characterId === null) {
    throw new Error("The shared corpus room seats no character with an avatar");
  }
  return {
    chatId,
    host: read.viewerIsHost ? owner : guest,
    member: read.viewerIsHost ? guest : owner,
    subject: { characterId: seat.characterId, displayName: seat.displayName },
  };
}

// The spend stops at the wire unless a case serves the real verb: these cases read the request the dialog built.
async function routeImagine(page: Page, viewer: Caller, spend: "scripted" | "real"): Promise<TrpcRecorder> {
  const refused = (): ReturnType<typeof trpcError> => trpcError({ message: "no image provider in this case" });
  return await routeTrpc(page, {
    ...serveCorpusProcedures(viewer, ["sessions.me", "settings.getUserSettings", "chat.getChat", "connection.listBindings"]),
    ...(spend === "real"
      ? serveCorpusProcedures(viewer, ["chat.generateImage"])
      : serveCorpusProcedures(viewer, ["chat.generateImage", "imagery.extractPrompt"], refused)),
  });
}

/** Turn the host's switch off for one case, and back on when the case ends. */
async function switchedOff(room: SharedRoom): Promise<AsyncDisposable> {
  expect(await room.host.chat.setMemberCharacterPictures({ chatId: room.chatId, enabled: false })).toBe(false);
  return {
    [Symbol.asyncDispose]: async (): Promise<void> => {
      await room.host.chat.setMemberCharacterPictures({ chatId: room.chatId, enabled: true });
    },
  };
}

test("a member's picked host character and its avatar choice travel on the read and the picture, under the portrait mode", async ({ corpus, mount, page }) => {
  const room = await sharedRoom(corpus);
  const calls = await routeImagine(page, room.member, "scripted");
  await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId: room.chatId, mode: "character", prompt: "" } });
  const avatar = page.getByRole("checkbox", { name: imagineAvatarReferenceName(room.subject.displayName), exact: true });
  // The avatar choice belongs to a picked character, so it is absent until one is picked.
  await expect(avatar).toHaveCount(0);
  await page.getByRole("group", { name: IMAGINE_SUBJECT_NAME, exact: true }).getByRole("button", { name: room.subject.displayName, exact: true }).click();
  await avatar.check();

  await page.getByRole("button", { name: READ_THE_CHAT_NAME, exact: true }).click();
  await expect.poll(() => calls.count("imagery.extractPrompt")).toBe(1);
  expect(calls.lastInput("imagery.extractPrompt")).toMatchObject({ chatId: room.chatId, mode: "character", subjectCharacterId: room.subject.characterId });

  await page.getByRole("button", { name: IMAGINE_GENERATE_NAME, exact: true }).click();
  await expect.poll(() => calls.count("chat.generateImage")).toBe(1);
  expect(calls.lastInput("chat.generateImage")).toMatchObject({
    chatId: room.chatId,
    mode: "character",
    subjectCharacterId: room.subject.characterId,
    useAvatarReference: true,
  });

  // A typed prompt keeps the portrait mode, so the server still reads the picked character's card and avatar.
  await page.getByRole("textbox", { name: IMAGINE_PROMPT_NAME, exact: true }).fill("standing at the loom");
  await page.getByRole("button", { name: IMAGINE_GENERATE_NAME, exact: true }).click();
  await expect.poll(() => calls.count("chat.generateImage")).toBe(2);
  expect(calls.lastInput("chat.generateImage")).toMatchObject({
    mode: "character",
    prompt: "standing at the loom",
    subjectCharacterId: room.subject.characterId,
  });
});

const WITHHELD_SLOT = '[data-slot="imagine-subjects-withheld"]';

test("with the host's switch off a member reads the reason and can neither read nor generate a portrait, and a typed prompt still goes as free mode", async ({
  corpus,
  mount,
  page,
}) => {
  const room = await sharedRoom(corpus);
  await using _off = await switchedOff(room);
  const calls = await routeImagine(page, room.member, "scripted");
  await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId: room.chatId, mode: "character", prompt: "" } });
  await expect(page.locator(WITHHELD_SLOT)).toHaveText(IMAGINE_SUBJECTS_WITHHELD_TEXT);
  await expect(page.getByRole("group", { name: IMAGINE_SUBJECT_NAME, exact: true })).toHaveCount(0);
  const generate = page.getByRole("button", { name: IMAGINE_GENERATE_NAME, exact: true });
  // A portrait that names no one still portrays the room's first character, so the server refuses it.
  await expect(generate).toBeDisabled();
  await expect(page.getByRole("button", { name: READ_THE_CHAT_NAME, exact: true })).toBeDisabled();
  await page.getByRole("textbox", { name: IMAGINE_PROMPT_NAME, exact: true }).fill("a lantern over the loom");
  await generate.click();
  await expect.poll(() => calls.count("chat.generateImage")).toBe(1);
  expect(calls.lastInput("chat.generateImage")).toMatchObject({ mode: "free", prompt: "a lantern over the loom" });
  expect(calls.lastInput("chat.generateImage")).not.toHaveProperty("subjectCharacterId");
  expect(calls.count("imagery.extractPrompt")).toBe(0);
});

test("with the host's switch off the host still picks its own characters", async ({ corpus, mount, page }) => {
  const room = await sharedRoom(corpus);
  await using _off = await switchedOff(room);
  await routeImagine(page, room.host, "scripted");
  await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId: room.chatId, mode: "character", prompt: "" } });
  await expect(
    page.getByRole("group", { name: IMAGINE_SUBJECT_NAME, exact: true }).getByRole("button", { name: room.subject.displayName, exact: true }),
  ).toBeVisible();
  await expect(page.locator(WITHHELD_SLOT)).toHaveCount(0);
});

test("a member's picture the host's switch refused after the dialog opened names the switch", async ({ corpus, mount, page }) => {
  const room = await sharedRoom(corpus);
  const calls = await routeImagine(page, room.member, "real");
  await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId: room.chatId, mode: "character", prompt: "" } });
  await page.getByRole("group", { name: IMAGINE_SUBJECT_NAME, exact: true }).getByRole("button", { name: room.subject.displayName, exact: true }).click();
  await using _off = await switchedOff(room);
  await page.getByRole("button", { name: IMAGINE_GENERATE_NAME, exact: true }).click();
  await expect.poll(() => calls.count("chat.generateImage")).toBe(1);
  await expect(page.getByText(IMAGINE_SUBJECTS_WITHHELD_TOAST, { exact: true })).toBeVisible();
});
