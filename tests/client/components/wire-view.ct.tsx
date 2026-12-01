// @subject packages/client/src/components/wire-view.tsx
// A live provider capture renders through the one wire view: the body's messages as role-labelled rows in the order the
// provider sent them, its tool definition with the literal schema it carried, and the send settings it ran under. The
// stored-variant arm is the same renderer, mounted by the chat viewer's own CTs.
import { wireCaptureSchema } from "@orb/contracts/debug";
import { expect, test } from "@orb/testkit/ct-corpus";
import { WIRE_TOOLS_HEADING } from "#client/components/wire-view-names.ts";
import type { WireCaptureStory } from "./_wire-view-stories.tsx";

const STORIES = "tests/client/components/_wire-view-stories";
const SYSTEM = "You are a familiar.";
const ASK = "List the files.";
const ANSWER = "I will run ls.";
const TOOL = "run_bash";
const TEMPERATURE = 0.4;

const CAPTURE = wireCaptureSchema.parse({
  api: "chat-completions",
  wire: "openai-compat",
  providerId: "deepseek",
  model: "deepseek-chat",
  at: 1_766_000_000_000,
  body: {
    model: "deepseek-chat",
    temperature: TEMPERATURE,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: ASK },
      { role: "assistant", content: ANSWER },
    ],
    tools: [{ type: "function", function: { name: TOOL, parameters: { type: "object", properties: { script: { type: "string" } } } } }],
  },
});

test("a captured provider body draws its messages by role, its tool schema and its send settings", async ({ mount, page }) => {
  await mount<typeof WireCaptureStory>(`${STORIES}/WireCaptureStory`, { capture: CAPTURE });

  const shown = page.locator("body");
  await expect(shown).toContainText(`[system] ${SYSTEM}`);
  await expect(shown).toContainText(`[user] ${ASK}`);
  await expect(shown).toContainText(`[assistant] ${ANSWER}`);
  await expect(shown).toContainText(`${WIRE_TOOLS_HEADING} (1)`);
  await expect(page.getByText(TOOL, { exact: true })).toHaveCount(1);
  await expect(shown).toContainText('"script": {');
  await expect(shown).toContainText(`"temperature": ${String(TEMPERATURE)}`);

  const text = (await shown.textContent()) ?? "";
  const at = [`[system] ${SYSTEM}`, `[user] ${ASK}`, `[assistant] ${ANSWER}`].map((line) => text.indexOf(line));
  expect(at[0]).toBeGreaterThanOrEqual(0);
  expect(at).toEqual(at.toSorted((a, b) => a - b));
});
