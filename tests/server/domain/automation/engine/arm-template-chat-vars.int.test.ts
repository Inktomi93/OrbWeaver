// A chat rule's arm templates read the chat's own variables through `{{getvar}}` and `{{hasvar}}`, the same variables
// `{{expr::vars.…}}` reads, and a `{{setvar}}` inside one template stays inside that render.
// @subject packages/server/src/domain/automation/substrate/macro-render.ts

import { createBookSchema } from "@orb/contracts/world-info";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { enabledRule } from "../runtime.fixtures.ts";

const KEY = "mood";
const VALUE = "calm";

/** Fires a chat rule on `chatOpened` whose arms are a chat-variable write and then one world book entry per template,
 *  and returns the entries' content in arm order. */
async function firedEntries(templates: readonly string[], setsVariable: boolean): Promise<readonly string[]> {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const { chat } = await root.services.chat.startChat({ principal, characterIds: [], opening: "none" });
  const book = await root.services.worldInfo.createBook({ principal, input: createBookSchema.parse({ name: "Template witness" }) });
  await root.services.worldInfo.attachToChat({ principal, chatId: chat.id, bookId: book.id });
  await enabledRule(root, {
    chatId: chat.id,
    name: "Chat variable templates",
    trigger: { bus: "chat", type: "chatOpened" },
    predicateCel: null,
    actions: [
      ...(setsVariable ? [{ type: "set_variable" as const, scope: "chat" as const, key: KEY, op: "set" as const, value: VALUE }] : []),
      ...templates.map((contentTemplate, index) => ({
        type: "insert_world_info_entry" as const,
        bookId: book.id,
        entryKey: `entry-${String(index)}`,
        keys: ["loom"],
        contentTemplate,
        confirmFirst: false,
      })),
    ],
  });
  await root.services.automation.handleEvent({ type: "chatOpened", chatId: chat.id });
  const entries = await root.services.worldInfo.listEntries({ principal, bookId: book.id });
  return entries.map((entry) => entry.content).toSorted();
}

test("a chat rule's template reads the chat's variable through getvar and hasvar", async () => {
  expect(await firedEntries([`[{{getvar::${KEY}}}] [{{hasvar::${KEY}}}]`], true)).toEqual([`[${VALUE}] [true]`]);
});

test("a chat rule's dry run previews the chat's variable the live render reads, through getvar and expr alike", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const { chat } = await root.services.chat.startChat({ principal, characterIds: [], opening: "none" });
  const book = await root.services.worldInfo.createBook({ principal, input: createBookSchema.parse({ name: "Preview witness" }) });
  await root.services.worldInfo.attachToChat({ principal, chatId: chat.id, bookId: book.id });
  await enabledRule(root, {
    chatId: chat.id,
    name: "Writes the variable",
    trigger: { bus: "chat", type: "chatOpened" },
    predicateCel: null,
    actions: [{ type: "set_variable", scope: "chat", key: KEY, op: "set", value: VALUE }],
  });
  await root.services.automation.handleEvent({ type: "chatOpened", chatId: chat.id });
  const previewed = await enabledRule(root, {
    chatId: chat.id,
    name: "Reads the variable",
    trigger: { bus: "chat", type: "messageCommitted" },
    predicateCel: null,
    actions: [
      {
        type: "insert_world_info_entry",
        bookId: book.id,
        entryKey: "preview",
        keys: ["loom"],
        contentTemplate: `[{{getvar::${KEY}}}] [{{expr::vars.${KEY}}}]`,
        confirmFirst: false,
      },
    ],
  });
  const { arms } = await root.services.automation.testRule({ principal, ruleId: previewed.id });
  expect(arms).toEqual([{ type: "insert_world_info_entry", renderedPreview: `[${VALUE}] [${VALUE}]` }]);
  // A preview executes nothing: no entry landed.
  expect(await root.services.worldInfo.listEntries({ principal, bookId: book.id })).toEqual([]);
});

test("a variable nothing set reads empty through both macros", async () => {
  expect(await firedEntries([`[{{getvar::${KEY}}}] [{{hasvar::${KEY}}}]`], false)).toEqual(["[] []"]);
});

test("a setvar inside one template does not reach the template of the next arm", async () => {
  // The two renders are told apart by a leading tag; the second arm would read "2: [9]" if the write leaked.
  expect(await firedEntries(["1:{{setvar::scratch::9}}{{getvar::scratch}}", "2:{{getvar::scratch}}"], false)).toEqual(["1:9", "2:"]);
});
