<div align="center">
  <img src="apps/client/src/assets/iori-icon.svg" alt="iori" width="72" height="72">
  <h1>iori</h1>
  <p><strong>Keep running CLI AI agents on your own machines — in their own terminals, from PC and Android. No account, no iori server.</strong></p>

  <p>
    <a href="https://github.com/ioriapp/iori/releases/latest"><img src="https://img.shields.io/github/v/release/ioriapp/iori?style=flat-square&color=3b82f6" alt="Latest release"></a>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/ioriapp/iori?style=flat-square&color=475569" alt="MIT License"></a>
    <img src="https://img.shields.io/badge/Client-Windows%20%7C%20Linux%20%7C%20Android-26324B?style=flat-square" alt="Client platforms: Windows, Linux, Android">
    <img src="https://img.shields.io/badge/Host-Windows%20%7C%20Linux-26324B?style=flat-square" alt="Host platforms: Windows, Linux">
  </p>

  <p>
    <strong>English</strong> | <a href="README.ja.md">日本語</a>
  </p>

  <p>
    <a href="#why-iori">Why iori</a> ·
    <a href="#features">Features</a> ·
    <a href="#supported-clis">Supported CLIs</a> ·
    <a href="#architecture--privacy">Architecture &amp; Privacy</a> ·
    <a href="#install">Install</a> ·
    <a href="#guides">Guides</a> ·
    <a href="#build-from-source">Build from source</a>
  </p>
</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-light.png">
  <img alt="Claude Code running in iori beside a project file, with worktrees in the sidebar and usage quotas in the status bar" src="docs/images/hero-dark.png">
</picture>

> Screenshots show the English interface. You can also switch the app to Japanese.

## Why iori

- **Real CLI terminals, zero lock-in:** Run CLIs in real PTYs and keep your existing subscriptions, hooks, MCP servers, skills and sandboxes. With Claude Code, Codex, Pi, OpenCode and Grok Build, you can open recent folders and pick up past conversations from a list. You can also run Cursor CLI, Antigravity CLI and custom CLIs.
- **Always-on Host, direct encrypted connections:** **iori Host** runs on your Windows or Linux machines and **iori Client** connects from Windows, Linux or Android. Agents keep running when you close the Client, switch devices, or even update the Host. Devices connect directly over LAN or VPN (or a self-hosted Relay) with end-to-end encryption — no account and no iori-operated server.
- **Multi-CLI Teams with budget awareness:** Coordinate an Orchestrator and specialist roles across different CLIs and models by difficulty. Fall back automatically when usage quotas or consumption pace tighten, replace models across teams in one step, and compare first-pass acceptance rates and tokens in **Records**.
- **Complete workspace around the terminal:** Isolated Git worktrees with auto-allocated port blocks, saved run commands, automatic remote `localhost` port forwarding, opt-in remote Web Preview, an auto-saving code and Markdown editor, inline Git diff review comments sent straight to your agent, and GitHub, Forgejo and Gitea PR and CI integration.

## Features

### Multi-Host CLI workspace

Connect one Client to as many Windows and Linux Hosts as you need and keep all active projects in one native app (Tauri + Rust).

- **Real PTY terminals with split panes and detachable windows:** Run multiple CLIs and shells side by side, and pop **Files** or **Git** tabs out into separate desktop windows while staying linked to the workspace.
- **Quick Open across everything:** Press `Ctrl+Shift+K` (`Cmd+Shift+K`) to jump to any Host, worktree, agent, terminal or pull request, even while focused inside a terminal or editor.
- **Snippets across CLIs and Hosts:** Save reusable prompts and commands with `{{placeholders}}` on each Host, search across every connected Host (`Ctrl+Shift+E` / `Cmd+Shift+E` on desktop, or from the key band on mobile), and edit before sending.
- **Stay organized at scale:** Pin important worktrees, archive finished ones without stopping running processes, filter the sidebar to active work, and review running terminals before closing them together.
- **Live usage quotas and credits:** Track periodic quotas, consumption pace against ideal usage, pay-as-you-go credits and banked rate-limit resets right in the status bar.

### Multi-CLI Teams, Board and Records

