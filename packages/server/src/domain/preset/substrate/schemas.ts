import type { RegexScriptCard } from "@orb/contracts/regex";
import { regexScriptBehaviorSchema, regexScriptContentKey } from "@orb/contracts/regex";

/** {@link regexScriptContentKey} of a card-wire script; its foreign id is provenance, not content. */
export function regexScriptCardContentKey(script: RegexScriptCard): string {
  const { id: _id, name, enabled: _enabled, ...behavior } = script;
  return regexScriptContentKey(name, regexScriptBehaviorSchema.parse(behavior));
}
