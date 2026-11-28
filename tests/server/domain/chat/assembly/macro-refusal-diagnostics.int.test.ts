// @subject packages/server/src/domain/chat/assembly/macros.ts
// @subject packages/server/src/domain/chat/engine/pipeline.ts
// A card whose `{{expr}}` spends the CEL budget renders that macro empty. The assembly records why: a host reads the
// refusal on the assembly trace, and a turn leaves one log line naming the card and the refusal code, never the
// expression the card carries.

import { createCharacterSchema } from "@orb/contracts/character";
import { CEL_EVAL_ERROR_CODES } from "@orb/kit/cel";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import { z } from "zod";

const CARD_NAME = "Aria";
const [, CEL_COST_EXCEEDED] = CEL_EVAL_ERROR_CODES;
// Cubic over a list of 200: spends more than one meter, so the render refuses it.
const RUNAWAY_BODY = "l.map(a, l.map(b, l.map(c, a+b+c))).size()";
const RUNAWAY = `{{expr::cel.bind(l, "${"a".repeat(200)}".split(""), ${RUNAWAY_BODY})}}`;
const LOG_SCAN_LIMIT = 200;
// A refusal line is the record that carries the `refusals` field: the case reads what it names, not its prose.
const refusalLineSchema = z.looseObject({
  refusals: z.array(z.strictObject({ card: z.string(), code: z.string(), count: z.number() })),
});

async function room(description: string): ReturnType<typeof createChatRoot> {
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "A reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  return await createChatRoot({
    memoryEnabled: false,
    server: { logLevel: "warn" },
    characters: [createCharacterSchema.parse({ handle: "aria", name: CARD_NAME, description })],
    providerFetch: (input, init) => physical.execute(new Request(input, init)),
  });
}

async function sendTurn(h: Awaited<ReturnType<typeof room>>): Promise<void> {
  const outcome = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "hello" });
  expect(outcome.aborted).toBe(false);
}

/** The log lines of the turn that name a refusal, as the lines themselves and as parsed. */
function refusalLines(h: Awaited<ReturnType<typeof room>>): { readonly raw: string; readonly refusals: z.infer<typeof refusalLineSchema>["refusals"] }[] {
  return h.root.observability.logLines(LOG_SCAN_LIMIT).flatMap((raw) => {
    const parsed = refusalLineSchema.safeParse(JSON.parse(raw));
    return parsed.success ? [{ raw, refusals: parsed.data.refusals }] : [];
  });
}

test("a card that spends the CEL budget is logged once for its turn by card and refusal code, never by expression", async () => {
  await using h = await room(`BEFORE ${RUNAWAY} AFTER`);
  await sendTurn(h);
  const lines = refusalLines(h);
  expect(lines).toHaveLength(1);
  expect(present(lines[0]).refusals).toEqual([{ card: CARD_NAME, code: CEL_COST_EXCEEDED, count: 1 }]);
  expect(present(lines[0]).raw).not.toContain(RUNAWAY_BODY);
});

test("the assembly trace lists the refused expression under its card, and a plain card leaves neither a trace entry nor a log line", async () => {
  await using refused = await room(`BEFORE ${RUNAWAY} AFTER`);
  const { trace } = await refused.root.services.chat.previewAssembly({
    signal: new AbortController().signal,
    principal: refused.owner,
    chatId: refused.chatId,
  });
  expect(trace.macroDiagnostics).toMatchObject([{ source: CARD_NAME, severity: "error", code: "expr-error", refusal: CEL_COST_EXCEEDED }]);

  await using plain = await room("A plain card.");
  const control = await plain.root.services.chat.previewAssembly({ signal: new AbortController().signal, principal: plain.owner, chatId: plain.chatId });
  expect(control.trace.macroDiagnostics).toBeUndefined();
  await sendTurn(plain);
  expect(refusalLines(plain)).toEqual([]);
});