<img alt="An Orchestrator plans and delegates; a Codex Worker implements and reports, a Claude Code Reviewer inspects the change, and the Orchestrator accepts both while the Board tracks the plan" src="docs/images/team-delegation-dark.gif">

For larger tasks, delegate to a **Team** of agents. An **Orchestrator** discusses the goal with you, writes a plan, and delegates subtasks to roles such as Worker, Reviewer, Scout or Advisor.

- **Mix CLIs and models per role and difficulty:** Assign different CLIs, models, effort levels, speeds (`Standard` / `Fast`, etc.), and CLI-specific options (Web search, MCP, subagents) for high, medium and low difficulty tasks. Start from built-in templates for development, research and writing, or customize your own.
- **Quota-aware fallback and bulk updates:** Set minimum remaining quota thresholds and pace tolerances per candidate so work falls back cleanly when a limit gets tight. Update a model across every team (or a single team draft) in one operation, with version history to roll back anytime.
- **Live Board:** Opens beside the Orchestrator to track the plan, running and finished child agents, line diffs and token usage.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/team-board-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/team-board-light.png">
  <img alt="The Board showing a four-task plan, a running Worker and a reported Reviewer with token and diff totals" src="docs/images/team-board-dark.png">
</picture>

- **Records:** Compare each CLI, model, effort, speed and option per role by first-pass acceptance rate, revisions, elapsed time, token usage and cache hit rate so you can tune role assignments from real runs.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/records-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/records-light.png">
  <img alt="Records comparing CLI and model candidates by first acceptance rate and tokens" src="docs/images/records-dark.png">
</picture>

### Git worktrees, diff review and Forge (GitHub / Forgejo / Gitea)

Create an isolated Git worktree per task from the sidebar and run separate agents or Teams in parallel without mixing changes.

- **Diff review that talks to your agent:** Review working-tree changes or the full branch diff inline or side by side, mark files as viewed, leave line comments, and send all comments straight to the agent in one click.
- **Everyday Git operations:** Stage or unstage files and hunks, discard changes, commit, fetch, pull, push and browse file history without leaving the workspace.
- **GitHub, Forgejo and Gitea integration:** Open pull requests and CI runs in a dedicated PR/CI tab — create PRs, search CI logs, rerun or cancel jobs, send failing logs or review comments directly to the agent, and launch a new worktree straight from an Issue.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/worktrees-git-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/worktrees-git-light.png">
  <img alt="Three worktrees in the sidebar with a Git diff and an inline review comment ready to send to the agent" src="docs/images/worktrees-git-dark.png">
</picture>

### Built-in Files, saved commands and port forwarding

Inspect, edit and test code right beside your agents without switching to a separate editor.

- **Files and Markdown:** Browse the file tree with Git change badges, sort by name or modified time, inspect file properties and a bottom info bar, edit with auto-save and external-change conflict protection, and search across files (`Ctrl+P`, `Ctrl+Shift+F`). Clicking line or line-range links in a terminal (such as `docs/sign-in.md:13-19` or `src/app.ts:10-20`) highlights the matching blocks directly in rendered Markdown or selects the exact range in source view. Drag files or images straight into a CLI.
- **Open in an external editor** — From the desktop app’s sidebar, Files, Git or Terminal, open local files and folders in VS Code or another supported editor. For a remote Host, choose an editor that supports SSH and enter the SSH destination the first time you open a file or folder.
- **Saved run commands and clean worktree teardown:** Define per-workspace commands (dev servers, tests, builds) to start, restart or stop from the status bar, plus optional pre-remove commands before deleting a worktree.
- **Zero-collision ports and remote `localhost` forwarding:** Each worktree receives its own contiguous 10-port block (`IORI_PORT`). When working on a remote Host, clicking a `localhost` URL in the terminal automatically forwards the port over the encrypted connection and opens it locally.
- **Opt-in remote Web Preview:** Enable an isolated Chromium browser per Host (using an existing system browser or downloading Chrome for Testing) to inspect and interact with Host development servers directly inside tabs on PC, Android and the self-hosted WebUI without forwarding ports or exposing servers. You can also share a preview tab with a running Agent in the same worktree (View only or View and control, time-limited) and stop sharing immediately by interacting with the page.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/files-markdown-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/files-markdown-light.png">
  <img alt="Files view showing Git status badges in the tree, rendered Markdown with highlighted target blocks, and the bottom info bar" src="docs/images/files-markdown-dark.png">
