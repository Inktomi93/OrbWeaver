import type { GenerationRead, RoleHandling, UserRoleHandling } from "@orb/contracts/inference";
import { isStricterRoleHandling, SETTABLE_WINDOW_FLOOR, settableWindowMax, USER_ROLE_HANDLING, windowForPreset } from "@orb/contracts/inference";

/** Does the floor raise the window a route sends above what the turn asked for? Only a route that sends the window can:
 *  with a trained maximum stated, the preset's Max context tokens (or the window when it is blank) is raised to
 *  {@link SETTABLE_WINDOW_FLOOR}; with none stated, the window the turn budgets is. The Ollama native send floors
 *  `num_ctx` the same way (`nativeWindow`). */
export function windowFloorRaises(read: GenerationRead, maxContextTokens: number | undefined): boolean {
  const { sendsWindow, window } = read.generation.context;
  if (sendsWindow !== true) {
    return false;
  }
  const asked =
    settableWindowMax(read.generation.context) === undefined ? windowForPreset(read, maxContextTokens).generation.context.window : (maxContextTokens ?? window);
  return asked < SETTABLE_WINDOW_FLOOR;
}

/** The preset-knob levels a model with this floor can actually run: the user levels at or above it. */
export function userRoleHandlingOptions(floor: RoleHandling): readonly UserRoleHandling[] {
  return USER_ROLE_HANDLING.filter((level) => !isStricterRoleHandling(floor, level));
}
