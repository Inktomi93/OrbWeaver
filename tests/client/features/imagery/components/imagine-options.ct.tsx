import { IMAGE_NEGATIVE_PROMPT_FIELD_NAME, IMAGE_SIZE_FIELD_NAME, IMAGE_SIZE_LABELS, ROOM_PICTURES_NOTE } from "@orb/client/lib";
import { MAX_IMAGE_COUNT, MAX_NEGATIVE_CHARS, MIN_IMAGE_COUNT } from "@orb/contracts/imagery";
import { CUSTOM_OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { ChatId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { LAYOUT_SUBPIXEL_PX, PLATFORM_TEXT_SCALES, resolvedLength, setPlatformTextSize, settledBox, toggleStripLayout } from "@orb/testkit/browser/spec";
import type { TrpcRecorder } from "@orb/testkit/ct";
import { holdServed, routeTrpc, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { CorpusPlayback } from "@orb/testkit/iso";
import { nonEmpty } from "@orb/testkit/iso";
import { CORPUS_PROVIDER_ENDPOINT, createCorpusHarness } from "@orb/testkit/node/composed";
import { TOKENS } from "@orb/ui/tokens";
import type { Page } from "@playwright/test";
import {
  IMAGINE_COUNT_NAME,
  IMAGINE_GENERATE_NAME,
  IMAGINE_HOST_PAYS_TEXT,
  IMAGINE_MORE_OPTIONS_NAME,
  IMAGINE_PROMPT_NAME,
  IMAGINE_YOU_PAY_TEXT,
  imagineGenerateCountLabel,
} from "#client/features/imagery/lib/imagine-names.ts";
import type { ImagineOptionsStory } from "./_imagine-options-stories.tsx";

const STORY = "tests/client/features/imagery/components/_imagine-options-stories/ImagineOptionsStory";
type Caller = Awaited<ReturnType<Awaited<ReturnType<typeof createCorpusHarness>>["internalCallerFor"]>>;
const SEED_PROMPT = "A lantern over a harbour";

let root: Awaited<ReturnType<typeof createCorpusHarness>>;
test.beforeAll(async () => {
  root = await createCorpusHarness();
});
test.afterAll(async () => {
  await root[Symbol.asyncDispose]();
});

// The spend stops at the wire: these cases read the request the controls built, never a provider result.
async function routeImagine(page: Page, viewer?: Caller): Promise<TrpcRecorder> {
  const caller = viewer ?? (await root.internalCallerFor(root.ownerId));
  return await routeTrpc(page, {
    ...serveCorpusProcedures(caller, ["sessions.me", "settings.getUserSettings", "chat.getChat", "connection.listBindings"]),
    ...serveCorpusProcedures(caller, ["chat.generateImage"], () => trpcError({ message: "no image provider in this case" })),
  });
}

test("the options stay collapsed until asked for, and an untouched form sends one picture with no size or negative", async ({ corpus, mount, page }) => {
  const chatId = typeIdSchema(ID_PREFIX.chat).parse(corpus.reads["chat.listChats"][0]?.output.items[0]?.id);
  const calls = await routeImagine(page);
  await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId, mode: "free", prompt: SEED_PROMPT } });
  await expect(page.getByRole("textbox", { name: IMAGINE_PROMPT_NAME, exact: true })).toHaveValue(SEED_PROMPT);
  await expect(page.getByRole("textbox", { name: IMAGE_NEGATIVE_PROMPT_FIELD_NAME, exact: true })).toBeHidden();
  await page.getByRole("button", { name: IMAGINE_GENERATE_NAME, exact: true }).click();
  await expect.poll(() => calls.count("chat.generateImage")).toBe(1);
  const input = calls.lastInput("chat.generateImage");
  expect(input).toMatchObject({ chatId, mode: "free", prompt: SEED_PROMPT, n: 1 });
  expect(input).not.toHaveProperty("size");
  expect(input).not.toHaveProperty("negative");
});

