// SettingRowActions — the config row's TRAILING ACTION CELL.
//
// THE OWNER RULING IT IMPLEMENTS: *"I don't want to show Copy id or Copy link to end users, but I do want
// the capability for backend shit and debug and aria etc."* The authority is `import.meta.env.DEV`, not
// `isProbeMode()` — probe mode is a deterministic-render localStorage flag, which is not permission to
// expose developer actions.
//
// WHY `IS_DEV` AND NOT THE LITERAL. This module is reachable from the node-only root aggregator tsconfig,
// where `import.meta.env` does not typecheck (`lib/dev-flag.ts`'s header). `IS_DEV` is that same
// `import.meta.env.DEV` behind the house's one typed discriminant, and the bundler still folds it — the CT
// measures the fold on its own production bundle. Do NOT "clean this up" into a local
// `const isDev = …`: a module-local hoist is exactly what breaks the fold.
//
// THE FOUR ARMS, exactly:
//   · production, MODIFIED + bound  → ONE direct hover/focus-revealed Reset. A `⋯` that opens to a single
//     entry is worse than the entry itself — more clicks, more chrome, less clarity.
//   · production, unmodified or unbound → an EMPTY reserved cell. Reset is a verb with nothing to do, and
//     the cell still holds the section's shared action track so no row's geometry moves.
//   · coarse pointer → the cell is display-GONE (`hiddenAt="coarse"`). Touch reaches Reset through the
//     teacher's About door; a rest-invisible control on a pointer class with no hover is unreachable
//     chrome. The `i` is NOT in this cell and keeps its own 44px target.
//   · dev → the menu: Reset · separator · Copy id · Copy link. The separator keeps the copy verbs from
//     reading as siblings of a state-changing one. Unbound drops Reset and its
//     separator, keeping the two Copies: an address is always true even where there is no value.
//
// WHAT IS PRESERVED, DELIBERATELY: the shared setting reveal's opacity/focus/open-popup contract (opacity only —
// a display or visibility swap under a hover key is a hit-test oscillator), the reserved
// in-flow box (zero layout shift on reveal is the owner's bar), and the exact wire of Reset and of the
// deep-link grammar.
//
// A DISABLED RESET'S LEGIBILITY is answered by the SHAPE: in production a
// disabled Reset does not exist — an unmodified row renders the empty cell. The dev menu
// keeps the menu item's own disabled state (`packages/ui/src/lib/disabled-state.ts`), shared by every menu,
// select and command item in `@orb/ui`; retuning it here would be a cross-cutting change to a surface this
// row does not own.

import type { CatalogSettingRef } from "@orb/contracts/settings-catalog";
import { Icon, Link2, RotateCcw, Tag } from "@orb/ui/icons";
import { InlineAction } from "@orb/ui/inline-action";
import { Row } from "@orb/ui/layout";
import { MenuItem, MenuSeparator } from "@orb/ui/menu";
import type { ReactElement } from "react";
import { useEffect, useRef } from "react";
import { copyWithNotice, IS_DEV, rowActionsName } from "#lib";
import { formatConfigLink } from "#state";
import { DescribedMenuItem } from "./described-menu-item.tsx";

import { RowActionsMenu } from "./row-actions-menu.tsx";
import { settingResetName } from "./shared-control-names.ts";
import type { ConfigLeafValue } from "./use-config-leaf.ts";

/** A failed copy's next step: the toast description carries the text itself, where it can be selected. */
function manualCopyStep(text: string): string {
  return `Copy it by hand: ${text}`;
}

export interface SettingRowActionsProps {
  /** The row's address — Copy id copies its dotted spelling, Copy link its `/config?to=` form. */
  readonly address: CatalogSettingRef;
  /** The row's visible label — every affordance here is named for it. */
  readonly label: string;
  /** The leaf's value seam, `null` when the leaf declares no `key`. */
  readonly binding: ConfigLeafValue | null;
  /** Moves focus to the row's own control: the Reset button unmounts once the row is back at its default. */
  readonly focusControl: () => void;
}

