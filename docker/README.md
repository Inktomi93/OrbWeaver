# Orbweaver in Docker

One image runs the app. The app starts its plugin watchdog and isolated broker as child processes; it ships without any model server. Paste a cloud API key in Settings, or point a connection at a model server you already run.

## Quick start

Needs Docker Engine 24+ with Compose v2.24+ (or Podman 4+ with `podman compose`) and git.

```sh
git clone --branch release https://github.com/Inktomi93/orbweaver && cd orbweaver
docker compose up -d                # pulls the latest stable release image, no build step
```

Open <http://localhost:8788>. You are the owner; there is no login. Settings → Connections: add an API
key (OpenRouter, Anthropic, …) or a model server (below), choose it for Chat under "Model roles", then pick a
character and chat. Nothing was edited to get here. The plugin broker has fixed guest, Worker, host-call, IPC,
and queue bounds; its separate watchdog monitors whole-broker RSS and heartbeat and restarts it after a limit
or liveness failure. The app and broker share this container's cgroup, so this monitored ceiling has bounded
overshoot and is not a broker-only kernel memory limit. Every setting remains optional in `docker/orbweaver.env`,
overridable in `docker/orbweaver.local.env`.

The image is `ghcr.io/inktomi93/orbweaver`, published with every stable release as `:<version>` and `:latest`
(linux/amd64). The `release` branch carries the compose file that matches it. To update:
`git pull && docker compose pull && docker compose up -d` (migrations run at boot, with a backup of the
database first). Pin one release with `ORB_IMAGE=ghcr.io/inktomi93/orbweaver:<version>`.

To run `main` or your own changes instead, build the image from the checkout with the build overlay:

```sh
git clone https://github.com/Inktomi93/orbweaver && cd orbweaver
docker compose -f docker-compose.yaml -f docker/compose.build.yaml up -d --build
```

The overlay names the result `orbweaver:local`, so it never replaces the pulled release. With another
overlay from this page, list the build overlay right after `docker-compose.yaml`. Settings → This install reports `vX.Y.Z` for a
release and `X.Y.Z-dev+<commit>` for a build of anything else.

## A model server on your machine

Ollama, KoboldCpp, LM Studio, TabbyAPI, llama.cpp's server, vLLM — anything OpenAI-compatible. Add it in Settings → Connections under "Your own server", with its base URL. From inside the container your machine is `host.docker.internal`, so the URL is `http://host.docker.internal:11434/v1` (Ollama), `:5001/v1` (KoboldCpp), `:1234/v1` (LM Studio), and so on. A server elsewhere on your LAN uses its LAN address.

The app's outbound firewall refuses private addresses until the owner admits the host. Admit it in one of two ways:

- In the connection's Diagnostics, select "Admit `<host>`". This writes "Allowed private endpoints" under Admin → Multi-user.
- Set the env floor in `docker/orbweaver.local.env`. It takes hosts, IPs, CIDRs or `host:port`, and it replaces the default.

```sh
# docker/orbweaver.local.env
PRIVATE_ENDPOINT_ALLOWLIST=host.docker.internal
```

`EGRESS_ALLOWLIST` is for other private hosts, such as a proxy or a webhook. It takes hosts and `host:port` entries. A bare host admits every port on it, and `host:port` admits only that port. When one host has both spellings, the `host:port` entries win. The OIDC issuer and the `FORWARD_AUTH_JWKS` URL need no entry: each admits its own host at its own port, and no other port on that host. If your identity provider serves the app on another port, add that `host:port` entry.

### Your own vLLM

Add one "vLLM" connection per engine you run, at that engine's own base URL — the address and port your server listens on, with `/v1` on the end (from inside the container, reach your machine as `host.docker.internal`, as above). Search and memory use an embedding and a rerank model. Without a vLLM connection for them, the built-in CPU models serve those jobs. The app never starts or stops your vLLM, and it reserves no port for one.

