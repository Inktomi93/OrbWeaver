// domain/rpg/contract/portability — the TWO portability ops of the chat-anchored campaign (R6), in one
// contract file because they share one DI bundle and one shape. Standalone factories: authority is INHERITED
// through the chat FK chain (D23: rpg stamps no owner anywhere). The export verb runs its host gate on the CHAT
// before the export op is reached. The import verb runs none: a re-import reaches the room the file first created
// through the importer's claim on a character, so an ex-host still arrives with a handed-off room's id, and the
// import op asks chat's `permitsRoomHost` with the importer's principal itself. The databank portability-write is
// the precedent for the whole shape.
//
// WHY rpg NEEDS ITS OWN PAIR rather than riding the chat serde: a campaign is six tables the chat domain
// does not own, and three of them (`rpg_snapshots`, `rpg_journal`, `rpg_turn_tool_calls`) are keyed to
// MESSAGES and VARIANTS. Reaching into them from `domain/chat` would be a sideways write; reaching into
// chat from here would be the same crime the other way. So these are INJECTED OPS the `export`/`import`
// aggregators wire at the composition root (§1d tier 3) — the same seam `importLorebook`/`linkCarriedBooks`
// already use for the world-info planes a card carries.
//
// THESE OPS SPEAK RAW IDS, NEVER BUNDLE POSITIONS. The portable file's cross-plane references are positional
// (`messages[i].variants[j]`) because ids are not preserved across a box — but that is the SERDE's business.
// The export verb resolves ids → positions on the way out and positions → ids on the way in (through the
// `ImportedChatRemap` the chat write op returns), so rpg never learns what a bundle index is and
// the serde never learns what a `MessageVariantId` is.

import type { PermitsRoomHost } from "@orb/contracts/chat";
import type { Db } from "@orb/db";
import type { Clock } from "@orb/kit/time";
import type { RpgIdMints } from "./service.ts";

/** The DI bundle the rpg portability ops close over; the export reads only `db`. The host gate lives here and not
 *  on `RpgContext`, so no other rpg verb can decide authority outside `guard.ts`. */
export interface RpgPortabilityContext {
  readonly db: Db;
  readonly now: Clock;
  readonly ids: RpgIdMints;
  readonly permitsRoomHost: PermitsRoomHost;
}
