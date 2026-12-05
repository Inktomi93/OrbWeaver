// @subject packages/server/src/domain/chat/assembly/sampler-names.ts
// The DRY sequence breakers a real turn sends are literal strings: every macro rendered against the room as the prompt
// renders it, a one-macro name broken into its words beside the whole name, every input form split out, repeats
// dropped. The server compares strings and knows no `{{char}}`, so an unrendered breaker never breaks anything.

import type { EndpointFeatures } from "@orb/contracts/inference";
import { DEFAULT_PERSONA_NAME } from "@orb/kit/persona";
import { expect, test } from "@orb/testkit/node";
import { CHARACTER, declared, samplerRoom, turnBody } from "./sampler-room.fixtures.ts";

// A list entry, the same macro twice, a speaker tag, SillyTavern's JSON array string and text-generation-webui's
// quoted comma form.
const BREAKERS = ["\n", "{{char}}", "{{user}}:", '["*", "\\""]', "{{char}}", '"-", "~"'];
const LITERAL = ["\n", CHARACTER, "Mary", "Jane", "Watson", `${DEFAULT_PERSONA_NAME}:`, "*", '"', "-", "~"];
const DRY = { min: 0, max: 5 };

/** The corpus connection's own declaration with the DRY samplers stated, so the breakers ride the top level as the
 *  llama.cpp and KoboldCpp rows spell them, or with the vLLM envelope declared instead. */
function dryDeclaration(features: EndpointFeatures): ReturnType<typeof declared> {
  return declared(
    features,
    features.samplerEnvelope === undefined ? { temperature: { min: 0, max: 2 }, dryMultiplier: DRY, drySequenceBreakers: true } : undefined,
  );
}

const room = (breakers: string[] = BREAKERS): ReturnType<typeof samplerRoom> => samplerRoom({ params: { dryMultiplier: 0.8, drySequenceBreakers: breakers } });

test("a breaker list with {{char}}, {{user}} and a JSON array entry rides the top level as resolved literals with the name's words", async () => {
  await using h = await room();
  const body = await turnBody(h, dryDeclaration({}));
  expect(body["dry_sequence_breakers"]).toEqual(LITERAL);
});

test("the vLLM envelope carries the same resolved literals", async () => {
  await using h = await room();
  const body = await turnBody(h, dryDeclaration({ samplerEnvelope: "vllm-xargs" }));
  expect(body["vllm_xargs"]).toMatchObject({ ["dry_sequence_breakers"]: LITERAL });
  expect(body).not.toHaveProperty("dry_sequence_breakers");
});

// A name's words break a repeat only when the whole entry is the one macro: text around it is another string, whose
// words are not a name's.
test("a macro with text around it renders whole and adds no name words, while the bare macro beside it does", async () => {
  await using h = await room(["{{char}}:", "talks to {{char}}", "{{char}}"]);
  const body = await turnBody(h, dryDeclaration({}));
  expect(body["dry_sequence_breakers"]).toEqual([`${CHARACTER}:`, `talks to ${CHARACTER}`, CHARACTER, "Mary", "Jane", "Watson"]);
});
