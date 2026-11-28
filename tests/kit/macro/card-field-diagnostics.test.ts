// A diagnostic raised inside a card field's own text names that field, so a reader can tell which of a card's fields carried
// the macro; a diagnostic raised in the text the call sat in names none. A nested field keeps the innermost name.
// @subject packages/kit/src/macro/registry.ts

import type { MacroDiagnostic } from "@orb/kit/macro";
import { processMacros } from "@orb/kit/macro";
import { expect, test } from "@orb/testkit/node";

function diagnose(text: string, fields: { readonly description?: string; readonly personality?: string; readonly scenario?: string }): MacroDiagnostic[] {
  const diagnostics: MacroDiagnostic[] = [];
  processMacros(text, { char: "Aria", user: "Bob", persona: "", scenario: "", env: {}, diagnostics, ...fields });
  return diagnostics;
}

test("a macro flagged inside the description names the description", () => {
  expect(diagnose("{{description}}", { description: "Hi {{nosuchmacro}}" })).toMatchObject([{ code: "unknown-macro", field: "description" }]);
});

test("each card field names itself on what it carries, and a macro in the call's own text names none", () => {
  const diagnostics = diagnose("{{unknownhere}} {{personality}} {{scenario}}", { personality: "{{nosuchone}}", scenario: "{{nosuchtwo}}" });
  expect(diagnostics.map(({ message, field }) => [message, field])).toEqual([
    ["unknown macro {{unknownhere}}", undefined],
    ["unknown macro {{nosuchone}}", "personality"],
    ["unknown macro {{nosuchtwo}}", "scenario"],
  ]);
});

test("a field read inside another field keeps the innermost field's name", () => {
  expect(diagnose("{{description}}", { description: "{{personality}}", personality: "{{nosuchmacro}}" })).toMatchObject([
    { code: "unknown-macro", field: "personality" },
  ]);
});
