// One increment of a model's output as the provider generated it. This is the PROVIDER-LEVEL chunk every backend
// runner reports and every caller's sink consumes; it carries only what a backend can truthfully know — which channel
// the increment belongs to and its text. It names no chat room, so a turn with no room in it (a buddy build step, a
// side generation) can stream on the same sink, and the room's correlation key is stamped once by the ONE site that
// has one (`ChatDeltaEvent`, the bus shape).

const MODEL_DELTA_KINDS = ["text", "reasoning"] as const;

type ModelDeltaKind = (typeof MODEL_DELTA_KINDS)[number];

export interface ModelDelta {
  readonly kind: ModelDeltaKind;
  readonly text: string;
}

/** A caller's sink for one increment: a turn's live arm, in a chat room or with no room at all. One name, so a port that
 *  carries a sink derives from it instead of restating the callback. */
export type ModelDeltaSink = (delta: ModelDelta) => void;
