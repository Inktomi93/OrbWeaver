// The turn-warning CADENCE (inference program §5.3a): the engine emits one `warning` event per drop, so a
// turn's drops are held until the turn settles and raised as ONE notice, and only when the set differs from
// the previous turn's on the same preset and connection pair. The caller spells the pair: the host's default preset
// with the turn's provider and model, which is what the room bus carries. The bus names no connection row, so two rows
// on one provider and model are one connection here.

import type { ChatWarning, ChatWarningCode } from "@orb/contracts/chat";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { ChatId } from "@orb/kit/ids";
import { stableStringify } from "@orb/kit/stable-stringify";

const CADENCES = ["each", "turn-grouped", "once-per-session"] as const;
type Cadence = (typeof CADENCES)[number];

/** How often each code may reach the user. `turn-grouped` is a per-turn drop the same settings repeat every
 *  turn; `once-per-session` is a standing condition, said once per {@link sessionKeyOf}; `each` is an event of this
 *  turn alone. Exhaustive: a new `ChatWarningCode` fails `tsc` here until it is classified. */
function cadenceOf(code: ChatWarningCode): Cadence {
  switch (code) {
    case "settings_adjusted":
    case "image_dropped":
    case "video_dropped":
    case "audio_dropped":
    case "file_dropped":
    case "prior_reply_media_dropped":
    case WARNING_CODE.documentNeedsKey:
    case "attachment_too_large":
    case "tools_unsupported":
    case "guided_placed_as_injection":
    case WARNING_CODE.customParametersIgnored:
    case WARNING_CODE.ownServerFeaturesIgnored:
    // The tier comes from the connection, so it is said once per pair like the connection's other drops.
    case WARNING_CODE.serviceTierPricedStandard:
    // A plan limit downgrades every turn until it resets, so the room hears it when it starts or changes.
    case "model_downgraded":
    // The same plan limit holds every turn until it resets.
    case "rate_limit_rejected":
      return "turn-grouped";
    case WARNING_CODE.backgroundTaskDegraded:
    case "smart_arbitration_degraded":
    case "speaker_rerank_unavailable":
    case "global_variables_held":
    // A script the history pass stops does so on every turn until the host edits it, and a dark device replays the
    // durable event on reconnect: each script and cause is said once a session, never once a turn.
    case "regex_script_not_applied":
      return "once-per-session";
    case "memory_build_failed":
    case "memory_rerank_unavailable":
    case "databank_rerank_unavailable":
    case "retrieval_index_unavailable":
    case "prompt_transform_skipped":
    case WARNING_CODE.imageEditDropped:
    case WARNING_CODE.imageCountDropped:
    case WARNING_CODE.imageSizeDropped:
    case WARNING_CODE.imageFeatureDropped:
    case "compaction_failed":
    case "context_tokenizer_trimmed":
    case "context_tokenizer_unavailable":
    case "context_trimmed_no_summary":
    case "provider_refused":
    case "provider_refused_fallback":
    case "tool_permission_denied":
    case "reply_image_failed":
    case "global_variable_dropped":
    case "hidden_tag_broken":
    // A count with no script id has no session key. A replayed frame never reaches the cadence: the bus's seq guard
    // drops a frame at or under the room's high-water mark (`data/bus/use-chat-bus.ts`). A later turn's repeat of the
    // count is new here, and the warning surface (`turn-warning-surface.ts`) keeps it from raising the notice again.
    case "regex_not_applied_overflow":
      return "each";
    default:
      return assertNeverCode(code);
  }
}

/** What a once-per-session warning is said once for: its code, or for a skipped regex script that script and cause. */
function sessionKeyOf(warning: ChatWarning): string {
  return warning.code === "regex_script_not_applied" ? `${warning.code}\u0000${warning.scriptId}\u0000${warning.cause}` : warning.code;
}

function assertNeverCode(code: never): never {
  throw new Error(`cadenceOf: unhandled ChatWarningCode ${JSON.stringify(code)}`);
}

export interface TurnWarningCadence {
  /** A turn began on this chat; `pairKey` names the preset and connection it runs on. */
  readonly turnStarted: (chatId: ChatId, pairKey: string) => void;
  /** One `warning` event. Returns the warning to raise now, or `null` when it is held or already said. */
  readonly warning: (chatId: ChatId, warning: ChatWarning) => ChatWarning | null;
  /** The turn ended (completed or aborted). Returns the turn's held drops when they differ from the previous
   *  turn's on the same pair, else `null`. */
  readonly turnSettled: (chatId: ChatId) => readonly ChatWarning[] | null;
}

interface OpenTurn {
  readonly pairKey: string;
  readonly held: ChatWarning[];
}

export function createTurnWarningCadence(): TurnWarningCadence {
  const open = new Map<ChatId, OpenTurn>();
  const lastSetByPair = new Map<string, string>();
  const saidThisSession = new Set<string>();

  return {
    turnStarted: (chatId, pairKey): void => {
      open.set(chatId, { pairKey, held: [] });
    },
    warning: (chatId, warning): ChatWarning | null => {
      const cadence = cadenceOf(warning.code);
      if (cadence === "once-per-session") {
        const key = sessionKeyOf(warning);
        if (saidThisSession.has(key)) {
          return null;
        }
        saidThisSession.add(key);
        return warning;
      }
      const turn = open.get(chatId);
      // A grouped drop outside any turn this tab saw start (a reconnect mid-turn) has no set to compare with.
      if (cadence === "each" || turn === undefined) {
        return warning;
      }
      turn.held.push(warning);
      return null;
    },
    turnSettled: (chatId): readonly ChatWarning[] | null => {
      const turn = open.get(chatId);
      open.delete(chatId);
      if (turn === undefined) {
        return null;
      }
      const drops = distinctDrops(turn.held);
      const signature = JSON.stringify(drops.map(([key]) => key));
      const previous = lastSetByPair.get(turn.pairKey);
      lastSetByPair.set(turn.pairKey, signature);
      // A clean first turn sets the baseline silently; a clean turn after drops is a change worth nothing to say.
      if (drops.length === 0 || signature === previous) {
        return null;
      }
      return drops.map(([, warning]) => warning);
    },
  };
}

/** The set, order-free and duplicate-free: the same drops in another order are the same set. */
function distinctDrops(warnings: readonly ChatWarning[]): readonly (readonly [string, ChatWarning])[] {
  const byKey = new Map(warnings.map((warning): [string, ChatWarning] => [stableStringify(warning), warning]));
  return [...byKey.entries()].toSorted(([a], [b]) => (a < b ? -1 : 1));
}
