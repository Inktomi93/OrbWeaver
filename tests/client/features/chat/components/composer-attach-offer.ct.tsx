// @subject packages/client/src/features/chat/components/composer.tsx
// @subject packages/client/src/features/chat/lib/attach-media.ts
// The composer offers a recording or a file only where the room's route carries one: the attach row names what the room
// attaches, and a pasted recording lands in the strip where the route listens and is refused by name where it does not.
// A WAV the browser types `audio/x-wav` is the same recording, and a file with a long name keeps its Remove button inside
// the strip at phone and desktop width.
// Production entry: the room's composer over a room the owner hosts, its carried input read through the server's own
// `chat.getRoomInput` on a connection whose declared capability states the input. Layer: Playwright CT. Red: an offer that
// ignores the room's input (always media-only, or always every kind).

import { MESSAGE_TOOLS_LABEL } from "@orb/client/lib";
import { PLAIN_TEXT_MIME, WAV_MIME } from "@orb/contracts/assets";
import type { DeclaredCapability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { seedShellState } from "@orb/testkit/browser/spec";
import { createShellAmbientReads, ROOM_PROCEDURES, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { CorpusPlayback } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
  seedCorpusConnections,
} from "@orb/testkit/node/composed";
import { removeActionName } from "@orb/ui/lib";
import type { Page, PlaywrightTestArgs } from "@playwright/test";
import { CHAT_MESSAGE_INPUT_NAME } from "#client/features/chat/lib/chat-surface-names.ts";
import { COMPOSER_ATTACH_NAMES } from "#client/features/chat/lib/composer-menu-names.ts";
import type { ChatRoomShellStory } from "./_chat-room-shell-stories.tsx";

const STORY = "tests/client/features/chat/components/_chat-room-shell-stories/ChatRoomShellStory";
const SETTINGS_READS = [
  "chat.getGroupConfig",
  "chat.listChatInjections",
  "databank.listActiveForChat",
  "worldInfo.listForChat",
  "chat.listEffectiveRegex",
  "regex.listForChat",
  "automation.listRules",
] as const;
const RECORDING = "voice-note.wav";
const ATTACHMENT = '[data-slot="composer-attachment"]';
// The tile's painted name. Remove's tip repeats the name in an always-mounted description, so a read of the whole tile finds it twice.
const ATTACHMENT_NAME = '[data-slot="composer-attachment-file"]';
type DeclaredInput = NonNullable<NonNullable<DeclaredCapability["generation"]>["input"]>[number];

const ROOMS = [
  { name: "a route that states audio and file", input: ["text", "image", "audio", "file"], label: COMPOSER_ATTACH_NAMES.audioAndFile, listens: true },
  // Any generation model reads a text file as text, so a route that states neither still offers TXT.
  { name: "a route that states neither", input: ["text", "image"], label: COMPOSER_ATTACH_NAMES.text, listens: false },
] as const satisfies readonly { readonly name: string; readonly input: readonly DeclaredInput[]; readonly label: string; readonly listens: boolean }[];

// The two widths the strip is read at: a phone held upright, and a desktop window.
const WIDTHS = [
  { name: "phone", viewport: { width: 430, height: 900 } },
  { name: "desktop", viewport: { width: 1280, height: 800 } },
] as const;
// A name far longer than either strip is wide.
const LONG_NAME = `${"quarterly-field-report-from-the-lantern-harbour-survey-".repeat(4)}final.txt`;

interface RoomFixtures {
  readonly corpus: CorpusPlayback;
  readonly mount: PlaywrightTestArgs["mount"];
  readonly page: Page;
}

// A room the owner hosts, its chat role bound to a connection whose declared capability states `input`, mounted.
async function mountRoom({ corpus, mount, page }: RoomFixtures, input: readonly DeclaredInput[]): Promise<AsyncDisposable> {
  await using construction = new AsyncDisposableStack();
  // Binding the corpus encoder checks its vector width against the endpoint, so the provider is scripted even though no turn runs.
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const root = construction.use(await createCorpusHarness(undefined, { providerFetch: provider.execute, startJobs: false }));
  const caller = await root.internalCallerFor(root.ownerId);
  await seedCorpusConnections(root, await root.principalFor(root.ownerId));
  const connection = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: { kind: "generation", generation: { context: { window: 32_000 }, input: [...input] }, server: { detectServer: false } },
  });
  await caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const chatId = (await caller.chat.startChat({ characterIds: [], opening: "none" })).chat.id;
  await seedShellState(page, { activeSection: "chats" });
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...ROOM_PROCEDURES, ...SETTINGS_READS, "rpg.getGame", "rpg.listTurnToolCalls"]),
  });
  await mount<typeof ChatRoomShellStory>(STORY, { chatId });
  return construction.move();
}

