import { tokenizeContent } from "@orb/kit/content";
import { expect, test } from "@orb/testkit/node";
import { contentSpansToBlocks } from "#contracts/chat/content-blocks.ts";
import { CONTENT_CLASS_POLICY } from "#contracts/chat/content-classes.ts";
import { textRoom } from "../scenario-physical.ts";

const VISIBLE = "The witness speaks.";
const HIDDEN = '<lie character="Witness" truth="the key is missing"/>';
const UNKNOWN = '<teleport destination="tower"/>';
const DICE = "[dice: Perception 1d20+2 → 17]";
const CHOICES = ":::choices\n1. Ask about the key\n2. Leave\n:::";
const CARD = ':::card title="Witness"\n<div>The witness card.</div>\n:::';
const BODY = `${VISIBLE}${HIDDEN}${UNKNOWN}${DICE}\n![portrait](https://example.test/portrait.png)\n${CHOICES}\n${CARD}`;

test("a real turn keeps hidden and directive bytes model-readable while the reading projection conceals them", async () => {
  await using h = await textRoom(["The witness answers."]);
  const params = { principal: h.owner, chatId: h.chatId };
  const committed = await h.root.services.chat.commitMessage({ ...params, content: BODY });
  expect(committed.aborted).toBe(false);
  const stored = committed.messages[0];
  if (stored === undefined) {
    throw new Error("the public content commit returned no stored row");
  }
  expect(stored.content).toBe(BODY);
  const blocks = contentSpansToBlocks(tokenizeContent(stored.content));
  expect(blocks).toContainEqual({ kind: "markdown", md: `${VISIBLE}${DICE}\n` });
  expect(blocks).toContainEqual({ kind: "choices", options: ["Ask about the key", "Leave"] });
  expect(JSON.stringify(blocks)).not.toContain("the key is missing");
  expect(JSON.stringify(blocks)).not.toContain("teleport");

  expect((await h.root.services.chat.generate(params)).aborted).toBe(false);
  await h.root.settleBackground();
  const requests = h.requests.filter((candidate) => new URL(candidate.url).pathname.endsWith("/chat/completions"));
  expect(requests).toHaveLength(1);
  const request = requests[0];
  if (request === undefined) {
    throw new Error("the real turn did not reach its physical provider");
  }
  const wire = await request.clone().text();
  // Each full-class span rides as its stored bytes.
  const fullBytes = [
    ["text", VISIBLE],
    ["hidden", JSON.stringify(HIDDEN).slice(1, -1)],
    ["unknown-directive", JSON.stringify(UNKNOWN).slice(1, -1)],
    ["dice", DICE],
  ] as const;
  for (const [kind, bytes] of fullBytes) {
    expect(CONTENT_CLASS_POLICY[kind].wire, kind).toBe("full");
    expect(wire, kind).toContain(bytes);
  }
  expect(wire).toContain("[image: portrait]");
  expect(wire).not.toContain("https://example.test/portrait.png");
  expect(CONTENT_CLASS_POLICY.choices.wire).toBe("drop");
  expect(wire).not.toContain("Ask about the key");
  expect(wire).not.toContain(":::choices");
  // A chat with no game has no card window, so a stub-class card rides whole.
  expect(CONTENT_CLASS_POLICY.card.wire).toBe("stub");
  expect(wire).toContain(JSON.stringify(CARD).slice(1, -1));
  expect(wire).not.toContain("[card: Witness]");
});
