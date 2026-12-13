// auth/ front door — the only entry into the auth slice. Consumers: the /login route, the router's
// protected-route beforeLoad guards, and app-root.tsx. Cross-feature "who am I" reads ride
// trpc.sessions.me directly, never this slice.

export { LoginShellAnchor } from "./anchors/login-shell-anchor.tsx";
export { reauthModal } from "./lib/reauth-modal.tsx";
export { redirectIfAuthed, requireAuthed } from "./lib/route-guards.ts";
export { LoginSurface } from "./surfaces/login-surface.tsx";