A vLLM container on the same compose network is reached by its service name instead (`http://<service>:8000/v1`); admit that name as a private endpoint the same way.

## Claude subscription

A Claude subscription is a per-user connection, not server config. Each user adds their own:

1. Run `claude setup-token` on the machine you use Claude Code on.
2. In Settings → Connections, add "Claude subscription" under "Subscription", and paste the token.

There is no server-wide switch. An Anthropic API key is a different thing: a metered key, added as an "Anthropic" connection.

## Login modes

| `AUTH_MODE` | who gets in | needs |
| - | - | - |
| `single-user` (default) | no login; whoever reaches the app from THIS machine is the owner | the port on `127.0.0.1` (the default) |
| `local` | username + password stored by the app | nothing — the first boot generates the password and keeps it out of the log; read it with `docker compose exec orbweaver cat /app/data/secrets/initial_password`, or set `LOCAL_INITIAL_PASSWORD` |
| `oidc` | your identity provider (Authentik, Authelia, Keycloak, …) | the `OIDC_*` block in `docker/orbweaver.env`, HTTPS |
| `forward-header` | a forward-auth proxy | `FORWARD_AUTH_*` — the proxy's exact address, or `FORWARD_AUTH_JWKS` if the proxy signs `X-authentik-jwt` with a published key |

`AUTH_MODE` alone switches the mode. The shipped env leaves `AUTH_FALLBACK` unset, so the app resolves it from the
mode: `owner` under `single-user` and `deny` under every login mode, which then trusts none of the shipped bridge
peers. A login mode with `AUTH_FALLBACK=owner` refuses to boot. On bare metal, leave `AUTH_FALLBACK` and
`AUTH_FALLBACK_TRUSTED_PEERS` out of `.env`; the app refuses them there.

**How the no-login default stays safe.** The owner fallback is granted only to a request whose TCP peer is
trusted, and the shipped env names docker's bridge ranges in `AUTH_FALLBACK_TRUSTED_PEERS` because a port
published from a bridge network always arrives from the docker gateway. Under docker's NAT that range means
"whoever can reach the published port", so the safety is the publication itself: the base compose publishes
on `127.0.0.1` only, which makes the set "processes on this machine" — the same boundary as running the app
on bare metal. The entrypoint refuses to boot this mode if `ORB_BIND` is not loopback, and the app itself
refuses single-user on a non-loopback listener unless `AUTH_FALLBACK_TRUSTED_PEERS` declares the peer set
(inside the container compose sets `BIND_HOST=0.0.0.0`, which the shipped ranges declare). The app logs a
security warning every boot while the knob is live, any request that announces a proxy hop is denied the
grant, and the diagnostics door's credential-free arm is closed while widened. Want other devices? Use a
login (next section).

The trusted ranges also cover every container on the app's own docker networks. Never join a `single-user`
app to a shared network, such as a reverse proxy's, and never publish its port beyond `127.0.0.1`: every
container or routed host that reaches it is then the owner with no login. Behind a shared proxy, use a login
mode.

The other no-login shape is host networking (`docker/compose.host-network.yaml`, Linux Engine / Podman):
the app binds `127.0.0.1` on your machine directly and needs no widened peer set at all. The overlay drops
the shipped ranges, so the app refuses `ORB_BIND=0.0.0.0` in this shape too.

`AUTH_FALLBACK` is what an un-credentialed request gets: `owner` for `single-user` (its only credential),
`deny` for every login mode. Never `owner` with an SSO mode in production: the app refuses to boot,
because a same-host proxy would turn every visitor into the owner.

Under `forward-header`, end every tunnel or port-forward at your auth proxy, never at the app port: anything that reaches the app directly from a peer in `FORWARD_AUTH_TRUSTED_PROXIES` can set the identity header and sign in as anyone. For the same reason the Share card and `pnpm start --share` refuse to start a relay in this mode.

