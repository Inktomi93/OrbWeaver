import type { ProseOverride, ProseSlotId } from "@orb/contracts";
import { hasProseToken } from "@orb/contracts";
import type { ProseFooterState } from "@orb/contracts/prose";
import { PROSE_SLOTS } from "@orb/contracts/prose";
import { proseOverBy } from "./prose-slot.ts";

/** `value` is the LIVE field text; `stored` is the persisted override (for the version the edit was authored
 *  against). A field the host has emptied reads as Default whatever is still stored — the next save clears it,
 *  and the placeholder already shows what will take over. */
export function proseFooterState(id: ProseSlotId, value: string, stored: ProseOverride | undefined): ProseFooterState {
  const slot = PROSE_SLOTS[id];
  const trimmed = value.trim();
  const isDefault = trimmed.length === 0;
  return {
    isDefault,
    stale: !isDefault && stored !== undefined && stored.text === trimmed && stored.baseVersion < slot.version,
    // A required macro/token is only meaningful against text the host actually wrote — the shipped default
    // carries them all by construction. `{{name}}`-shaped entries are recognised by `hasProseToken` (the
    // SAME whitespace-tolerant, case-insensitive splice `spliceProseTokens` fills) — a raw `.includes` here
    // would report `{{ note }}`/`{{Note}}` as missing when the splice fills them fine (the borrowed-recognizer
    // bug, see `hasProseToken`'s header). Bare literal tokens (no braces) stay a plain substring check.
    missing: isDefault ? [] : [...slot.requiredMacros, ...slot.requiredTokens].filter((token) => !tokenPresent(trimmed, token)),
    // NOT gated on `isDefault`: an empty field is under the cap by construction, so the guard would be
    // decoration — and `proseOverBy` already measures the trimmed bytes that actually get stored.
    over: proseOverBy(value),
  };
}

const BRACED_TOKEN = /^\{\{(.+)\}\}$/;

/** Is `token` present in `text`? `{{name}}`-shaped tokens defer to `hasProseToken` (the splice's own
 *  recognizer); everything else is a plain substring check (JSON/XML-shaped `requiredTokens` carry no
 *  macro semantics to tolerate whitespace in). */
function tokenPresent(text: string, token: string): boolean {
  const braced = BRACED_TOKEN.exec(token);
  const name = braced?.[1];
  return name !== undefined ? hasProseToken(text, name) : text.includes(token);
}
