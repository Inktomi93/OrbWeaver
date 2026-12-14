import type { ResolveChatCapabilityParams, ResolvedCacheConnectionView } from "@orb/contracts/inference";
import type { PresetCarriage, RolePresetParams, UserIntent } from "@orb/contracts/preset";
import type { UserId } from "@orb/kit/ids";

/** What the preset readout previews on the caller's own connection for a role or a connection id, from `params` as the
 *  preset stores them. */
interface PresetPreview {
  /** The route a send would take for the preset, as the route selector chooses it, with its cache context and output
   *  facts. */
  readonly route: ResolvedCacheConnectionView;
  /** The params the turn carries: the preset's, minus every value no offered route's model takes (D68). */
  readonly intent: UserIntent;
  /** Each compose axis on the addressed route and every model control carried or refused across the offered routes. */
  readonly carriage: PresetCarriage;
}

/** Reads a {@link PresetPreview} for the acting Principal and an optional target, owner-checked by the connection domain,
 *  so it answers only for the caller's own connections. It sits here because it reads the preset's own intent shape. */
export type ResolvePresetPreviewOp<Signal> = (
  params: ResolveChatCapabilityParams & { readonly signal: Signal; readonly params: UserIntent },
) => Promise<PresetPreview>;

/** A user's Utility-role preset params, `undefined` under task defaults. The preset domain owns the verb; every domain that
 *  runs a background summarize or structured call takes it as an injected op. */
export type ResolveUtilityPresetParams = (userId: UserId) => Promise<RolePresetParams | undefined>;

/** The params a user's Chat-role turn sends outside any one room: their active preset's, or the built-in's. The preset
 *  domain owns the verb; a read that previews a chat turn with no room behind it takes it as an injected op. */
export type ResolveChatRolePresetParams = (userId: UserId) => Promise<UserIntent>;