</picture>

### Automations

**Automations** start a CLI agent or a Team automatically on a schedule, when a webhook arrives from your LAN, or when a specific label is added to an Issue on GitHub, Forgejo or Gitea.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/automations-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/automations-light.png">
  <img alt="Editing an automation with daily schedule, webhook and Issue label triggers" src="docs/images/automations-dark.png">
</picture>

### Android Client and unified Attention

**Attention** collects only the approvals and questions that need your decision across every connected Host and Team. On Android, open the agent's real terminal, answer with the built-in terminal key bar or attach images, and receive background notifications via **UnifiedPush** (such as ntfy) without Google services.

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/mobile-attention-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/mobile-attention-light.png">
    <img alt="Attention on Android listing an approval and a question across agents" src="docs/images/mobile-attention-dark.png" width="320">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/mobile-terminal-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/mobile-terminal-light.png">
    <img alt="Claude Code approval prompt on Android with the terminal key bar" src="docs/images/mobile-terminal-dark.png" width="320">
  </picture>
</p>

## Supported CLIs

The seven CLIs below are tested directly with iori. Definitions for several additional CLIs are bundled, and you can add any other CLI declaratively from **AI Agents → Add CLI** (see [Adding CLI definitions](guides/cli-definitions.md)).

| CLI                 | Status & approvals            | Usage & credits                                        | Model, effort & speed | Session resume                       |
| ------------------- | ----------------------------- | ------------------------------------------------------ | --------------------- | ------------------------------------ |
| **Claude Code**     | Status, approvals & questions | Quotas & pay-as-you-go credits                         | Model, effort & speed | Resume & discover past conversations |
| **Codex**           | Status, approvals & questions | Quotas, credits & rate-limit resets                    | Model, effort & speed | Resume & discover past conversations |
| **Pi**              | Status                        | —                                                      | Model & effort        | Resume & discover past conversations |
| **OpenCode**        | Status, approvals & questions | OpenCode Go quotas ([guide](guides/opencode-usage.md)) | Model & effort        | Resume & discover past conversations |
| **Cursor CLI**      | Status                        | —                                                      | Model                 | Resume sessions                      |
| **Antigravity CLI** | Status & questions            | Quotas & credits                                       | Model & effort        | Resume sessions                      |
| **Grok Build**      | Status & approvals            | Quotas                                                 | Model & effort        | Resume & discover past conversations |

> **Security note:** Read any third-party CLI definition before adding it. A definition runs commands and scripts on the Host as your user and can write hooks to the CLI's configuration.

## Architecture & Privacy

```text
PC Client (Windows / Linux)  ──┐
                               ├─ End-to-end encrypted (iroh: direct LAN / VPN, or self-hosted Relay)
Mobile Client (Android)      ──┘
                               │
                               ▼
iori Host (Windows / Linux)  ──► Terminal daemon (real PTYs — survives Client close & Host updates)
                             ──► Files, Git worktrees, Port forwarding, Forge & Automations
```

