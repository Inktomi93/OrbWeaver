// The names of the Params view's actions that add a fact to the Chat connection's own server: a sampler it does not
// take yet, and a parameter of its own. Each names the connection, because what it adds is saved there, never in the
// preset. A zero-import leaf, so a test locates the controls by the same words the product prints.

export const ADD_SAMPLER_NAME = "Add a sampler for this server";

export const ADD_SERVER_PARAM_NAME = "Add a this-server parameter";

export const ADD_SAMPLER_PICK_LABEL = "Sampler";

export const ADD_SAMPLER_FIELD_LABELS = { min: "Lowest value", max: "Highest value" } as const;

export const ADD_SAMPLER_CANCEL_NAME = "Cancel";

/** The save, named by what it does and where. */
export function addSamplerSaveName(knobLabel: string, connectionLabel: string): string {
  return `Turn on ${knobLabel} for ${connectionLabel}`;
}

/** What a range sampler needs before it can be turned on. */
export const ADD_SAMPLER_RANGE_GLOSS = "The server's lowest and highest value. The slider spans this range.";
