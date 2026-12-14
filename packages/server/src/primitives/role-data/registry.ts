// Shared only by the role encoder and its closed decoding door; role values never live on public objects.

import type { UserRole } from "@orb/contracts/identity";
import type { ParticipantRole } from "@orb/kit/message-author";

// ASSUMES(single-replica): the map is keyed by object identity and never leaves this process, so there is no DB seam.
export const userRoleCodes = new WeakMap<object, UserRole>();
// ASSUMES(single-replica): as `userRoleCodes`.
export const participantRoleCodes = new WeakMap<object, ParticipantRole>();
