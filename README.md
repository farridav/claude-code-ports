# ports

The servers listening on your ports, in a pane beside the chat. Each one is named for what it runs, grouped by the project it runs in, with a button to stop it.

## Overview

The pane opens when the session starts and lists every process of yours listening on a TCP port. Under WSL it lists the Windows side too:

<picture>
  <img alt="The Ports pane: servers under admin, orders, payments and storefront, Windows' ollama, and the Claude Code sessions counted in one line, in Claude Code Desktop" src="docs/images/desktop-light.png" width="466">
</picture>

In a terminal the icons are short words:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/terminal-dark.png">
  <img alt="The Ports pane: servers under admin, orders, payments and storefront, Windows' ollama, and the Claude Code sessions counted in one line, in a terminal" src="docs/images/terminal-light.png" width="520">
</picture>

- **The name** comes from the command line, not the process name, so `node …/.bin/vite` is `vite`, `python manage.py runserver` is `django runserver` and `python -m uvicorn` is `uvicorn`.
- **The group** is the project: the folder the process runs in. Windows has no working folder to read, so there it's the folder holding the `node_modules` or virtualenv the command runs from. Anything without one goes under **Windows** or **Other**.
- **Each port** links to `http://localhost:<port>`. A Windows process in one of your projects has `(win)` after its name.
- **Hover a row** for its pid and command line.
- **Stop** asks **Stop it?** first, then sends `SIGTERM`. If the process is still listening afterwards, it asks **Force stop?** and sends `SIGKILL`. Before either, it checks the process still holds its port, so a pid reused since the last listing is left alone.
- **On Windows**, stopping force-kills the process and its children (`taskkill /F /T`), as a console server has no window to ask to close. A process running as admin shows **needs admin** instead, since stopping it needs admin too.
- **Claude Code sessions** are counted in one line at the bottom, with no stop: each is an open chat.

## Commands

`/ports` opens the pane, lists the ports again and tells Claude what's listening: names, ports, projects and pids. Command lines stay in the pane, since they can carry secrets. In the pane, **Refresh** (`r`) lists them again.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `refreshSeconds` | `15` | How often the pane lists the ports again, every 5 seconds at most |
| `hideProcesses` | `vmms, usbipd, tailscaled` | Comma-separated names to leave out (`Spotify, Zoom`), matched against the name the pane shows or its first word (`next` hides `next dev`), ignoring case. Setting it replaces the default |

## Limits

- **Only your own processes on Linux.** Without root, `lsof` can't see what other users run, such as `sshd`, `cupsd` or a system Ollama, so those don't appear.
- **Windows' own services are left out.** That means `svchost`, `System`, `lsass` and the like, WSL's relay, and ports from 49152 up, which Windows hands to RPC rather than to servers. A process running as admin shows by its image name, since its command line can't be read without admin.
- **TCP only.** UDP listeners are skipped.

## Installation

At the prompt of a Claude Code session:

```
/plugin install ports --marketplace farridav/claude-code-ports
```

Answer `y` to add the marketplace, then pick a scope. From a shell:

```
claude plugin install ports --marketplace farridav/claude-code-ports
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `farridav/claude-code-ports`, then Add plugin.

## Requirements

- A Claude Code build where function hooks (mods) are enabled. This API is early access and may change between releases.
- In the desktop app, Claude Code 2.1.345 or newer: on older builds the pane's icons stop it being drawn. A terminal is fine on older ones.
- `lsof`, `ps` and `kill` on the `PATH`, which macOS and most Linux distributions have already. On Debian or Ubuntu, `sudo apt install lsof` if it's missing.
- macOS, Linux or WSL. Under WSL, Windows interop must be on (it is by default) for the Windows side: `netstat.exe`, `powershell.exe` and `taskkill.exe` on the `PATH`.
- Claude Code running natively on Windows isn't covered.

## What it hooks

| Event | What the hook does |
| --- | --- |
| `session.start` | Registers `/ports`, opens the pane, lists the ports and starts the refresh timer |
| `command.run` of `ports` | Opens the pane, lists the ports and answers with their names, never command lines |
| `ui.render` of the `ports` `Pane` | Draws the list, with Refresh and each row's stop |

## What it calls on `$`

`clock.every`, `clock.now`, `clock.sleep`, `command.register`, `process.run` (sh, lsof, ps, kill, and netstat.exe, powershell.exe, taskkill.exe under WSL), `state.get`, `state.set`, `ui.open`, `ui.resolve`, `ui.toast`.

## Commands it runs

| Command | When |
| --- | --- |
| `sh -c 'echo $PPID; command -v netstat.exe'` | At session start, for the session's own pid and whether this is WSL |
| `lsof -nP -iTCP -sTCP:LISTEN -Fpn` | Each refresh, for the listening ports |
| `ps -o pid=,args= -p <pids>` | Each refresh, for their command lines |
| `lsof -a -p <pids> -d cwd -Fpn` | Each refresh, for the folders they run in |
| `netstat.exe -ano -p TCP` | Each refresh under WSL, for Windows' listening ports |
| `powershell.exe -Command Get-CimInstance Win32_Process …` | Each refresh under WSL, for those processes' command lines |
| `lsof -t -nP -iTCP:<port> -sTCP:LISTEN`, or `netstat.exe` on Windows | On Stop, to check the process still holds its port |
| `kill -TERM <pid>`, `kill -KILL <pid>`, `taskkill.exe /F /T /PID <pid>` | On Stop |

A refresh happens at session start, on Refresh or `/ports`, after a stop and on the timer. Nothing goes over the network.

## Developing

Run it from a checkout:

```bash
claude --plugin-dir /path/to/claude-code-ports
```

Or link the checkout into your skills folder, where Claude Code loads it in every session and reloads it as you save:

```bash
ln -s /path/to/claude-code-ports ~/.claude/skills/ports
```

Remove the link before installing the published plugin, or both load. A mod loaded through the link doesn't read its settings, so try those with `--plugin-dir`.

| Command | What it does |
| --- | --- |
| `make deps` | Installs the Claude Code CLI version the checks run on (pinned in the Makefile) |
| `make check` | `claude plugin validate .`: the manifest, the marketplace and the hooks module |
| `make test` | `claude plugin test .`: the tests in `tests/`, run against the engine |
| `make typecheck` | `tsc -p .`, once Claude Code has written its API types into `.claude-plugin/types/`, which it does when it loads the mod |
| `make package` | Zips the mod as `dist/ports-v<version>.plugin` |

CI (`.github/workflows/build.yml`) runs `deps`, `check`, `test` and `package` on every push and pull request to `main`.

- `hooks/register.tsx` is the hooks module: the pane, `/ports` and the refresh timer.
- `hooks/ui.tsx` holds the pieces the pane is drawn with: the header, the tinted blocks and the icon buttons.
- `hooks/ports.ts` lists the listeners (Linux, and Windows under WSL), names them and stops them.
- `types/index.d.ts` is the contract for the values kept in `$.state`.

## Releasing

1. Merge pull requests as usual, labelled so they land under the right heading (`feature`/`enhancement`, `fix`/`bugfix`/`bug`, `chore`/`dependencies`/`documentation`). [Release Drafter](https://github.com/release-drafter/release-drafter) keeps a draft of the next release up to date.
2. When you're ready, bump the version in a pull request with `make version VERSION=x.y.z` and merge it. The draft becomes `vx.y.z`, and CI attaches `ports-vx.y.z.plugin` to it.
3. Publish the draft.

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## Author

farridav. Released under the [MIT License](LICENSE).