Under `forward-header`, the signed path reads one header, `X-authentik-jwt`, and trusts only the keys in `FORWARD_AUTH_JWKS`: your proxy's JWKS https URL, or the key set as one line of JSON. The app reads no key from a request, and it refuses every JWT while this key is unset. `FORWARD_AUTH_JWT_ISSUER` and `FORWARD_AUTH_JWT_AUDIENCE` are required with it, and the app refuses to boot without them: they stop a token your identity provider signed for another application from signing in here. A token must also carry an expiry and an RS256 or ES256 signature.

An authentik proxy provider sends `X-authentik-jwt`, but it signs that token with HS256 and its client secret, so its `jwks/` URL publishes no key the signed path can use. With authentik, set `FORWARD_AUTH_VERIFY_JWT=false` and set `FORWARD_AUTH_TRUSTED_PROXIES` to the exact address that connects to the app: the outpost in proxy mode, your reverse proxy in forward-auth mode. Left on, verification refuses every request that carries that header.

Under `forward-header`, the proxy's handle for a user is that user's identity, and a handle in `OWNER_HANDLES` is the owner. Use this mode only with an identity provider whose registration is closed, or anyone who registers the owner's handle there becomes the owner here.

Under `oidc`, a box whose owner has not signed in yet writes a one-time owner claim URL to `data/secrets/owner_claim_url` at every boot. The log never carries the URL; it prints the command that reads the file: `docker compose exec orbweaver cat /app/data/secrets/owner_claim_url`. Sign in as the owner through that URL. A login whose handle matches `OWNER_HANDLES` claims the owner only through it, from this machine's own browser, or as a member of `OWNER_GROUP` (ADR 0258). A reverse proxy on the same host must send `X-Forwarded-For`, as the standard nginx and Caddy configurations do. Without it, every login through the proxy counts as this machine's own browser and can claim the owner.

## LAN and HTTPS

The port is published on `127.0.0.1` only. To reach the app from your phone or another computer:

1. Switch to a login: add this line to `docker/orbweaver.local.env`. Settings > Admin > Multi-user, under
   Who can sign in, shows the lines for each mode with a copy button. A key in any compose `environment:`
   block wins over the file, including the `docker/compose.host-network.yaml` overlay, which sets single-user and
   an empty peer set; remove those lines there, or start without that overlay:

   ```ini
   AUTH_MODE=local
   # only if people type a host name; an IP address needs no entry
   ALLOWED_HOSTS=orb.home.lan
   ```

   Then open the port: change both `127.0.0.1` defaults of `ORB_BIND` in `docker-compose.yaml` to `0.0.0.0`,
   or set it for one start (`ORB_BIND=0.0.0.0 docker compose up -d`). The entrypoint refuses the no-login
   default on a non-loopback bind, so you cannot open the LAN by accident. `pnpm start --setup` does not
   apply here: the container takes no settings from the repository's `.env`.
2. **HTTPS in front.** Over plain http the sign-in works, but the password and the session cookie travel in
   clear, and the login screen says so. Behind a TLS proxy that sends `X-Forwarded-Proto: https` the cookie
   is `Secure` + `__Host-`. Any TLS terminator works: Caddy (automatic certs, or its internal CA on a LAN),
   nginx, Traefik, a Tailscale `serve`. Point it at `127.0.0.1:8788` on
   this machine, or join it to this compose network and target `orbweaver:8788` (the stanza at the bottom of
   `docker-compose.yaml`). The proxy must pass `X-Forwarded-Proto/Host/For` and must not buffer SSE. It must
   also pass the browser's `Host` through: Caddy does by default; in nginx set `proxy_set_header Host $host`.
   It must not add CORS headers or answer `OPTIONS` preflights for the app
   (`docs/law/container-deployment-security.md` says why). Check it from any machine once the proxy is up,
   with your own address in place of `orb.example.com`:

   ```bash
   curl -sS -o /dev/null -D - -X OPTIONS https://orb.example.com/api/trpc/sessions.me -H "Origin: https://elsewhere.example" -H "Access-Control-Request-Method: GET" -H "Access-Control-Request-Headers: x-orb-csrf"
   ```

   A safe answer carries no header that starts with `access-control-`, whatever its status; the app itself
   answers `415`. Any `access-control-allow-origin` or `access-control-allow-headers` line means the proxy
   grants the preflight. Turn off its CORS setting for this site, then run the check again.
   The app sends no `Strict-Transport-Security` header, because it cannot know whether the same name is also
   reached over plain http. Once every visit to that name goes through HTTPS, set it at the proxy. In Caddy:
   `header Strict-Transport-Security "max-age=31536000"`.
