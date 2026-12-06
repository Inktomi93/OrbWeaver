// The share registrar: `GET /api/plugin-bundle/:pluginId` serves an owned install's bundle zip, the house install unit,
// so its owner shares it through any install source or the admin's distribution (D147, D280). It is the one share
// door. A buddy-made plugin is an ordinary install once its user installs it, so it takes this path with no branch.
//
// THE SAME RESPONSE POSTURE AS `plugin-ui.ts`, for the same reasons: owner-gated (a foreign, missing or malformed id is
// one empty 404, so the refusal is no oracle for which ids exist), `application/octet-stream` with `nosniff`, an
// `attachment` disposition so a navigation downloads rather than renders, and `private, no-store` because the bytes
// are one user's. The GET reads and writes nothing else.
//
// THE CALLER IS A SIGNED-IN HUMAN. The buddy never holds a request principal (D60), so it has no way to reach this
// route; sharing is the user's act.

import { PLUGIN_BUNDLE_ROUTE } from "@orb/contracts/plugin";
import { DomainNotFoundError } from "@orb/kit/errors";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { Hono } from "hono";
import type { PluginService } from "#domain/plugin";
import type { PrincipalEnv } from "./contract/request-env.ts";

const OCTET_STREAM = "application/octet-stream";
const NOSNIFF = "nosniff";
const CACHE_CONTROL = "private, no-store";

const pluginIdSchema = typeIdSchema(ID_PREFIX.plugin);

/** The `domain/plugin` verb this route serves; it is the whole gate. */
export interface PluginBundlePort {
  readonly exportBundle: PluginService["exportBundle"];
}

/** Register `GET /api/plugin-bundle/:pluginId` on `app`. */
export function registerPluginBundle(app: Hono<PrincipalEnv>, deps: PluginBundlePort): void {
  app.get(`${PLUGIN_BUNDLE_ROUTE}/:pluginId`, async (c) => {
    const principal = c.get("principal");
    if (principal === null) {
      return c.body(null, HTTP_STATUS.unauthorized);
    }
    const pluginId = pluginIdSchema.safeParse(c.req.param("pluginId")).data;
    if (pluginId === undefined) {
      return c.body(null, HTTP_STATUS.notFound);
    }
    let shared: Awaited<ReturnType<PluginBundlePort["exportBundle"]>>;
    try {
      shared = await deps.exportBundle({ caller: principal, pluginId });
    } catch (err) {
      if (err instanceof DomainNotFoundError) {
        return c.body(null, HTTP_STATUS.notFound);
      }
      throw err;
    }
    // A copy, because the DOM world's BodyInit refuses a view over an ArrayBufferLike.
    return new Response(new Uint8Array(shared.bytes), {
      headers: {
        "Content-Type": OCTET_STREAM,
        "Content-Length": String(shared.bytes.byteLength),
        "Cache-Control": CACHE_CONTROL,
        // The manifest schema limits a slug and a version to filename-safe characters.
        "Content-Disposition": `attachment; filename="${shared.slug}-${shared.version}.zip"`,
        "X-Content-Type-Options": NOSNIFF,
      },
    });
  });
}
