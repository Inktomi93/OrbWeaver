// The Google model id the resolver, the catalog reader and the backend all spell the same way.

const MODEL_PREFIX = "models/";

/** A Google model id without the `models/` its list and its route spell in front of it. */
export function googleModelId(model: string): string {
  return model.startsWith(MODEL_PREFIX) ? model.slice(MODEL_PREFIX.length) : model;
}
