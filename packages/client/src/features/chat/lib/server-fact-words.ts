// What the reply-failure line says for each server fact and the name of its fix, worded from the client's own label
// constants so the copy cannot drift from the controls it names. Split from the component so a test reads the same words.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { ServerFactFix, UserRoleHandling } from "@orb/contracts/inference";
import {
  PARALLEL_CONTROL_REFUSED_LINE,
  ROLES_REFUSED_LINE,
  STOP_PARALLEL_CONTROL_NAME,
  STOP_SENDING_TOOLS_NAME,
  STRICTER_ROLES_NAMES,
  samplerRefusedLine,
  stopSendingSamplerName,
  TOOLS_REFUSED_LINE,
} from "./server-fact-copy.ts";

/** The name of each roles fix by the level it states; `none` is never a fix, because a fix only tightens. */
const ROLES_FIX_NAMES: Readonly<Record<UserRoleHandling, string | null>> = { none: null, ...STRICTER_ROLES_NAMES };

export interface ServerFactWords {
  readonly fact: string;
  readonly action: string;
}

/** What the line says the server refused, and the fix's name; `null` when no fix applies. */
export function serverFactWords(fix: ServerFactFix): ServerFactWords | null {
  switch (fix.kind) {
    case "sampler": {
      const label = ADJUSTED_KNOB_NAMES[fix.knob].label;
      return { fact: samplerRefusedLine(label), action: stopSendingSamplerName(label) };
    }
    case "parallel-control":
      return { fact: PARALLEL_CONTROL_REFUSED_LINE, action: STOP_PARALLEL_CONTROL_NAME };
    case "roles": {
      const action = ROLES_FIX_NAMES[fix.floor];
      return action === null ? null : { fact: ROLES_REFUSED_LINE, action };
    }
    case "tools-off":
      return { fact: TOOLS_REFUSED_LINE, action: STOP_SENDING_TOOLS_NAME };
    default:
      return fix satisfies never;
  }
}
