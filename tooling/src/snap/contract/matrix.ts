// Snap matrix policy shapes. They live with Snap's other typed contracts so the executable policy
// module remains an operation rather than becoming a second type home.

import type { AppearanceHistoricalRow } from "@orb/kit/appearance-manifest";
import type { BackgroundCapability, RuntimeAppearanceContract, RuntimeAppearanceContractRow } from "../../floor/appearance/appearance-matrix.ts";
import type { ThemeEntry } from "../../floor/appearance/theme.ts";
import type { PreferredColorScheme } from "../../floor/browser/browser-media.ts";
import type { VariantAxis, VariantMatrixPlan } from "../../floor/variant-matrix/variant-matrix.ts";

export type SnapAppearanceContract = RuntimeAppearanceContract;

export interface SnapAppearanceMatrix {
  readonly plan: VariantMatrixPlan;
  readonly appearanceAxes: readonly VariantAxis[];
  readonly dependencies: readonly RuntimeAppearanceContractRow[];
  readonly historicalRows: readonly AppearanceHistoricalRow[];
  readonly themes: Readonly<Record<string, ThemeEntry>>;
  /** The live library member every `asset`-arm cell paints with (`null` ⇒ the arm refuses loudly). */
  readonly background: BackgroundCapability | null;
}

export interface SnapMatrixVariant {
  readonly id: string;
  readonly appearance: Readonly<Record<string, unknown>>;
  readonly theme: string;
  readonly device: string | null;
  readonly colorScheme: PreferredColorScheme;
  readonly reducedMotion: boolean;
  readonly browserContrast: "more" | "no-preference";
  readonly reducedTransparency: boolean;
}
