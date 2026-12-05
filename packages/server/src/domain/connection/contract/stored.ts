// Read JSON bytes only after owner admission; a corrupt row never produces a stand-in a write can persist.

import type { UserConnection } from "@orb/contracts/inference";
import { declaredCapabilitySchema, STRUCTURED_SHAPES, SUMMARIZE_CONCURRENCY_MAX, userConnectionSchema } from "@orb/contracts/inference";
import type { userConnections } from "@orb/db";
import { DomainOperationError } from "@orb/kit/errors";
import { isPlainObject } from "@orb/kit/guards";
import { z } from "zod";
import { STORED_CONFIG_UNREADABLE } from "#primitives/stored-config";

const CONNECTION_JSON_FIELDS = ["declared", "extras", "transport", "promptCache"] as const satisfies readonly (keyof UserConnection)[];
type ConnectionJsonField = (typeof CONNECTION_JSON_FIELDS)[number];
type ConnectionRow = typeof userConnections.$inferSelect;
export type StoredConnectionRow = Pick<ConnectionRow, Exclude<keyof ConnectionRow, ConnectionJsonField>> & Record<ConnectionJsonField, string | null>;

const featuresSchema = declaredCapabilitySchema.shape.features.unwrap();
const declaredGenerationSchema = declaredCapabilitySchema.shape.generation.unwrap();
const declaredOutputSchema = declaredGenerationSchema.shape.output.unwrap();
/** 4682 moved the image leaves out of the flat generation block into their own `image` block. A row another build stored
 *  carries them flat, so the read lifts them rather than refusing the whole connection. The canonical block wins where
 *  both are present: a row that already states `image` is a current write. */
function liftLegacyImage(value: unknown): unknown {
  if (!isPlainObject(value)) {
    return value;
  }
  const { imageEdit, imageDetail, imageSizes, imageAspectRatios, ...rest } = value;
  if (imageEdit === undefined && imageDetail === undefined && imageSizes === undefined && imageAspectRatios === undefined) {
    return value;
  }
  const current = isPlainObject(rest["image"]) ? rest["image"] : {};
  return {
    ...rest,
    image: {
      ...(imageEdit === undefined ? {} : { edit: imageEdit }),
      ...(imageDetail === undefined ? {} : { detail: imageDetail }),
      ...(imageSizes === undefined ? {} : { sizes: imageSizes }),
      ...(imageAspectRatios === undefined ? {} : { aspectRatios: imageAspectRatios }),
      ...current,
    },
  };
}
/** 4660 turned `structured` from one boolean into the carriers a route accepts. A stored boolean names no carrier, so
 *  it reads as what it meant: `true` was "accepts a schema-constrained reply", `false` was "accepts none". Either way
 *  the row keeps its statement rather than failing the whole read. */
const storedStructuredSchema = z
  .union([z.boolean(), z.array(z.enum(STRUCTURED_SHAPES))])
  .transform((value) => {
    if (typeof value !== "boolean") {
      return value;
    }
    return value ? ["schema"] : [];
  })
  .optional();
/** The capability marks the fact record replaced, as an earlier build stored them on an embedding or rerank block. The
 *  written block is strict, so the stored read drops them rather than failing the whole connection; the generation
 *  block strips unknown keys already. */
function withoutRetiredMarks(value: unknown): unknown {
  if (!isPlainObject(value)) {
    return value;
  }
  const { windowEstimated: _window, dimsEstimated: _dims, ...rest } = value;
  return rest;
}
const storedDeclaredSchema = declaredCapabilitySchema.extend({
  embedding: z.preprocess(withoutRetiredMarks, declaredCapabilitySchema.shape.embedding.unwrap()).optional(),
  rerank: z.preprocess(withoutRetiredMarks, declaredCapabilitySchema.shape.rerank.unwrap()).optional(),
  generation: z
    .preprocess(
      liftLegacyImage,
      declaredGenerationSchema.extend({
        output: declaredOutputSchema.extend({ structured: storedStructuredSchema }).optional(),
      }),
    )
    .optional(),
  features: featuresSchema
    .extend({
      // A declared path an earlier build stored before the plain-path parse reads as unset, so the row falls back to its
      // provider's own path rather than failing to read. The sleep pair goes as one: half a pair serves nothing.
      keyCheckPath: featuresSchema.shape.keyCheckPath.catch(undefined),
      rerankPath: featuresSchema.shape.rerankPath.catch(undefined),
      sleep: featuresSchema.shape.sleep.catch(undefined),
      concurrency: featuresSchema.shape.concurrency
        .unwrap()
        .extend({
          summarize: z
            .int()
            .positive()
            .transform((value) => Math.min(value, SUMMARIZE_CONCURRENCY_MAX))
            .optional(),
        })
        .optional(),
    })
    .optional(),
});
const storedConnectionSchema = userConnectionSchema.extend({ declared: storedDeclaredSchema.nullable() });

function columnJson(text: string | null): unknown {
  return text === null ? null : JSON.parse(text);
}

/** Parse the stored row without rewriting bytes; only the old summarize cap and a declared path the parse now refuses
 *  are normalized. */
export function parseStoredConnection(row: StoredConnectionRow): UserConnection {
  try {
    const normalized = storedConnectionSchema.parse({
      ...row,
      declared: columnJson(row.declared),
      extras: columnJson(row.extras),
      transport: columnJson(row.transport),
      promptCache: columnJson(row.promptCache),
    });
    return userConnectionSchema.parse(normalized);
  } catch {
    // biome-ignore lint/style/useErrorCause: Raw parser errors may contain stored credential material; this public refusal intentionally excludes their cause.
    throw new DomainOperationError(STORED_CONFIG_UNREADABLE, "The stored connection could not be read. The existing row is untouched.");
  }
}
