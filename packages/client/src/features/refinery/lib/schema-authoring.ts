import type { RenderHint } from "@orb/contracts/refinery";
import { renderHintSchema } from "@orb/contracts/refinery";
import { RENDER_HINT_KEY } from "@orb/kit/json-schema";

/** Read a node's hint the HEALING way (the render-side posture): a malformed hint is `null`, never a
 *  render failure — the save belt is where malformed hints REFUSE. */
export function renderHintOf(node: Record<string, unknown>): RenderHint | null {
  const raw = node[RENDER_HINT_KEY];
  if (raw === undefined) {
    return null;
  }
  const parsed = renderHintSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
