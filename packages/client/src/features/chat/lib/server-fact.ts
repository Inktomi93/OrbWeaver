import type { ServerFactFix } from "@orb/contracts/inference";
import { SAMPLER_KNOBS, SERVER_FACT_DETAIL_KEYS, serverFactFixSchema, USER_ROLE_HANDLING } from "@orb/contracts/inference";

type ServerFactKind = ServerFactFix["kind"];

const SERVER_FACT_KINDS: readonly ServerFactKind[] = serverFactFixSchema.options.map((option) => option.shape.kind.value);

/** The fact a failure's `data.detail` states, read through `detailString` (the key's string value, or `null`). A value
 *  outside its vocabulary reads as no fact, so a client never offers a fix it cannot name. */
export function serverFactOf(detailString: (key: string) => string | null): ServerFactFix | null {
  const kind = SERVER_FACT_KINDS.find((candidate) => candidate === detailString(SERVER_FACT_DETAIL_KEYS.kind));
  switch (kind) {
    case undefined:
      return null;
    case "sampler": {
      const knob = SAMPLER_KNOBS.find((candidate) => candidate === detailString(SERVER_FACT_DETAIL_KEYS.knob));
      return knob === undefined ? null : { kind, knob };
    }
    case "parallel-control":
      return { kind };
    case "roles": {
      const floor = USER_ROLE_HANDLING.find((candidate) => candidate === detailString(SERVER_FACT_DETAIL_KEYS.floor));
      return floor === undefined ? null : { kind, floor };
    }
    case "tools-off":
      return { kind };
    default:
      return kind satisfies never;
  }
}