3. Optionally bound who may knock at all: `IP_ALLOWLIST=192.168.1.0/24`. Behind a proxy the peer is the
   proxy, so allowlist the proxy's address, not your laptop's.

**Reaching it by name.** An IP address (`http://192.168.1.20:8788`) and `localhost` always work. Any other
name people type in the browser must be in `ALLOWED_HOSTS`, in `docker/orbweaver.local.env` (step 1): a NAS or PC name (`nas.local`), a proxy's hostname, a tunnel hostname. In a
container the app cannot see your machine's name, so add it too. Separate names with commas; a leading dot
admits the name and every subdomain (`.example.com`), but never a whole top-level domain such as `.com` or
`.lan`. The hosts in `OIDC_REDIRECT_URIS` are added for you. The app refuses every other name with a page that
names the host and the line to add. That refusal is what stops a web page from reaching the app through your
browser by pointing its own name at your machine (DNS rebinding), so add only names you use.

```ini
ALLOWED_HOSTS=nas.local,orbweaver.example.com
```

**No TLS on your LAN?** Skip step 2 and sign in at `http://192.168.1.20:8788`. The session cookie is then
`orb_session_insecure` with no `Secure` attribute, and it travels **in clear on your own network**. The cookie
is the credential: anyone who can watch that network (another device on the wi-fi, a switch or router in the
path, a hostile access point) can copy it and be you. Accept that only on a network you own.

Anything reachable from the internet runs a login mode behind real TLS. A sign-in over plain http from a
public address logs a security warning, and the login screen shows it in red.

## From the internet: a tunnel

Do not forward a router port to this app: the login would cross the internet in plain http. A tunnel dials
out from this machine and terminates TLS for you. Every tunnelled request carries forwarding headers, so
single-user is never the owner through one. Switch to a login first with the
lines from step 1 of "LAN and HTTPS", but keep `ORB_BIND` on `127.0.0.1`: the tunnel does not need the port.

### Share with one press

Switch to `AUTH_MODE=local` (step 1 of "LAN and HTTPS"), sign in as the owner, and press **Start sharing** in
Admin → Multi-user. The first share downloads the pinned `cloudflared` release, checks its sha256 and keeps it
in `cache/relay/` in the data volume, so later shares download nothing. The container needs outbound HTTPS to
`github.com` for that one download. The link is a random `trycloudflare.com` name that changes on every start,
and a container restart ends the share. Nothing else to run: no second container and no `ALLOWED_HOSTS` entry.

### A lasting address: Cloudflare Tunnel on your own hostname

1. In the Cloudflare dashboard (Zero Trust → Networks → Tunnels), create a tunnel and copy its token.
2. Add a public hostname to the tunnel whose service is `http://orbweaver:8788`, and allow that hostname:
   `ALLOWED_HOSTS=<the public hostname>` in `docker/orbweaver.local.env`. Use a dot-led suffix only for a domain
   whose DNS you control.
3. Start the app with the tunnel overlay, which runs `cloudflared` as a second container:

```sh
CLOUDFLARE_TUNNEL_TOKEN=<token> docker compose -f docker-compose.yaml -f docker/compose.cloudflared.yaml up -d
```