- **No account, no telemetry, no iori server:** All conversation state, settings and records stay on your own machines.
- **Direct encrypted connections:** Devices connect directly over LAN or VPN (such as Tailscale or WireGuard) via [iroh](https://github.com/n0-computer/iroh). When a direct path is unavailable, you can configure your own `iroh-relay`.
- **One-time invitations and OS secret storage:** New devices register with expiring one-time QR codes or invitation text and can be revoked anytime. Device keys and credentials are stored in your OS keyring (Linux GNOME Keyring / KWallet, Windows Credential Manager).
- **Persistent Terminal daemon:** Running CLIs and shells stay alive in a dedicated daemon when you close the Client, switch devices, or update the Host.

## Install

### 1. Install iori Client

| Platform                              | Download & notes                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Windows**                           | Run the [installer (`iori-setup-windows-x64.exe`)](https://github.com/ioriapp/iori/releases/latest/download/iori-setup-windows-x64.exe). Installs for your user only. Not code-signed yet, so Microsoft Defender SmartScreen may prompt — choose **More info → Run anyway**.                                                                   |
| **Linux** (Ubuntu 22.04 / Debian 12+) | Install the [`.deb` package](https://github.com/ioriapp/iori/releases/latest/download/iori-linux-x64.deb) with `sudo apt install ./iori-linux-x64.deb`, or make the [AppImage](https://github.com/ioriapp/iori/releases/latest/download/iori-linux-x64.AppImage) executable and run it. Requires an OS keyring (GNOME Keyring, KWallet, etc.). |
| **Android**                           | Open the [APK (`iori-android-arm64.apk`)](https://github.com/ioriapp/iori/releases/latest/download/iori-android-arm64.apk) and allow installing from your browser or file manager when prompted. You can also track releases with [Obtainium](https://github.com/ImranR98/Obtainium).                                                          |

### 2. Install iori Host

On Windows or Linux, open **iori Client**, choose **Set up iori Host**, and install on **This PC** — installation and pairing happen automatically.

To install on another Linux or Windows machine over SSH, choose **Another machine (SSH)** (uses `~/.ssh/config`). On Windows, the SSH user must be an administrator on that PC; otherwise install the Host directly on that machine, have an administrator allow connections from other devices, and pair via invitation.

You can also install the Host from a terminal as your regular user (no administrator rights required):

```sh
# Linux
curl -fsSL https://github.com/ioriapp/iori/releases/latest/download/install.sh | sh
```

```powershell
# Windows (PowerShell)
irm https://github.com/ioriapp/iori/releases/latest/download/install.ps1 | iex
```

When installed from a terminal, the Host prints an invitation as a QR code and text. In **iori Client**, choose **Connect with an invitation**, paste the text or scan the QR code, and register. To add another device later, run `iori-host invite` on the Host.

### 3. Connect and update

- **LAN / VPN & Windows Firewall:** Clients connect directly over LAN or VPN. On Windows, select **Allow connections from other devices** in the Host's **Connection** settings so your phone or another PC can reach it.
- **Self-hosted Relay:** If a direct connection is not possible, enter the URL of your own `iroh-relay` in the Host's **Connection** settings. The Client always tries direct first and uses the Relay only when needed.
- **Updates:** The Client checks for updates automatically and shows a badge on **Settings**. Update the Client in **Settings → This PC → General**, and update each Host from its **Version** settings so Host and Client stay in sync. Turn on **Receive development versions** in the same screen to receive pre-releases.

## Guides

- [Remote access](guides/remote-access.md) — Tailscale, VPN, self-hosted `iroh-relay` and UnifiedPush notifications
- [Self-hosted WebUI](guides/self-hosted-webui.md) — Running `iori-web` with or without Docker to use iori from a browser or PWA
- [Running iori Host in WSL](guides/wsl.md) — Setting up and connecting to a Host inside WSL on Windows
- [Adding CLI definitions](guides/cli-definitions.md) — Writing declarative definitions, hooks, models and custom usage scripts for other CLIs
- [OpenCode Go usage limits](guides/opencode-usage.md) — Showing OpenCode Go periodic quotas in iori

## Build from source

Requires Node.js 24, pnpm 11, the Rust toolchain in [rust-toolchain.toml](rust-toolchain.toml), and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.

```sh
pnpm install --frozen-lockfile
pnpm --filter @iori/host build:native
pnpm --filter @iori/host dev     # start the Host
pnpm --filter @iori/host invite  # in another terminal: create an invitation
pnpm tauri dev                   # start the Client
```

Development details are in [DEVELOPMENT.md](DEVELOPMENT.md) (in Japanese).

## About this project

iori is developed by one person in their spare time. Support and responses are not guaranteed. Please report bugs and feature requests in [GitHub Issues](https://github.com/ioriapp/iori/issues). Pull requests are not accepted for now. To report a security vulnerability, see [SECURITY.md](SECURITY.md).

Released under the [MIT License](LICENSE).