test("count, size and negative chosen in the options travel on the mutation input", async ({ corpus, mount, page }) => {
  const chatId = typeIdSchema(ID_PREFIX.chat).parse(corpus.reads["chat.listChats"][0]?.output.items[0]?.id);
  const calls = await routeImagine(page);
  await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId, mode: "free", prompt: SEED_PROMPT } });
  await page.getByRole("button", { name: IMAGINE_MORE_OPTIONS_NAME, exact: true }).click();
  await page.getByRole("group", { name: IMAGINE_COUNT_NAME, exact: true }).getByRole("button", { name: "3", exact: true }).click();
  await page.getByRole("group", { name: IMAGE_SIZE_FIELD_NAME, exact: true }).getByRole("button", { name: IMAGE_SIZE_LABELS.portrait, exact: true }).click();
  await page.getByRole("textbox", { name: IMAGE_NEGATIVE_PROMPT_FIELD_NAME, exact: true }).fill("  extra fingers  ");
  await expect(page.locator('[data-slot="imagine-count-spend"]')).toBeVisible();
  await page.getByRole("button", { name: imagineGenerateCountLabel(3), exact: true }).click();
  await expect.poll(() => calls.count("chat.generateImage")).toBe(1);
  expect(calls.lastInput("chat.generateImage")).toMatchObject({ chatId, n: 3, size: "portrait", negative: "extra fingers" });
});

test("a model that lists the 2K tier offers the 2K presets and no 4K one, and the one picked travels on the mutation input", async ({
  corpus,
  mount,
  page,
}) => {
  await using tiered = await createCorpusHarness();
  const caller = await tiered.internalCallerFor(tiered.ownerId);
  const connection = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: "tier-turbo",
    declared: {
      kind: "generation",
      generation: { image: { sizes: ["1K", "2K"] }, context: { window: 32_000 }, output: { modalities: ["image"] } },
      server: { detectServer: false },
      routes: [
        { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { images: "images-api" } },
        { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { images: "images-api" } },
      ],
    },
  });
  await caller.connection.setBinding({ task: "generateImage", connectionId: connection.id });
  const chatId = typeIdSchema(ID_PREFIX.chat).parse(corpus.reads["chat.listChats"][0]?.output.items[0]?.id);
  const calls = await routeImagine(page, caller);
  await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId, mode: "free", prompt: SEED_PROMPT } });
  await page.getByRole("button", { name: IMAGINE_MORE_OPTIONS_NAME, exact: true }).click();
  const sizes = page.getByRole("group", { name: IMAGE_SIZE_FIELD_NAME, exact: true });
  await expect(sizes.getByRole("button", { name: IMAGE_SIZE_LABELS.portrait2k, exact: true })).toBeVisible();
  await expect(sizes.getByRole("button", { name: IMAGE_SIZE_LABELS.portrait4k, exact: true })).toHaveCount(0);
  await sizes.getByRole("button", { name: IMAGE_SIZE_LABELS.portrait2k, exact: true }).click();
  await page.getByRole("button", { name: IMAGINE_GENERATE_NAME, exact: true }).click();
  await expect.poll(() => calls.count("chat.generateImage")).toBe(1);
  expect(calls.lastInput("chat.generateImage")).toMatchObject({ chatId, size: "portrait2k" });
});

test("a model that lists no size tier offers the plain presets and no larger one", async ({ corpus, mount, page }) => {
  const chatId = typeIdSchema(ID_PREFIX.chat).parse(corpus.reads["chat.listChats"][0]?.output.items[0]?.id);
  await routeImagine(page);
  await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId, mode: "free", prompt: SEED_PROMPT } });
  await page.getByRole("button", { name: IMAGINE_MORE_OPTIONS_NAME, exact: true }).click();
  const sizes = page.getByRole("group", { name: IMAGE_SIZE_FIELD_NAME, exact: true });
  await expect(sizes.getByRole("button", { name: IMAGE_SIZE_LABELS.portrait, exact: true })).toBeVisible();
  await expect(sizes.getByRole("button", { name: IMAGE_SIZE_LABELS.portrait2k, exact: true })).toHaveCount(0);
  await expect(sizes.getByRole("button", { name: IMAGE_SIZE_LABELS.portrait4k, exact: true })).toHaveCount(0);
});

