// The splice tokens a template row declares (`{{note}}`, `{{input}}`, `{{name}}`) are known to that row's own field: its
// diagnostics never call one unknown, while a name no row declares still is.
// @subject packages/client/src/features/preset/lib/template-rows.ts

import { BUILTIN_MACRO_SUGGESTIONS, macroTextDiagnostics } from "@orb/client/lib";
import { TEMPLATE_DEFS } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";
import { templateFieldSuggestions } from "#client/features/preset/lib/template-rows.ts";

const UNDECLARED = "{{nosuchmacro}}";

const tokensOf = (def: (typeof TEMPLATE_DEFS)[number]): readonly string[] => def.caps.flatMap((cap) => (cap.kind === "tokens" ? cap.tokens : []));

test("every template that declares splice tokens lists none of them as unknown, and still flags an undeclared name", () => {
  const declaring = TEMPLATE_DEFS.filter((def) => tokensOf(def).length > 0);
  // The positive control: the registry holds rows with tokens, so the loop below cannot pass by being empty.
  expect(declaring.length).toBeGreaterThan(0);
  for (const def of declaring) {
    const suggestions = templateFieldSuggestions(def, BUILTIN_MACRO_SUGGESTIONS);
    const text = `${tokensOf(def).join(" ")} ${UNDECLARED}`;
    expect(
      macroTextDiagnostics(text, suggestions).map((entry) => entry.macro),
      def.id,
    ).toEqual([UNDECLARED]);
  }
});

test("a row with no declared tokens gets the base list itself, so its fuzzy index is shared", () => {
  const bare = TEMPLATE_DEFS.find((def) => tokensOf(def).length === 0);
  if (bare === undefined) {
    throw new Error("The registry must hold a row with no splice tokens");
  }
  expect(templateFieldSuggestions(bare, BUILTIN_MACRO_SUGGESTIONS)).toBe(BUILTIN_MACRO_SUGGESTIONS);
});
