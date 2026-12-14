// domain/settings/effective-config/layer — the floor-merge resolver: each field is "stored override ?? floor".
// Two floor origins: env-mirrored fields read the root's env record, born-in-DB fields read a code floor only an
// admin override moves. Pure (no I/O, no cache) — cache + reload live in cache.ts.

import type { HtmlTrustStep } from "@orb/contracts/chat";
import type { AuthMode } from "@orb/contracts/identity";
import type { AppSettings, EffectiveAppConfig, RateLimits, ResolvedRateLimits } from "@orb/contracts/settings";
import { PROMPT_CACHE_MIN_DEPTH_FLOOR } from "@orb/contracts/settings";
import { DATABANK_UPLOAD_MAX_BYTES } from "@orb/contracts/uploads";
import { MS_PER_DAY } from "@orb/kit/time";
import type { SettingsEnvFloor } from "../contract/service.ts";
import {
  DEFAULT_BUDDY_ENABLED,
  DEFAULT_BUDDY_IDLE_CEILING_MINUTES,
  DEFAULT_DISCREET_LOGIN,
  DEFAULT_LOCAL_MULTI_USER,
  DEFAULT_MAX_IMAGE_BYTES,
} from "../substrate/index.ts";

// Born-in-DB floors (no env var; only an admin override moves them).
const FORBID_EXTERNAL_MEDIA_FLOOR = true;
// "Default for characters" (D294). Interactive by owner ruling: interactive cards are the default for every
// character, so this is the step an "Inherit default" card resolves to (`resolveRenderPolicy`); a character's own step
// wins over it. An admin override below `interactive` closes the WebRTC/STUN beacon no CSP directive can close
// (`@orb/kit/card-frame` residual R1) for every inheriting character. Each viewer can also turn card scripts off for
// their own browser (`UserSettings.chat.runCardScripts`).
const DEFAULT_HTML_STEP_FLOOR: HtmlTrustStep = "interactive";
// The per-transform prompt-transform deadline (item 2) — was the PROMPT_TRANSFORM_DEADLINE_MS const.
const PROMPT_TRANSFORM_DEADLINE_MS_FLOOR = 250;
// The model-catalog success-refresh cadence (item 5) — was REFRESH_EVERY_MS in the catalog scheduler.
const CATALOG_REFRESH_INTERVAL_MS_FLOOR = MS_PER_DAY;
// The image-variant lossy-encoder quality (item 6) — byte-identical to infra/image DEFAULT_QUALITY.
const IMAGE_VARIANT_QUALITY_FLOOR = 80;
// The databank single-document upload cap (item 3) — the route belt; an override may only TIGHTEN below it.
const MAX_DATABANK_BYTES_FLOOR = DATABANK_UPLOAD_MAX_BYTES;

/** The databank-upload cap: an admin override may only ever TIGHTEN below the route belt (the schema max IS
 *  the belt, so an over-belt value is impossible here; the `min` is belt-and-suspenders + documents intent). */
function resolveMaxDatabankBytes(o: number | null | undefined): number {
  return Math.min(MAX_DATABANK_BYTES_FLOOR, o ?? MAX_DATABANK_BYTES_FLOOR);
}

/** The born-in-DB scalar floors (ms cadences + image quality) — grouped so `layer()` stays under the
 *  cognitive-complexity ceiling; each is a plain `override ?? floor`. */
function resolveBornInDbScalars(o: AppSettings): {
  promptTransformDeadlineMs: number;
  catalogRefreshIntervalMs: number;
  imageVariantQuality: number;
} {
  return {
    promptTransformDeadlineMs: o.promptTransformDeadlineMs ?? PROMPT_TRANSFORM_DEADLINE_MS_FLOOR,
    catalogRefreshIntervalMs: o.catalogRefreshIntervalMs ?? CATALOG_REFRESH_INTERVAL_MS_FLOOR,
    imageVariantQuality: o.imageVariantQuality ?? IMAGE_VARIANT_QUALITY_FLOOR,
  };
}

/** The F12 allowlist's env floor: the operator's `PRIVATE_ENDPOINT_ALLOWLIST` when set; else BORN loopback
 *  under `AUTH_MODE=single-user` (one human, one box — the threat the allowlist exists for does not exist)
 *  and EMPTY on every multi-user mode (hosted providers only until an admin admits a host). */
function privateEndpointAllowlistFloor(authMode: AuthMode, declared: string | undefined): string[] {
  if (declared !== undefined) {
    return splitCsv(declared);
  }
  return authMode === "single-user" ? [...SINGLE_USER_LOOPBACK_ALLOWLIST] : [];
}

const SINGLE_USER_LOOPBACK_ALLOWLIST = ["127.0.0.1", "::1"] as const;

function splitCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function resolveRateLimits(o: RateLimits | null | undefined, floor: SettingsEnvFloor): ResolvedRateLimits {
  return {
    aiTurn: o?.aiTurn ?? floor.RATE_LIMIT_AI_TURN,
    publicIp: o?.publicIp ?? floor.RATE_LIMIT_PUBLIC_IP,
    authed: o?.authed ?? floor.RATE_LIMIT_AUTHED,
    login: o?.login ?? floor.RATE_LIMIT_LOGIN,
  };
}

/**
 * Resolve the stored override blob against the floor → the fully-present `EffectiveAppConfig`. Each field
 * is `override ?? floor`: `undefined` (absent) AND a stored `null` (the CLEAR sentinel) both fall through
 * to the floor — so an admin PATCH `{ field: null }` wipes the override and the floor reads back.
 */
export function layer(overrides: AppSettings, floor: SettingsEnvFloor): EffectiveAppConfig {
  return {
    corpusAutoindex: overrides.corpusAutoindex ?? floor.CORPUS_AUTOINDEX,
    logLevel: overrides.logLevel ?? floor.LOG_LEVEL,
    forbidExternalMedia: overrides.forbidExternalMedia ?? FORBID_EXTERNAL_MEDIA_FLOOR,
    defaultHtmlStep: overrides.defaultHtmlStep ?? DEFAULT_HTML_STEP_FLOOR,
    memoryDefaults: overrides.memoryDefaults ?? {},
    rateLimits: resolveRateLimits(overrides.rateLimits, floor),
    privateEndpointAllowlist: overrides.privateEndpointAllowlist ?? privateEndpointAllowlistFloor(floor.AUTH_MODE, floor.PRIVATE_ENDPOINT_ALLOWLIST),
    maxImageBytes: overrides.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES,
    maxDatabankBytes: resolveMaxDatabankBytes(overrides.maxDatabankBytes),
    ...resolveBornInDbScalars(overrides),
    localMultiUser: overrides.localMultiUser ?? DEFAULT_LOCAL_MULTI_USER,
    discreetLogin: overrides.discreetLogin ?? DEFAULT_DISCREET_LOGIN,
    buddyEnabled: overrides.buddyEnabled ?? DEFAULT_BUDDY_ENABLED,
    buddyIdleCeilingMinutes: overrides.buddyIdleCeilingMinutes ?? DEFAULT_BUDDY_IDLE_CEILING_MINUTES,
    ipCertificate: overrides.ipCertificate ?? null,
    promptCacheMinDepth: overrides.promptCacheMinDepth ?? PROMPT_CACHE_MIN_DEPTH_FLOOR,
  };
}
