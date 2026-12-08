// @subject packages/server/src/domain/chat/assembly/shape.ts
// @subject packages/server/src/domain/chat/assembly/trace.ts
// The host's SHAPE trace reports what the next turn's assembly did: each stage's row count, the same-role merges between
// them, and for each delivered row its role, voice, provenance and declared kind. Read through the composed root's
// `chat.getShapeTrace`, which runs the production shape over the room's real canon.

import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";
import { textRoom } from "../scenario-physical.ts";

const REPLY = "r1";

test("the trace counts each stage's rows, the merges between them, and names each delivered row's voice, provenance and kind", async () => {
  // `content` names label every canon row, so a canon row that has no text of its own still takes a label.
  await using h = await textRoom([REPLY], { promptConfig: { ...DEFAULT_PROMPT_CONFIG, namesBehavior: "content" } });
  const { chatId, owner } = h;
  const chat = h.root.services.chat;
  // Two adjacent user rows, then a turn and its reply.
  await chat.commitMessage({ principal: owner, chatId, content: "prelude one" });
  await chat.commitMessage({ principal: owner, chatId, content: "prelude two" });
  expect((await chat.send({ principal: owner, chatId, content: "alpha" })).aborted).toBe(false);
  // A user row of only spaces: the squash drops it, and the name stamp's label gives it text again.
  await chat.commitMessage({ principal: owner, chatId, content: "   " });
  // The chat's own injection, which the splice places beside the new-chat marker it always adds.
  await h.caller.chat.setChatInjection({ chatId, position: "in_chat", role: "system", depth: 1, order: 0, content: "NOTE" });

  const trace = await chat.getShapeTrace({ principal: owner, chatId, signal: new AbortController().signal });

  // Canon: prelude one, prelude two, alpha, the reply, the spaces. Injected: the marker and the note on top. The squash
  // drops the spaces row and joins no user row: the marker and each stored row keep their own rows, which the wire
  // groups into one turn. The name stamp gives the spaces row its label, so the next count holds it.
  expect(trace.stageCounts).toEqual({ withTail: 5, injected: 7, squashed: 6, named: 7 });
  // The spaces row the squash drops is the one row fewer.
  expect(trace.squashMerges).toBe(1);

  const [character] = h.characters;
  const voice = character?.name ?? "";
  expect(voice).not.toBe("");
  // Every delivered row names its one source: the marker is assembly's own, and no row hides an injection in a player's.
  expect(trace.rows.map(({ chars, ...row }) => row)).toEqual([
    { role: "user", source: "assembled" },
    { role: "user", source: "canon", kind: "standard" },
    { role: "user", source: "canon", kind: "standard" },
    { role: "user", source: "canon", kind: "standard" },
    { role: "assistant", name: voice, source: "canon", kind: "standard" },
    // The note is a system row the level folds into user text; it leads the spaces row it sits above.
    { role: "user", source: "assembled", folded: "level" },
    { role: "user", source: "canon", kind: "standard" },
  ]);
  // The reply's size is its labelled text.
  expect(trace.rows[4]?.chars).toBe(`${voice}: ${REPLY}`.length);
});