test.describe("on a phone at the browser's enlarged text", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  for (const scale of PLATFORM_TEXT_SCALES) {
    // The count digits cannot be cut, so this is a control: the filled count strip holds one cell per count, inside the strip, at every size.
    test(`at ${String(scale * 100)}% text the picture count strip holds a cell for each count inside the strip`, async ({ corpus, mount, page }) => {
      await using _textSize = await setPlatformTextSize(page, scale);
      const chatId = typeIdSchema(ID_PREFIX.chat).parse(corpus.reads["chat.listChats"][0]?.output.items[0]?.id);
      await routeImagine(page);
      await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId, mode: "free", prompt: SEED_PROMPT } });
      await page.getByRole("button", { name: IMAGINE_MORE_OPTIONS_NAME, exact: true }).click();
      const counts = page.getByRole("group", { name: IMAGINE_COUNT_NAME, exact: true });
      await expect(counts).toBeVisible();
      const layout = await toggleStripLayout(counts);
      expect(layout.cutWords).toHaveLength(MAX_IMAGE_COUNT - MIN_IMAGE_COUNT + 1);
      expect(nonEmpty(layout.cutWords).filter((cut) => cut > 0)).toEqual([]);
      expect(layout.pastStrip).toBeLessThanOrEqual(LAYOUT_SUBPIXEL_PX);
    });
  }
});

// A room both people sit in. The host is whoever the room read says it is for each of them, never assumed from the corpus.
async function sharedRoomViewers(corpus: CorpusPlayback): Promise<{ readonly chatId: ChatId; readonly host: Caller; readonly member: Caller }> {
  const memberId = corpus.memberIdentities?.sharedMember.viewer.userId;
  const room = corpus.reads["chat.getChat"].find(({ output }) => output.participants.some((person) => person.userId === memberId))?.output;
  if (memberId === undefined || room === undefined) {
    throw new Error("The corpus has no shared human room");
  }
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { localMultiUser: true } });
  // The multi-user toggle is read when a caller is built, so both callers are made after it is set.
  const owner = await root.internalCallerFor(root.ownerId);
  const guest = await root.internalCallerFor(memberId);
  const ownerIsHost = (await owner.chat.getChat({ chatId: room.id })).viewerIsHost;
  return { chatId: typeIdSchema(ID_PREFIX.chat).parse(room.id), host: ownerIsHost ? owner : guest, member: ownerIsHost ? guest : owner };
}

async function pickCount(page: Page, count: string): Promise<void> {
  await page.getByRole("button", { name: IMAGINE_MORE_OPTIONS_NAME, exact: true }).click();
  await page.getByRole("group", { name: IMAGINE_COUNT_NAME, exact: true }).getByRole("button", { name: count, exact: true }).click();
}

test("a room member is told the host pays, a host is told they do, and both read the room's picture sentence", async ({ corpus, mount, page }) => {
  const { chatId, host, member } = await sharedRoomViewers(corpus);
  for (const [viewer, hostPays] of [
    [member, true],
    [host, false],
  ] as const) {
    await routeImagine(page, viewer);
    const mounted = await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId, mode: "free", prompt: SEED_PROMPT } });
    await expect(page.locator('[data-slot="imagine-room-pictures-note"]')).toHaveText(ROOM_PICTURES_NOTE);
    await pickCount(page, "3");
    // Who pays is the behavior under test: the viewer's own payer is named and the other one is not.
    const spend = page.locator('[data-slot="imagine-count-spend"]');
    await expect(spend).toContainText(hostPays ? IMAGINE_HOST_PAYS_TEXT : IMAGINE_YOU_PAY_TEXT);
    await expect(spend).not.toContainText(hostPays ? IMAGINE_YOU_PAY_TEXT : IMAGINE_HOST_PAYS_TEXT);
    await mounted.unmount();
  }
});

test("no payer is named until the room read says who the viewer is", async ({ corpus, mount, page }) => {
  const chatId = typeIdSchema(ID_PREFIX.chat).parse(corpus.reads["chat.listChats"][0]?.output.items[0]?.id);
  const caller = await root.internalCallerFor(root.ownerId);
  const roomRead = holdServed();
  await using held = new AsyncDisposableStack();
  held.defer(roomRead.release);
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, ["sessions.me", "settings.getUserSettings", "connection.listBindings"]),
    ...serveCorpusProcedures(caller, ["chat.getChat"], () => roomRead),
  });
  await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId, mode: "free", prompt: SEED_PROMPT } });
  await roomRead.requested;
  await pickCount(page, "3");
  await expect(page.getByRole("status")).toHaveText("");
  await expect(page.locator('[data-slot="imagine-count-spend"]')).toHaveCount(0);
  roomRead.release();
  await expect(page.locator('[data-slot="imagine-count-spend"]')).toBeVisible();
});

