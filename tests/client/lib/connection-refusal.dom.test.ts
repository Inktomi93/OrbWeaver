// Entry: `connectionFieldRefusalOf` and `connectionEditorRefusalLine`, the readers the add form and the editor both say a
// connection write's refusal through. Layer: client lib (node, dom). Red: the editor line for a refusal of a control it has
// no picker for falling back to the add form's "pick" words, or the saved-key copy claiming a key is not the caller's
// when the server answers one code for a key that is foreign and for one that no longer exists.
import { connectionEditorRefusalLine, connectionFieldRefusalOf, connectionUpdateToast, editorPlacesRefusal } from "@orb/client/lib";
import { CONNECTION_OP_CODES } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

const PICKS = /\bpick\b/iu;

function refusalOf(reason: string): NonNullable<ReturnType<typeof connectionFieldRefusalOf>> {
  const refusal = connectionFieldRefusalOf({ data: { code: "BAD_REQUEST", reason } });
  if (refusal === null) {
    throw new Error(`${reason} is a connection write refusal`);
  }
  return refusal;
}

test("the editor has no picker for the provider, the protocol or the saved key, so its line says what the editor can do", () => {
  for (const reason of [CONNECTION_OP_CODES.providerUnknown, CONNECTION_OP_CODES.apiIncoherent, CONNECTION_OP_CODES.credentialForeign]) {
    const refusal = refusalOf(reason);
    // The add form has those controls and says to pick; the editor does not.
    expect(refusal.copy).toMatch(PICKS);
    expect(connectionEditorRefusalLine(refusal, null)).not.toMatch(PICKS);
  }
});

test("the saved-key refusal is true for a key that is foreign and for one that no longer exists", () => {
  const { copy } = refusalOf(CONNECTION_OP_CODES.credentialForeign);
  expect(copy).not.toMatch(/\byours?\b/iu);
  expect(connectionEditorRefusalLine(refusalOf(CONNECTION_OP_CODES.credentialForeign), null)).not.toMatch(/\byours?\b/iu);
});

test("a refused field quotes the draft it dropped and gives the reason, with no step to take for a value the editor already restored", () => {
  for (const reason of [CONNECTION_OP_CODES.labelEmpty, CONNECTION_OP_CODES.modelNotInCatalog]) {
    const refusal = refusalOf(reason);
    const line = connectionEditorRefusalLine(refusal, "draft value");
    expect(line).toContain('"draft value"');
    expect(line).toContain(refusal.reason);
    // The add form says what to do; the editor has put the saved value back, so its line holds only the reason.
    expect(refusal.copy).not.toBe(`${refusal.reason}.`);
    expect(line).not.toContain(refusal.copy);
  }
});

// A connection update outside the editor (the first-model setup, the composer's switch to Auto, a preset's sent-as line),
// or one whose editor closed before the failure landed, has no field line: its toast says the refusal's words.
test("a refused name, Server URL or model on a connection update says its words in the toast, and other failures say the fallback", () => {
  const fallback = "the update's own failure line";
  const toast = connectionUpdateToast(fallback);
  for (const reason of [CONNECTION_OP_CODES.labelEmpty, CONNECTION_OP_CODES.baseUrlShape, CONNECTION_OP_CODES.modelNotInCatalog]) {
    const refusal = refusalOf(reason);
    expect(editorPlacesRefusal(refusal.target), reason).toBe(true);
    expect(toast({ data: { code: "BAD_REQUEST", reason } })).toBe(refusal.copy);
  }
  expect(toast(new Error("network down"))).toBe(fallback);
});

test("a refused server parameter and a refused sent-as name land on the declaration, never as the generic save failure", () => {
  const fallback = "the update's own failure line";
  const toast = connectionUpdateToast(fallback);
  for (const reason of [CONNECTION_OP_CODES.declaredParamRefused, CONNECTION_OP_CODES.samplerKeyRefused]) {
    const refusal = refusalOf(reason);
    // No field of the editor holds a declaration, so the refusal rides the route target and the editor shows its whole line.
    expect(refusal.target, reason).toBe("route");
    expect(editorPlacesRefusal(refusal.target), reason).toBe(false);
    expect(connectionEditorRefusalLine(refusal, null), reason).toBe(refusal.copy);
    // The control: a failure that is no refusal code takes the fallback, so the refusal's line is not it.
    expect(toast(new Error("network down"))).toBe(fallback);
    expect(toast({ data: { code: "BAD_REQUEST", reason } }), reason).toBe(refusal.copy);
  }
});
