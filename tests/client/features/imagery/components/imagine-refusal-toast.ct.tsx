// @subject packages/client/src/features/imagery/hooks/use-imagery-mutations.ts
// A picture the image planner refused names the rule it broke in the generate toast, such as a ratio the model does not
// take, and a failure that names no rule keeps the plain generate toast.
import { PROVIDER_FAILURE_REASON_PREFIX } from "@orb/contracts/chat";
import type { ImageRefusalCause } from "@orb/contracts/inference";
import { IMAGE_REFUSAL_CAUSES, imageRefusalDetail } from "@orb/contracts/inference";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { noticeToast, routeTrpc, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { IMAGE_REFUSAL_COPY } from "#client/features/imagery/lib/image-refusal-copy.ts";
import { GENERATE_FAILED_TOAST, IMAGINE_GENERATE_NAME } from "#client/features/imagery/lib/imagine-names.ts";
import type { ImagineOptionsStory } from "./_imagine-options-stories.tsx";

const STORY = "tests/client/features/imagery/components/_imagine-options-stories/ImagineOptionsStory";
const SEED_PROMPT = "A lantern over a harbour";
const INVALID_REASON = `${PROVIDER_FAILURE_REASON_PREFIX}invalid`;

let root: Awaited<ReturnType<typeof createCorpusHarness>>;
test.beforeAll(async () => {
  root = await createCorpusHarness();
});
test.afterAll(async () => {
  await root[Symbol.asyncDispose]();
});

// The spend fails at the wire as the error formatter shapes a refused image request: the planner's sentence in the
// message, its rules in `data.detail`.
async function routeRefusal(page: Page, causes: readonly ImageRefusalCause[]): Promise<void> {
  const caller = await root.internalCallerFor(root.ownerId);
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, ["sessions.me", "settings.getUserSettings", "chat.getChat", "connection.listBindings"]),
    ...serveCorpusProcedures(caller, ["chat.generateImage"], () =>
      trpcError({
        code: "BAD_REQUEST",
        message: "image-model takes no 3:2 aspect ratio; it takes 1:1, 16:9",
        reason: INVALID_REASON,
        ...(causes.length === 0 ? {} : { detail: imageRefusalDetail(causes) }),
      }),
    ),
  });
}

for (const cause of IMAGE_REFUSAL_CAUSES) {
  test(`a request refused for ${cause} names that rule in the toast`, async ({ corpus, mount, page }) => {
    const chatId = typeIdSchema(ID_PREFIX.chat).parse(corpus.reads["chat.listChats"][0]?.output.items[0]?.id);
    await routeRefusal(page, [cause]);
    await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId, mode: "free", prompt: SEED_PROMPT } });
    await page.getByRole("button", { name: IMAGINE_GENERATE_NAME, exact: true }).click();
    await expect(noticeToast(page, { title: IMAGE_REFUSAL_COPY[cause] })).toBeVisible();
  });
}

test("a failure that names no rule keeps the plain generate toast", async ({ corpus, mount, page }) => {
  const chatId = typeIdSchema(ID_PREFIX.chat).parse(corpus.reads["chat.listChats"][0]?.output.items[0]?.id);
  await routeRefusal(page, []);
  await mount<typeof ImagineOptionsStory>(STORY, { seed: { chatId, mode: "free", prompt: SEED_PROMPT } });
  await page.getByRole("button", { name: IMAGINE_GENERATE_NAME, exact: true }).click();
  await expect(noticeToast(page, { title: GENERATE_FAILED_TOAST })).toBeVisible();
});
