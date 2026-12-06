// @subject packages/client/src/features/chat/components/composer.tsx
// @subject packages/client/src/features/chat/lib/attach-media.ts
// The composer offers a recording or a file only where the room's route carries one: the attach row names what the room
// attaches, and a pasted recording lands in the strip where the route listens and is refused by name where it does not.
// Production entry: the room's composer over a room the owner hosts, its carried input read through the server's own
// `chat.getRoomInput` on a connection whose declared capability states the input. Layer: Playwright CT. Red: an offer that
// ignores the room's input (always media-only, or always every kind).

import { MESSAGE_TOOLS_LABEL } from "@orb/client/lib";
import { WAV_MIME } from "@orb/contracts/assets";
import type { DeclaredCapability } from "@orb/contracts/inference";
import { seedShellState } from "@orb/testkit/browser/spec";
import { createShellAmbientReads, ROOM_PROCEDURES, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, createCorpusHarness, seedCorpusConnections } from "@orb/testkit/node/composed";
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
type DeclaredInput = NonNullable<NonNullable<DeclaredCapability["generation"]>["input"]>[number];

const ROOMS = [
  { name: "a route that states audio and file", input: ["text", "image", "audio", "file"], label: COMPOSER_ATTACH_NAMES.audioAndFile, listens: true },
  { name: "a route that states neither", input: ["text", "image"], label: COMPOSER_ATTACH_NAMES.media, listens: false },
] as const satisfies readonly { readonly name: string; readonly input: readonly DeclaredInput[]; readonly label: string; readonly listens: boolean }[];

for (const room of ROOMS) {
  test(`the attach row and a pasted recording follow the room's route: ${room.name}`, async ({ corpus, mount, page }) => {
    await using root = await createCorpusHarness(undefined, { startJobs: false });
    const caller = await root.internalCallerFor(root.ownerId);
    await seedCorpusConnections(root, await root.principalFor(root.ownerId));
    const connection = await caller.connection.create({
      providerId: "custom-openai",
      credentialId: null,
      baseUrl: CORPUS_PROVIDER_ENDPOINT,
      model: CORPUS_TEXT_MODEL,
      declared: { kind: "generation", generation: { context: { window: 32_000 }, input: [...room.input] }, server: { detectServer: false } },
    });
    await caller.connection.setBinding({ task: "chat", connectionId: connection.id });
    const chatId = (await caller.chat.startChat({ characterIds: [], opening: "none" })).chat.id;
    await seedShellState(page, { activeSection: "chats" });
    await routeTrpc(page, {
      ...createShellAmbientReads(corpus, root.ownerId),
      ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...ROOM_PROCEDURES, ...SETTINGS_READS, "rpg.getGame", "rpg.listTurnToolCalls"]),
    });
    await mount<typeof ChatRoomShellStory>(STORY, { chatId });

    await page.getByRole("button", { name: MESSAGE_TOOLS_LABEL, exact: true }).click();
    // The other names are not substrings of each other, so each count reads one row's name and no neighbour's.
    const offered = Object.values(COMPOSER_ATTACH_NAMES).map((name) => page.getByRole("menuitem", { name }));
    await expect(page.getByRole("menuitem", { name: room.label })).toHaveCount(1);
    expect(await Promise.all(offered.map((row) => row.count()))).toEqual(Object.values(COMPOSER_ATTACH_NAMES).map((name) => (name === room.label ? 1 : 0)));
    await page.keyboard.press("Escape");

    const input = page.getByRole("textbox", { name: CHAT_MESSAGE_INPUT_NAME, exact: true });
    await input.evaluate(
      (element, file) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], file.name, { type: file.type }));
        element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
      },
      { name: RECORDING, type: WAV_MIME },
    );
    const refusal = page.getByText(`${RECORDING} is a recording, and this room's model can't listen to audio`);
    const tile = page.locator(ATTACHMENT).getByText(RECORDING, { exact: true });
    // Settle on whichever answer the composer gives, then read both, so a tile and a refusal are never both the answer.
    await expect(tile.or(refusal).first()).toBeVisible();
    expect({ tiles: await tile.count(), refusals: await refusal.count() }).toEqual(room.listens ? { tiles: 1, refusals: 0 } : { tiles: 0, refusals: 1 });
  });
}