The tunnel container sends `X-Forwarded-Proto: https` from its address on this project's network, so the session
cookie is `Secure`. The token rides in the environment; the overlay's header shows how to keep it in a file.
Cloudflare Access in front is optional and adds its own login before the app's.

### Tailscale serve

With Tailscale on this machine, `tailscale serve --bg 8788` publishes `https://<machine>.<tailnet>.ts.net`
to your tailnet and proxies it to `127.0.0.1:8788`. Serve sends `X-Forwarded-Proto: https`, so a login mode
gets a `Secure` cookie. `tailscale funnel --bg 8788` publishes the same address to the internet, and
`tailscale serve reset` removes it. Allow the name in `docker/orbweaver.local.env`:
`ALLOWED_HOSTS=<machine>.<tailnet>.ts.net`, or `.<tailnet>.ts.net` for every machine in your tailnet. A tailnet
address (`100.x.y.z`) needs no entry.

**Tailnet identity instead of passwords.** Serve removes any incoming `Tailscale-User-*` header and sets
`Tailscale-User-Login` for a tailnet user, so `forward-header` mode can take the identity from it:

```sh
# docker/orbweaver.local.env
AUTH_MODE=forward-header
FORWARD_AUTH_USER_HEADER=Tailscale-User-Login
FORWARD_AUTH_TRUSTED_PROXIES=172.18.0.1/32
FORWARD_AUTH_VERIFY_JWT=false
OWNER_HANDLES=you@example.com
```

`FORWARD_AUTH_TRUSTED_PROXIES` is the one peer the app sees Serve's requests from: the gateway of this
project's network (`docker network inspect orbweaver_default`), or `127.0.0.1/32` on bare metal.
Serve sends no JWT, so `FORWARD_AUTH_VERIFY_JWT=false` turns the signed path off. `OWNER_HANDLES` is your tailnet login. Two limits:

- Any process on this machine can reach the app from that peer and send the header, so use this only on a
  machine whose local users you trust.
- Every tailnet user who can reach the address gets an account; your tailnet's access rules are the gate.
  Funnel traffic carries no identity header and answers 401.

## Where your data lives

- `orbweaver-data` (named volume) → `/app/data`, laid out as `db/` (the sqlite database plus `-wal`/`-shm`),
  `backups/` (the pre-migration copies), `assets/` (uploaded and seeded blobs), `users/` (per-user runtime
  state), `secrets/` (the generated session secret, first password and credentials key), `reports/` (import
  reports) and `cache/` (everything the app regenerates: model weights, image variants, import staging, the
  share relay).
  **Backup = this volume minus `cache/`.** Losing `secrets/credentials_key` makes every stored provider key
  unreadable, and losing `secrets/session_secret` invalidates every local password and sign-in (the same
  blast radius as losing the database); a boot that finds either file missing while the database still
  depends on it refuses to start and names the file. A volume from an older image is moved into this
  layout on the first boot, in place, and the log says what moved; a boot that cannot move an entry (a
  mount at its new place) refuses and names the entry and its way out, such as `DATA_LAYOUT_SKIP`.
- The built-in CPU model tier keeps its weights in `cache/models/transformers/` in the same volume: ~3.5 GB
  embedder and ~37 MB reranker (ettin-reranker-32m, quantized). Each downloads the first time a job this box serves
  on the CPU tier needs it: a search, turning memory on, or indexing. A search shows that its model is downloading.
  `LOCAL_LIGHT_PREFETCH=on` downloads them in the background right after the server starts instead, and
  `LOCAL_LIGHT_CACHE_DIR` moves the directory elsewhere. It must stay writable — the rest of the image is read-only, which is why
  the weights cannot live beside the code.