// Pastes one file into the message field through a real clipboard event, as the browser hands it over.
async function paste(page: Page, file: { readonly name: string; readonly type: string; readonly bytes: readonly number[] }): Promise<void> {
  await page.getByRole("textbox", { name: CHAT_MESSAGE_INPUT_NAME, exact: true }).evaluate((element, pasted) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(pasted.bytes)], pasted.name, { type: pasted.type }));
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, file);
}

const RIFF_HEAD = [0x52, 0x49, 0x46, 0x46];

for (const room of ROOMS) {
  test(`the attach row and a pasted recording follow the room's route: ${room.name}`, async ({ corpus, mount, page }) => {
    await using _root = await mountRoom({ corpus, mount, page }, room.input);

    await page.getByRole("button", { name: MESSAGE_TOOLS_LABEL, exact: true }).click();
    // No name is a substring of another, so each count reads one row's name and no neighbour's.
    const offered = Object.values(COMPOSER_ATTACH_NAMES).map((name) => page.getByRole("menuitem", { name }));
    await expect(page.getByRole("menuitem", { name: room.label })).toHaveCount(1);
    expect(await Promise.all(offered.map((row) => row.count()))).toEqual(Object.values(COMPOSER_ATTACH_NAMES).map((name) => (name === room.label ? 1 : 0)));
    await page.keyboard.press("Escape");

    await paste(page, { name: RECORDING, type: WAV_MIME, bytes: RIFF_HEAD });
    const refusal = page.getByText(`${RECORDING} is a recording, and this room's model can't listen to audio`);
    const tile = page.locator(ATTACHMENT_NAME).getByText(RECORDING, { exact: true });
    // Settle on whichever answer the composer gives, then read both, so a tile and a refusal are never both the answer.
    await expect(tile.or(refusal).first()).toBeVisible();
    expect({ tiles: await tile.count(), refusals: await refusal.count() }).toEqual(room.listens ? { tiles: 1, refusals: 0 } : { tiles: 0, refusals: 1 });
  });
}

test("a WAV the browser types audio/x-wav is taken as the WAV it is", async ({ corpus, mount, page }) => {
  await using _root = await mountRoom({ corpus, mount, page }, ["text", "audio"]);

  await paste(page, { name: RECORDING, type: "audio/x-wav", bytes: RIFF_HEAD });

  await expect(page.locator(ATTACHMENT_NAME).getByText(RECORDING, { exact: true })).toBeVisible();
});

for (const width of WIDTHS) {
  test(`a long file name truncates in its tile and Remove stays inside the strip at ${width.name} width`, async ({ corpus, mount, page }) => {
    await page.setViewportSize(width.viewport);
    await using _root = await mountRoom({ corpus, mount, page }, ["text"]);

    await paste(page, { name: LONG_NAME, type: PLAIN_TEXT_MIME, bytes: [...new TextEncoder().encode("notes")] });

    const remove = page.getByRole("button", { name: removeActionName(LONG_NAME), exact: true });
    await expect(remove).toBeVisible();
    const strip = await page.locator('[data-slot="composer-attachments"]').boundingBox();
    const button = await remove.boundingBox();
    if (strip === null || button === null) {
      throw new Error("the strip or its Remove button has no box");
    }
    expect({ start: button.x >= strip.x, end: button.x + button.width <= strip.x + strip.width }).toEqual({ start: true, end: true });
    // The name is cut, not wrapped or overflowing: its line is narrower than its text, and the whole name is still the text.
    const name = page.locator(ATTACHMENT_NAME).getByText(LONG_NAME, { exact: true });
    expect(await name.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
    await remove.click();
    await expect(page.locator(ATTACHMENT)).toHaveCount(0);
  });
}
