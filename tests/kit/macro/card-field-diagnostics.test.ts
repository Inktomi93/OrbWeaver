// A diagnostic raised inside a card field's own text names that field, so a reader can tell which of a card's fields carried
// the macro; a diagnostic raised in the text the call sat in names none. A nested field keeps the innermost name.
// @subject packages/kit/src/macro/registry.ts

import type { MacroContext, MacroDiagnostic } from "@orb/kit/macro";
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
  expect(diagnostics.map(({ code, field }) => [code, field])).toEqual([
    ["unknown-macro", undefined],
    ["unknown-macro", "personality"],
    ["unknown-macro", "scenario"],
  ]);
  // Each message names the macro it flags, so the field it carries is not read off a different diagnostic.
  expect(diagnostics.map(({ message }) => message)).toEqual([
    expect.stringContaining("{{unknownhere}}"),
    expect.stringContaining("{{nosuchone}}"),
    expect.stringContaining("{{nosuchtwo}}"),
  ]);
});

// Every macro that reads a card field names it by the card's own key, so the editor's label for that key is the one a diagnostic prints.
const MACRO_READS: readonly { readonly macro: string; readonly field: NonNullable<MacroDiagnostic["field"]>; readonly context: Partial<MacroContext> }[] = [
  { macro: "mesexamples", field: "exampleMessages", context: { exampleMessages: "{{nosuchmacro}}" } },
  { macro: "charSysInfo", field: "systemPrompt", context: { charSysInfo: "{{nosuchmacro}}" } },
  { macro: "charPostHistory", field: "postHistoryInstructions", context: { charPostHistory: "{{nosuchmacro}}" } },
];

test.each(MACRO_READS)("{{$macro}} names the card's $field key on what it carries", ({ macro, field, context }) => {
  const diagnostics: MacroDiagnostic[] = [];
  processMacros(`{{${macro}}}`, { char: "Aria", user: "Bob", persona: "", scenario: "", env: {}, diagnostics, ...context });
  expect(diagnostics).toMatchObject([{ code: "unknown-macro", field }]);
});

test("a field read inside another field keeps the innermost field's name", () => {
  expect(diagnose("{{description}}", { description: "{{personality}}", personality: "{{nosuchmacro}}" })).toMatchObject([
    { code: "unknown-macro", field: "personality" },
  ]);
});