- To keep it in a directory instead: replace the volume line with `./data:/app/data`. The container starts
  as root only to make that directory owned by `PUID`/`PGID` (default 1000), then drops to that user before
  the app runs — the SillyTavern / linuxserver pattern, so no manual `chown`. Match your own user with
  `PUID=$(id -u) PGID=$(id -g) docker compose up -d`. Everything the app writes there is readable by that user
  only (mode `600`, directories `700`). Started non-root (`user:`, rootless podman) it skips the
  chown and refuses to boot on an unwritable data dir, saying so.
- The image itself holds no state; `docker compose down` keeps the volume, `down -v` deletes it.
- **Updates and the database.** Migrations run at boot, from the SQL that ships inside the image. Before a
  boot that will CHANGE the database it copies the file aside first (`backups/orbweaver.db.backup-<timestamp>`,
  with a retention sweep; `touch` a `.keep` beside a copy to exempt it), then migrates, then verifies
  referential integrity; a boot that changes nothing makes no copy. There are no "down" migrations: to roll
  back, stop the container, put the backup file back in place of `db/orbweaver.db` (remove any
  `-wal`/`-shm` beside it), and start the OLDER image again (`ORB_IMAGE=ghcr.io/inktomi93/orbweaver:<version>`
  or the older checkout). Back up the whole volume before a big update, with the app stopped
  (`docker compose stop`):
  `docker run --rm -v orbweaver_orbweaver-data:/data -v "$PWD":/out alpine sh -c 'umask 077 && tar czf /out/orbweaver-data.tgz -C /data . && chown "$(stat -c %u:%g /out)" /out/orbweaver-data.tgz'`
  The mask keeps the archive, which holds the secrets, readable by its owner only, and the `chown` makes that
  owner whoever owns the current folder. Without it, rootful Docker leaves a root-owned archive you cannot
  read. To restore, stop the container and unpack into the empty volume:
  `docker run --rm -v orbweaver_orbweaver-data:/data -v "$PWD":/in alpine tar xzf /in/orbweaver-data.tgz -C /data`.

## Secrets as files

Values in an env file are readable from `docker inspect`. For anything you consider a real secret use the
file overlay — the app reads files at `/run/secrets/*` without putting their contents in the process environment:

```sh
ORB_SECRETS_DIR=/etc/orbweaver/secrets docker compose -f docker-compose.yaml -f docker/compose.secrets.yaml up -d
```

Which file feeds which mode, and how to create them: [`secrets/README.md`](secrets/README.md).

## Developing in a container

The development stack (watched server + vite hot reload, the dev pins, seeded demo content) from your
checkout, with node and pnpm supplied by the container — a fresh clone has no `node_modules`; the first boot
installs them into the checkout:

```sh
docker compose -f docker-compose.yaml -f docker/compose.dev.yaml up
# http://localhost:5173 (vite)   http://localhost:8788 (api)   Ctrl-C stops it
```

Host networking is required (a dev build binds loopback by design), so this is Linux Engine / Podman;
`ORB_PORT` / `ORB_VITE_PORT` move the ports when 8788/5173 are busy. It writes `node_modules` and `.cache/`
into the checkout as your uid (`PUID`/`PGID`). On a machine with node 26 + pnpm this is the same as
`pnpm install && pnpm dev` (the root README).

## Diagnostics

`WIRE_CAPTURE` / `RPG_TRACE` (off) turn on recorders that keep the final provider request bodies — system
prompts, transcripts, persona and world text — behind `/api/_debug/*`, which opens only to `DEBUG_TOKEN`
or the owner's session (an admin is refused). Turning one on is a two-knob edit: set `IP_ALLOWLIST` in the same change. The app logs
the composed posture at boot and warns per open exposure.

## Troubleshooting

- **`docker compose up` cannot pull `ghcr.io/inktomi93/orbweaver`** — no stable release has been published
  yet, the published package is still private (an `unauthorized` or `denied` error; the owner sets it Public
  once, after the first release), or this machine cannot reach `ghcr.io`. Build from the checkout instead with
  the build overlay ("Quick start").
