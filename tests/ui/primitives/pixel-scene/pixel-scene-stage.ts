/** The pixel scene story's stage and the actor's place on it, in art pixels, shared by the story and its CT. */
export const STAGE = { w: 120, h: 90 } as const;
export const ACTOR_BOX = { x: 40, y: 20, w: 40, h: 66 } as const;

/** The surfaces story's grid: each member a square cell, one cell apart, in three rows (shapes, ground roles, ink roles). */
export const SURFACE_CELL = { size: 8, step: 9 } as const;
export const SURFACE_ROWS = 3;