test("the spend line is a live region that is mounted before it has words", async ({ corpus, mount, page }) => {
  const chatId = typeIdSchema(ID_PREFIX.chat).parse(corpus.reads["chat.listChats"][0]?.output.items[0]?.id);
  await routeImagine(page);
  await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId, mode: "free", prompt: SEED_PROMPT } });
  await page.getByRole("button", { name: IMAGINE_MORE_OPTIONS_NAME, exact: true }).click();
  const status = page.getByRole("status");
  await expect(status).toHaveText("");
  await page.getByRole("group", { name: IMAGINE_COUNT_NAME, exact: true }).getByRole("button", { name: "2", exact: true }).click();
  await expect(status).toContainText("2 images");
});

test("the count stays in the Generate label with the options collapsed", async ({ corpus, mount, page }) => {
  const chatId = typeIdSchema(ID_PREFIX.chat).parse(corpus.reads["chat.listChats"][0]?.output.items[0]?.id);
  await routeImagine(page);
  await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId, mode: "free", prompt: SEED_PROMPT } });
  await pickCount(page, "4");
  await page.getByRole("button", { name: IMAGINE_MORE_OPTIONS_NAME, exact: true }).click();
  await expect(page.getByRole("textbox", { name: IMAGE_NEGATIVE_PROMPT_FIELD_NAME, exact: true })).toBeHidden();
  // The label's own template is the subject: the chosen count is in the name, and the name is no longer the single-image one.
  const generate = page.getByRole("button", { name: IMAGINE_GENERATE_NAME });
  await expect(generate).toHaveAccessibleName(/\b4\b/u);
  await expect(generate).not.toHaveAccessibleName(IMAGINE_GENERATE_NAME);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 430, height: 740 }, isMobile: true, hasTouch: true });
  test("every count toggle meets the touch floor on both axes", async ({ corpus, mount, page }) => {
    const chatId = typeIdSchema(ID_PREFIX.chat).parse(corpus.reads["chat.listChats"][0]?.output.items[0]?.id);
    await routeImagine(page);
    await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId, mode: "free", prompt: SEED_PROMPT } });
    await page.getByRole("button", { name: IMAGINE_MORE_OPTIONS_NAME, exact: true }).click();
    const group = page.getByRole("group", { name: IMAGINE_COUNT_NAME, exact: true });
    const toggles = group.getByRole("button");
    const floor = await resolvedLength(page, TOKENS["size.touch-target"].value, group);
    for (let index = 0; index < (await toggles.count()); index += 1) {
      const box = await settledBox(toggles.nth(index));
      expect(box.width).toBeGreaterThanOrEqual(floor - 1);
      expect(box.height).toBeGreaterThanOrEqual(floor - 1);
    }
  });
});

test("choosing a count above one moves nothing above the charge line, and the negative prompt counts toward its cap", async ({ corpus, mount, page }) => {
  const chatId = typeIdSchema(ID_PREFIX.chat).parse(corpus.reads["chat.listChats"][0]?.output.items[0]?.id);
  await routeImagine(page);
  await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId, mode: "free", prompt: SEED_PROMPT } });
  await page.getByRole("button", { name: IMAGINE_MORE_OPTIONS_NAME, exact: true }).click();
  const size = page.getByRole("group", { name: IMAGE_SIZE_FIELD_NAME, exact: true });
  const before = await settledBox(size);
  await page.getByRole("group", { name: IMAGINE_COUNT_NAME, exact: true }).getByRole("button", { name: "3", exact: true }).click();
  await expect(page.locator('[data-slot="imagine-count-spend"]')).toBeVisible();
  expect((await settledBox(size)).y).toBe(before.y);

  const negative = page.getByRole("textbox", { name: IMAGE_NEGATIVE_PROMPT_FIELD_NAME, exact: true });
  await negative.fill("x".repeat(MAX_NEGATIVE_CHARS * 0.5));
  await expect(page.getByText(`${MAX_NEGATIVE_CHARS * 0.5}/${MAX_NEGATIVE_CHARS}`, { exact: true })).toHaveCount(0);
  await negative.fill("x".repeat(MAX_NEGATIVE_CHARS * 0.9));
  await expect(page.getByText(`${MAX_NEGATIVE_CHARS * 0.9}/${MAX_NEGATIVE_CHARS}`, { exact: true })).toBeVisible();
});
