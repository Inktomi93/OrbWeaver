// The ONE user-notification seam (UI-Arch §2.1 `lib/` — the `notify` seam). Query/mutation global
// error toasts (`data/query-client.ts` QueryCache/MutationCache onError) and any imperative "tell the
// user" call route through HERE, never a toast lib directly — the toast impl binds ONCE at the
// composition root when the `@orb/ui/toast` provider mounts, so swapping the surface never touches a
// call site. Until bound, the console fallback keeps notifications observable (client noConsole
// allowlist: info/warn/error).
//
// A notice is `{ title, description?, action? }`, not one string (side-eye INFRA-WARN-DEAF). One string
// forced every notice into a single bold line: three wrapped lines of undifferentiated bold that no one
// scans, with nowhere to put the next step. A bare string is still accepted and IS the title — that is
// the shape most call sites want and it stays honest, because a title-only notice is exactly a notice
// with nothing more to say. THE TITLE MUST SCAN IN UNDER A SECOND; the detail belongs in `description`.
//
// FOUR CHANNELS, and `warn` is not `info`: an honest-degrade ("we did the thing, but not the part you
// asked for") is neither neutral news nor a failure, and rendering it as info left it with no identity
// at all. The channel picks the toast's `type`, which is what the surface tints and glyphs.
//
// NO CLIENT-SIDE COALESCING, deliberately: the same notice fired three times stacks three toasts. The
// producers dedupe upstream (the chat engine dedupes runner warnings per turn before they ever reach the
// bus), so the observed duplicate rate is zero and a client-side de-dup window would be an unproven
// mechanism guarding nothing. A producer whose count grows (the display pass's stopped scripts, which a
// hostile preset can raise hundreds of times) names its notice with an `id`, and raising it again replaces
// the one on screen.

export interface NotifyAction {
  /** The button's label — a verb phrase naming where it goes ("Open Connections"). */
  readonly label: string;
  readonly onClick: () => void;
}

export interface NotifyNotice {
  /** The scannable one-liner. Rendered bold; keep it short enough to read at a glance. */
  readonly title: string;
  /** The full explanation, normal weight under the title. */
  readonly description?: string;
  /** The single next step this notice offers. */
  readonly action?: NotifyAction;
  /** Stays until the reader dismisses it. For a notice that holds the only copy of something the reader typed: it must not expire unread. */
  readonly persistent?: boolean;
  /** Names the notice: raised again under the same id while it is showing, it replaces that one in place. */
  readonly id?: string;
  /** Runs once the notice goes, by its timeout, its dismissal or its action: what a notice offering Undo holds back until then. */
  readonly onClose?: () => void;
}

/** A bare string is a title-only notice — the shape most call sites want. */
export type NotifyInput = string | NotifyNotice;

export interface Notify {
  readonly info: (notice: NotifyInput) => void;
  readonly success: (notice: NotifyInput) => void;
  /** An honest degrade: it worked, but not the part the user asked for. */
  readonly warn: (notice: NotifyInput) => void;
  readonly error: (notice: NotifyInput) => void;
}

/** Normalize either accepted shape to the notice the surface renders. */
export function toNotice(notice: NotifyInput): NotifyNotice {
  return typeof notice === "string" ? { title: notice } : notice;
}

/** The console fallback's single line — the description is not dropped just because there are no pixels. */
function consoleLine(notice: NotifyInput): string {
  const { title, description } = toNotice(notice);
  return description === undefined ? title : `${title} — ${description}`;
}

// A logged notice offers no action and is gone once written, so it closes at once.
function logged(write: (line: string) => void): (notice: NotifyInput) => void {
  return (notice) => {
    write(consoleLine(notice));
    toNotice(notice).onClose?.();
  };
}

const consoleNotify: Notify = {
  info: logged((line) => console.info(line)),
  success: logged((line) => console.info(line)),
  warn: logged((line) => console.warn(line)),
  error: logged((line) => console.error(line)),
};

let current: Notify = consoleNotify;
const mountedNotices = new Map<symbol, Notify>();

function activeNotify(): Notify {
  return [...mountedNotices.values()].at(-1) ?? current;
}

/** Composition-root-only: bind the real toast impl (main.tsx, once the toast provider mounts). */
export function bindNotify(impl: Notify): void {
  current = impl;
}

/** Scoped composition releases its own notification binding without reviving an already unmounted owner. */
export function leaseNotify(impl: Notify): Disposable {
  const owner = Symbol("notification mount");
  mountedNotices.set(owner, impl);
  return {
    [Symbol.dispose]: (): void => {
      mountedNotices.delete(owner);
    },
  };
}

/** The stable facade every call site imports — delegates to whatever is currently bound. */
export const notify: Notify = {
  info: (notice) => activeNotify().info(notice),
  success: (notice) => activeNotify().success(notice),
  warn: (notice) => activeNotify().warn(notice),
  error: (notice) => activeNotify().error(notice),
};
