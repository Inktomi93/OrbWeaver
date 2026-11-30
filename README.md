<p align="center"><img src="packages/client/public/brand/orb-mark.svg" width="96" alt=""></p>

<h1 align="center">Orbweaver</h1>

<p align="center"><strong>AI roleplay on your own machine: a game that follows every swipe, chats that remember, and friends in the same scene.</strong></p>

<p align="center">
  <a href="https://github.com/Inktomi93/OrbWeaver/wiki/Install">Install</a> ·
  <a href="https://github.com/Inktomi93/OrbWeaver/wiki/Connect-a-Model">Connect a model</a> ·
  <a href="https://github.com/Inktomi93/OrbWeaver/wiki/Your-First-Chat">Your first chat</a> ·
  <a href="https://github.com/Inktomi93/OrbWeaver/wiki/Coming-from-SillyTavern">Coming from SillyTavern</a> ·
  <a href="https://github.com/Inktomi93/OrbWeaver/wiki">The whole guide</a>
</p>

![Swiping a reply changes the character's health and inventory with it](.github/readme/rpg-swipe.gif)

Orbweaver is a self-hosted AI roleplay app. Turn any story into a game whose state follows every swipe, keep chats
that remember what happened a hundred messages ago, let the Refinery fix your cards, and bring your SillyTavern
library over in one step. When you want company, friends join the same scene live. It runs on your own machine, and
your characters, chats and keys stay there.

One dude built this, and it's an alpha with rough edges. It has no text-completion mode, STscript, Quick Replies or
SillyTavern extensions, and none of the advanced World Info activation fields
([the full list](https://github.com/Inktomi93/OrbWeaver/wiki/Coming-from-SillyTavern#what-isnt-supported)).
It's also a love letter to SillyTavern. The shared rooms started with STMP (SillyTavern MultiPlayer) by
RossAscends, and I wanted that in every scene. ([Credits](https://github.com/Inktomi93/OrbWeaver/wiki/Credits))

| You are... | Start here |
| - | - |
| New to AI roleplay | [Install](https://github.com/Inktomi93/OrbWeaver/wiki/Install) → [Connect a model](https://github.com/Inktomi93/OrbWeaver/wiki/Connect-a-Model) → [Your first chat](https://github.com/Inktomi93/OrbWeaver/wiki/Your-First-Chat) |
| Coming from SillyTavern | [Install](https://github.com/Inktomi93/OrbWeaver/wiki/Install) → [Coming from SillyTavern](https://github.com/Inktomi93/OrbWeaver/wiki/Coming-from-SillyTavern) |
| Hosting for friends | [Install](https://github.com/Inktomi93/OrbWeaver/wiki/Install) → [Share with friends](https://github.com/Inktomi93/OrbWeaver/wiki/Share-with-Friends) |

## Turn any story into a game

Flip one switch and your chat becomes a light RPG. You keep writing the story the way you always do, and the
game keeps track of it beside you: stats you define, relationships, quests, inventory, coin and a journal, with
a band across the top of the panel for the place, the date, the time of day and the weather. Games start
story-driven; switch on the D20 rules any time for attributes, health and dice.

Every swipe keeps its own state. Swipe to another version of a reply and the whole game swaps with it: stats,
loot, quests, who's in the scene. Reroll a bad turn and the damage goes with it.
([RPG mode](https://github.com/Inktomi93/OrbWeaver/wiki/RPG-Mode))

![A game in progress: three characters and a player in one scene, with the game panel showing the place, the time, health, gold and the pack](.github/readme/banner.png)

## Stories that remember

Long chats don't forget. Every few messages Orbweaver writes a short summary, and older summaries roll up into
broader ones, so the story so far stays compact however long the chat runs. When an old moment becomes relevant
again, it's found by meaning and by keyword and brought back into the scene. In a group chat each character can
keep their own memory and recall only what happened while they were in the room. You can search your own past
scenes the same way: describe the moment and it finds the chat.
([How memory works](https://github.com/Inktomi93/OrbWeaver/wiki/How-Memory-Works))

## Your library, and a card doctor

See hundreds of cards as a map of similar characters, find the ones you never played, and search by vibe
instead of by name. The Refinery scores a card field by field and rewrites only the parts you pick; every
accepted change is a version you can roll back to, and nothing changes until you accept it. Your own stats come
with it, and every number says whether it was measured, estimated or never recorded.
([Refinery](https://github.com/Inktomi93/OrbWeaver/wiki/Refinery),
[Stats and insights](https://github.com/Inktomi93/OrbWeaver/wiki/Stats-and-Insights))

![The Refinery reviewing a rewrite of a character card, field by field](.github/readme/refinery.png)

## Bring your SillyTavern library

One import brings your characters, chats, personas, presets, lorebooks and themes. It only adds, never updates or
deletes, and it reports anything it skipped.
([Coming from SillyTavern](https://github.com/Inktomi93/OrbWeaver/wiki/Coming-from-SillyTavern))

## Play together

Invite friends into your scene and play it together. You see who's online, everyone takes their turns, and the
characters answer all of you. React to each other's messages and let the characters react too. Hand the room to
someone else when you're done hosting, or let the characters talk among themselves for a few rounds while you
watch. Every device you sign in on stays live, so a scene started on your computer carries on from your phone.

You don't need to know networking to get friends in: choose "me and friends" at setup, press Start sharing, and
send them the link. ([Rooms and group chats](https://github.com/Inktomi93/OrbWeaver/wiki/Rooms-and-Group-Chats),
[Share with friends](https://github.com/Inktomi93/OrbWeaver/wiki/Share-with-Friends))

![Two people in one room with a character, with the members panel showing who is online and who hosts](.github/readme/multiplayer-online.png)

## And the rest

<img src=".github/readme/mobile.png" width="230" align="right" alt="Orbweaver on a phone">

- **Make it look like your story.** Read a chat as bubbles, a manuscript or a visual novel with tall portraits.
  Pick a theme or build one, set a backdrop, and let a character carry their own look.
  ([Themes](https://github.com/Inktomi93/OrbWeaver/wiki/Themes))
- **Stories you can touch.** Characters can hand you a sealed letter, a wanted poster or a terminal you can
  click through, drawn inside the story in a sandbox and kept in a journal.
- **Plugins.** Sandboxed plugins that show what they want before they run, with example plugins to switch on
  and two starter repositories for your own. ([Plugins](https://github.com/Inktomi93/OrbWeaver/wiki/Plugins))
- **Automation.** Ready-made rules such as a welcome-back recap, a pacing nudge or a scene illustration, and an
  editor for your own. A rule that would write something asks first.
  ([Automation](https://github.com/Inktomi93/OrbWeaver/wiki/Automation))
- **See what was sent.** Preview what the next turn will contain and what each part costs in tokens; every
  reply keeps the prompt it was made from.
  ([How a turn is built](https://github.com/Inktomi93/OrbWeaver/wiki/How-a-Turn-Is-Built))
- **On your phone.** A one-pane layout you can add to your home screen, live and in sync with your computer.
- **Everything you'd expect.** Swipes, alternate greetings, group chats, personas, lorebooks, presets with a
  prompt manager, regex scripts, images, and chat import and export.
  ([The full list](https://github.com/Inktomi93/OrbWeaver/wiki/Features))

<br clear="right">

Orbweaver ships no language model. Paste an API key (OpenRouter, Anthropic, OpenAI, Google Gemini and others)
or point it at a model server you already run, such as Ollama, KoboldCpp, LM Studio or vLLM.
([Connect a model](https://github.com/Inktomi93/OrbWeaver/wiki/Connect-a-Model))

## Run it

Pick one path. Each serves the app at <http://localhost:8788> and runs the stable release: the `release` branch
and the matching image. `main` is where development happens.

### One-line install

Linux and macOS:

```bash
curl -fsSL https://raw.githubusercontent.com/Inktomi93/OrbWeaver/release/install.sh | bash
```

Windows: download [`install.cmd`](https://raw.githubusercontent.com/Inktomi93/OrbWeaver/release/install.cmd) and
double-click it. It installs Git and pnpm with winget if they're missing.

Both clone the stable release and start it. When Docker Compose is installed they run the published image;
otherwise they run it from source. To run from source anyway, pass `--source`: `curl -fsSL ... | bash -s -- --source`
on Linux and macOS, or `install.cmd --source` in a Windows terminal. Afterwards,
`start.sh` / `start.cmd` runs it and `update.sh` / `update.cmd` updates it. The update waits for a running
server to stop cleanly in its own window before it pulls, so nothing is cut off mid-write. The manual steps
below do the same things by hand.

### Docker (Linux, macOS, Windows)

```bash
git clone https://github.com/Inktomi93/OrbWeaver.git
cd OrbWeaver
docker compose up -d
```

Windows PowerShell:

```powershell
git clone https://github.com/Inktomi93/OrbWeaver.git
cd OrbWeaver
docker compose up -d
```

Open <http://localhost:8788>. There is no login: the port is published on this machine only, and you are the owner. Compose pulls the published release image, so there is no build step; [`docker/README.md`](docker/README.md) shows how to build from the checkout instead. The app starts its plugin watchdog and isolated broker as child processes inside the container. [`docker/README.md`](docker/README.md) also covers updates, login modes, LAN and HTTPS, tunnels, secrets and backups.

### From source

Install Git, then pnpm. pnpm fetches the Node version this repo pins by itself, so there is no Node to install:

```bash
curl -fsSL https://get.pnpm.io/install.sh | sh -    # Linux, macOS
```

```powershell
Invoke-WebRequest https://get.pnpm.io/install.ps1 -UseBasicParsing | Invoke-Expression    # Windows PowerShell
```

If Windows Defender blocks the pnpm binary, run `winget install -e --id pnpm.pnpm` instead. Then, on every platform:

```bash
git clone https://github.com/Inktomi93/OrbWeaver.git
cd OrbWeaver
pnpm install
pnpm start
```

To update, run `./update.sh` (`update.cmd` on Windows), or stop the app and run `git pull`, `pnpm install` and
`pnpm start` again.

The first `pnpm start` in a terminal asks for the port and who uses the app, and saves the answers in `.env`. It builds the client bundle when needed, runs the server in this terminal, and opens the app in your default browser once the server answers. Set `OPEN_BROWSER=off` in `.env` to keep the browser closed. Ctrl-C stops the server. With no terminal (a service, CI, piped input) it asks nothing, opens nothing and starts on the defaults. Over SSH it opens no browser. `pnpm start --port 9000` uses another port for one run.

On Windows, double-click `start.cmd` in the checkout after `pnpm install`. It runs `pnpm start` in its own console window and keeps the window open when the start fails, so you can read why. In a terminal, use PowerShell or Windows Terminal: under Git Bash's own terminal node sees no TTY, so setup asks nothing. `.github/workflows/install.yml` runs these steps, the installers and an update on fresh Linux, macOS and Windows runners, and the Docker steps on Linux, and waits for the server to answer. Native starts on every platform run plugins in a separate bounded broker below an RSS and heartbeat watchdog; the plugin broker's macOS and Windows boots are not yet verified on real hardware.

### Who can sign in

| Choice | How | What happens |
| - | - | - |
| Just me (default) | nothing | No login. The server listens on this machine only, and you are the owner. |
| Me and friends | `pnpm start --setup`, then "me and friends" | Password login on every interface. The first visit from this machine sets the owner's password. Setup prints the addresses to open, and the step that invites friends from outside your network. |
| Single sign-on | `AUTH_MODE=oidc` or `AUTH_MODE=forward-header` in `.env` | "Login modes" in [`docker/README.md`](docker/README.md) lists the keys. Leave `AUTH_FALLBACK` and `AUTH_FALLBACK_TRUSTED_PEERS` out of `.env`: the app refuses them there and resolves them from the mode. |

In Docker, a login mode takes one line: `AUTH_MODE=local` (or `oidc` or `forward-header`, with that mode's keys) in `docker/orbweaver.local.env`, then `docker compose up -d`. The owner fallback follows the mode, so a login mode grants nobody without a credential. A key in any compose `environment:` block wins over that file, including the `docker/compose.host-network.yaml` overlay, which sets single-user and an empty peer set; remove those lines there, or start without that overlay. Settings > Admin > Multi-user, under Who can sign in, shows the lines for each mode with a copy button. The first `local` boot generates the password and keeps it out of the log; read it with `docker compose exec orbweaver cat /app/data/secrets/initial_password`.

A device on your network signs in over plain http, so the password and the session cookie travel in clear; the login screen says so. Put HTTPS in front when you can. An IP address and `http://<this machine>.local:8788` work as is; add any other name to `ALLOWED_HOSTS` in `.env`. Under WSL2, turn on mirrored networking (`networkingMode=mirrored` in `.wslconfig`, Windows 11) so other devices reach the app.

Forgot the owner password? In the checkout, run `pnpm start --reset-owner-password` (or `./start.sh --reset-owner-password`, `start.cmd --reset-owner-password` on Windows). It sets a new password, signs the owner out on every device, and prints the command that reads the password from `data/secrets/initial_password`. Sign in, change the password in Settings, then delete that file. It works while the app runs. In Docker, run `docker compose exec orbweaver node packages/server/src/entry/reset-owner-password.ts` instead.

### Share over the internet

- `pnpm share` runs one launch with a password login and a public link, which the log prints. The server downloads a pinned `cloudflared` on the first share. `.env` is not changed.
- After "me and friends", sign in as the owner and press Start sharing in Settings → Admin → Multi-user. It downloads the same pinned `cloudflared` into `data/cache/relay/` and gives you a public link to send. Docker never asks the setup questions: set the three login lines above, then press Start sharing the same way.
- For a lasting address, run a tunnel: `tailscale serve --bg 8788`, or `cloudflared tunnel run --token <token>` with a public hostname whose service is `http://localhost:8788`. The recipes are in [`docker/README.md`](docker/README.md).
- Never forward a router port. Never put a proxy or tunnel in front of "just me": a relayed request is never the owner, so it answers 401.

### Back up your data

Everything the app keeps is in `data/`, or wherever `DATA_DIR` points. Stop the app, copy `data/` except `data/cache/`, and start it again. `data/secrets/` holds `credentials_key` (it decrypts saved provider keys) and `session_secret` (the pepper for passwords and sign-ins); a database restored without them cannot read its keys or sign anyone in, and boot refuses and names the file. Before a boot applies new migrations, it copies the database to `data/backups/`. Migrations only go forward: to roll back, stop the app, put a backup in place of `data/db/orbweaver.db`, delete the `-wal` and `-shm` files beside it, and start the older checkout.

## Author a plugin

Use the [server plugin starter](https://github.com/Inktomi93/OrbWeaver-plugin-template) or the
[visual plugin starter](https://github.com/Inktomi93/OrbWeaver-plugin-template-scripted-ui).
The visual starter separates scripted house UI from its custom-frame example.
Both consume the [versioned SDK and toolchain releases](https://github.com/Inktomi93/OrbWeaver/releases?q=plugin-authoring\&expanded=true) and move to each new one on their own.
Their guides explain builds, consent, updates, and runtime boundaries.
The application installs committed JavaScript from Git, not the author's source or build scripts.

Contributing, the architecture, development setup and how releases ship are in [CONTRIBUTING.md](CONTRIBUTING.md).