/** The action cell's shell: the reserved, rest-invisible box the section's third grid track sizes to. */
function ActionCell({ children }: { readonly children?: ReactElement | null }): ReactElement {
  return (
    // `w-full` fills the section's third grid track, which is what the RESERVATION actually is: the track
    // is sized by the widest action in the section, so an empty cell still holds the column and no row's
    // geometry moves when a sibling's Reset appears. The shared reveal stays opacity-only.
    <Row className="shrink-0" width="full" justify="end" reveal="setting" hiddenAt="coarse" data-slot="setting-row-actions">
      {children}
    </Row>
  );
}

// The development build keeps copy actions beside the row reset.
function SettingRowDevActions({ address, label, binding, focusControl }: SettingRowActionsProps): ReactElement {
  const settingId = `${address.group}.${address.sub}.${address.setting}`;
  const settingLink = `${globalThis.location.origin}${formatConfigLink(address.group, address.sub, address.setting)}`;
  return (
    <ActionCell>
      <RowActionsMenu label={rowActionsName(label)} triggerSize="inline">
        {binding === null ? null : (
          <>
            <DescribedMenuItem
              detail={binding.modified ? undefined : "Already at its default."}
              disabled={!binding.modified || binding.resetPending}
              icon={RotateCcw}
              label="Reset to default"
              onClick={(): void => binding.reset({ onReset: focusControl })}
            />
            {/* The copy verbs are a DIFFERENT KIND of act from Reset — an address you take away vs
                a value you change — so a separator keeps them from reading as siblings. */}
            <MenuSeparator />
          </>
        )}
        <MenuItem onClick={(): void => copyWithNotice(settingId, manualCopyStep(settingId))}>
          <Icon icon={Tag} size="sm" />
          Copy setting id
        </MenuItem>
        <MenuItem onClick={(): void => copyWithNotice(settingLink, manualCopyStep(settingLink))}>
          <Icon icon={Link2} size="sm" />
          Copy link
        </MenuItem>
      </RowActionsMenu>
    </ActionCell>
  );
}

// Production exposes reset directly and preserves the action track when no reset applies.
function SettingRowResetAction({ label, binding, focusControl }: Omit<SettingRowActionsProps, "address">): ReactElement {
  // The button leaves with the reset and returns with an Undo. It takes its focus back once it is back and enabled:
  // the write that restores it settles after the cache has already painted the button, still disabled.
  const button = useRef<HTMLButtonElement | null>(null);
  const returning = useRef(false);
  const takeFocusBack = (): void => {
    const node = button.current;
    if (returning.current && node !== null && !node.disabled && node.getAttribute("aria-disabled") !== "true") {
      returning.current = false;
      node.focus();
    }
  };
  useEffect(takeFocusBack);
  if (binding === null || !binding.modified) {
    return <ActionCell />;
  }
  const name = settingResetName(label);
  const onUndone = (): void => {
    returning.current = true;
    takeFocusBack();
  };
  return (
    <ActionCell>
      {/* No tooltip: this button is disabled while the reset is pending, and a tooltip never wraps a disabled
          control. The name says what it does. */}
      <InlineAction
        aria-label={name}
        disabled={binding.resetPending}
        variant="ghost"
        onClick={(): void => binding.reset({ onReset: focusControl, onUndone })}
        ref={(node): void => {
          button.current = node;
        }}
        step="label"
        type="button"
      >
        <Icon icon={RotateCcw} size="sm" />
      </InlineAction>
    </ActionCell>
  );
}

/** The trailing action cell. Always renders its box (the section's third grid track reserves the width);
 *  WHICH arm is inside it is the build-time decision above. */
export function SettingRowActions({ address, label, binding, focusControl }: SettingRowActionsProps): ReactElement {
  return IS_DEV ? (
    <SettingRowDevActions address={address} binding={binding} focusControl={focusControl} label={label} />
  ) : (
    <SettingRowResetAction binding={binding} focusControl={focusControl} label={label} />
  );
}