- **Everything answers 401** in `single-user` — `AUTH_FALLBACK_TRUSTED_PEERS` was emptied or your docker
  network uses a range outside the shipped list (`docker network inspect` → add it), or you are on a custom
  network outside the shipped ranges (`10.0.0.0/8` covers Podman's default `10.88.0.0/16`). The reason is under "Login modes".
  Through a proxy or tunnel, single-user always answers 401: a relayed request is never the owner. Use a login
  mode there ("From the internet: a tunnel").
- **"This address is not allowed" (HTTP 421)** — you reached the app by a name it does not know. If the name
  is yours, add it to `ALLOWED_HOSTS` in `docker/orbweaver.local.env` and run `docker compose up -d` ("Reaching it by name").
  Behind a proxy that rewrites `Host` to its upstream (`orbweaver`), pass the browser's `Host` through instead.
- **"REFUSING to boot … published on ORB_BIND="** — you opened the port to your network in the no-login
  mode; switch to `AUTH_MODE=local` as described under "LAN and HTTPS".
- **The login screen says "plain http" on an https page** — the TLS proxy sends no `X-Forwarded-Proto: https`,
  or its address is outside the private ranges and `FORWARD_AUTH_TRUSTED_PROXIES`, so the session cookie is not
  `Secure`. Fix the proxy ("LAN and HTTPS").
- **"blocked … private address"** when adding a local model server — the host is not admitted. The owner admits it from the connection's Diagnostics or with `PRIVATE_ENDPOINT_ALLOWLIST` ("A model server on your machine").
- **`/app/data is not a writable directory`** — you started the container as a non-root user (`user:`,
  rootless podman) on a data dir that user cannot write. Either let the entrypoint start as root with
  `PUID`/`PGID` (the default), or make the directory writable by that user.
- **Forgot the owner password** (`local` mode) — the generated one is kept at `/app/data/secrets/initial_password` until
  you delete it: `docker compose exec orbweaver cat /app/data/secrets/initial_password`. If you changed it in
  Settings, set a new one from inside the running container:
  `docker compose exec orbweaver node packages/server/src/entry/reset-owner-password.ts`. It sets a generated
  password for the owner, signs the owner out on every device, writes the password to that same file and prints the
  `cat` command above. Sign in, change the password in Settings, then
  `docker compose exec orbweaver rm /app/data/secrets/initial_password`. No request to the app can do this: it needs
  a shell in the container, which is Docker access.
- **"entry: refusing to boot without the Node flags --disable-sigusr1"** — a compose `command:` override replaced the
  image's `CMD` without the flag. Keep `--disable-sigusr1` before the entry file, as in
  `command: ["node", "--disable-sigusr1", "packages/server/src/entry/index.ts"]`, or put it in `NODE_OPTIONS`. Without it
  any process running as the app's user could open the app's inspector.
- Boot refuses with a message naming an env key — that message is the fix: every mode's required values
  are checked at boot (`packages/server/src/foundation/env/index.ts`), and a misconfigured deploy never
  silently degrades.

## Building

`docker build --target runtime -t orbweaver:local .` builds the image alone, and
`.github/workflows/release.yml` builds the same target for each release. The image is the server as
source (node 26 runs TypeScript directly), the built client, and a pruned production `node_modules`; how the
runtime file set is assembled has one home, `docker/assemble-runtime.sh`.

The build needs BuildKit, the default builder since Docker Engine 23 (`docker build` and `docker compose
build` use it). Dependencies are fetched from the lockfile and installed from the workspace manifests before
any source is copied, so a source edit rebuilds only the client bundle and the app layer; the dependency
layers and the image's `node_modules` layer are reused. The release workflow keeps that cache between releases
in the GitHub Actions cache. The build context is an allowlist: `.dockerignore` names the only paths the
daemon receives, so a new top-level file the build reads must be added there.
