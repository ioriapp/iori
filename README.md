# <img src="apps/client/src/assets/iori-icon.svg" width="36" height="36" alt=""> iori

**English** | [日本語](README.ja.md) · [Latest release](https://github.com/ioriapp/iori/releases/latest) · [MIT License](LICENSE)

**Start Claude Code or Codex in iori on your Windows PC, Linux PC or Mac (Apple Silicon) and continue in the same terminal from Android or iPhone. With a single request to your Team, you can have Codex implement a change and Claude Code review it.**

**iori Client** and the self-hosted WebUI (browser or PWA) connect to **iori Host** on your own machine. You don’t need an iori account or an iori-operated server.

[**Install**](#install) · [**Self-hosted WebUI**](guides/self-hosted-webui.md) · [**Supported CLIs**](#supported-clis) · [**How it works**](#how-it-works)

<p>
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-pc-light.png">
    <img src="docs/images/hero-pc-dark.png" width="560" alt="The acme-web terminal on a PC waiting for approval to run npm run build">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-mobile-light.png">
    <img src="docs/images/hero-mobile-dark.png" width="240" alt="The same npm run build approval request for acme-web on Android">
  </picture>
</p>

Work continues on the Host when you close the app. **Attention** collects pending approvals, unanswered questions, tasks with no available candidate, and unconfirmed failures. You can switch the interface to Japanese.

On your phone, use the extra keys below the terminal and attach images. Enable [Web Push](guides/self-hosted-webui.md#push-notifications) to receive notifications when the WebUI is closed. Under **Settings → This browser → Display → Row height**, choose **Small**, **Medium** (the default), or **Large**.

## How it works

iori has two parts. The **Host** runs your development tasks, and the **Client** is the app you use to interact with them. Install the Host on the machine where you use command-line tools (CLIs) like Claude Code or Codex.

Install both on the same PC to do everything on one machine. Or install the Host on a remote machine and use its CLIs over the network from your PC or phone.

For browser access, run `iori-web` on the same PC as the Host or on a server that can reach it. One WebUI can connect to multiple Hosts. [Tailscale Serve](guides/self-hosted-webui.md#1-set-up-https-with-tailscale-serve) provides HTTPS without a custom domain or manual reverse proxy setup. If you use your own domain, you can run a [reverse proxy](guides/self-hosted-webui.md#nginx-proxy-manager-caddy-or-nginx) on the same machine as `iori-web` or on another machine.

A separate program, the Terminal daemon, runs your CLIs. They keep running when you restart the Host and during Host updates that are compatible with the daemon. If replacing the daemon would interrupt your work, the app asks you to confirm before stopping it.

```mermaid
flowchart LR
  A["iori Client"] <-->|"iroh · end-to-end encryption<br/>LAN, VPN or your own Relay"| H["iori Host<br/>Windows / Linux / macOS"]
  B["Browser or PWA"] -->|HTTPS| P["Reverse proxy"]
  P --> W["Self-hosted<br/>iori-web"]
  W <-->|iroh| H
  H --> D["Terminal daemon<br/>Runs CLIs and shells"]
  H --> F["Files, Git, Web Preview<br/>and Automations"]
```

- iori collects no usage data.
- Client private keys are protected by Windows DPAPI, Linux Secret Service, or macOS Keychain. Host private keys use DPAPI on Windows and owner-only files on Linux and macOS.
- **Every browser registered with a WebUI can control every Host registered with that WebUI.** Restrict access to `iori-web` to a trusted LAN or VPN. Never expose it directly to the internet.

## Assign implementation and review to different CLIs in one request

Define your Team’s roles and choose a CLI and model for each one.

For example, Claude Code coordinates the Team as the **Orchestrator**. It assigns implementation to a **Worker** (Codex) and review to a **Reviewer** (another Claude Code session). Once the Orchestrator accepts both reports and the changes, you can check the result yourself in Web Preview.

To check the Team’s plan and progress, select the **Board** row directly below the Orchestrator’s conversation in the desktop sidebar or the work list on your phone.

<details open>
<summary>Watch the Team at work (23 seconds)</summary>

<picture>
  <source media="(prefers-reduced-motion: no-preference)" type="image/webp" srcset="docs/images/team-workflow-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/team-board-light.png">
  <img src="docs/images/team-board-dark.png" alt="Board showing the plan and the progress of the implementation and review Agents">
</picture>

[Open the recording](docs/images/team-workflow-dark.webp) (real models, waits shortened) · [Board screenshot](docs/images/team-board-dark.png)

</details>

You can also choose models for research, UI design, or acceptance testing based on cost and performance. List several candidates for a role in order of preference, and iori automatically tries the next one when your first choice is unavailable.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/team-quota-light.png">
  <img src="docs/images/team-quota-dark.png" alt="Team quota settings and concurrency limits">
</picture>

- **Roles and difficulty.** For each role and difficulty level, choose the model, reasoning effort, speed, and CLI-specific options such as web search, MCP for external tools, and subagents. Replace a model across Teams or restore earlier settings from history.
- **Records.** Compare first-pass acceptance rates, revision requests, and elapsed time by role. Select a point on the chart to see the tasks that candidate handled. If points overlap, choose a candidate from the list. You can also compare token usage and cache hit rates where available.

### Read task history

Open a task from [Board or Records](guides/getting-started.md#read-task-history) to review requests, questions, answers, reports, and attachments in chronological order. On a wide screen, the message list and the selected message appear side by side. Choose **Open in a separate window** to compare a task with your work in iori Client. In a desktop browser, this opens the history in full screen.

By default, the Host automatically deletes messages and attachments 90 days after you close the Orchestrator’s conversation. Decisions, reasons, input, statistics, and child Agents’ final screens remain available. You can change the retention period in [Host storage settings](guides/getting-started.md#manage-task-messages-and-attachments).

### Switch candidates automatically based on quota

For example, set the minimum remaining quota for a Codex subscription to 5%, and iori skips that candidate when less than 5% remains. Candidates using quota faster than your allowed pace before the next reset move down the list.

When you use a Codex or OpenCode Go subscription through a third-party CLI like Pi, iori can check the provider’s remaining quota. Pi supports both by default. For OpenCode and other CLIs, select the CLI in **AI Agents** and set **Usage limits used by models**. The CLI you reference must be able to report the quota.

You can also set concurrency limits by quota, CLI, or model. For example, set the limit for the Codex quota to one, and only one delegated task can use that quota at a time across Codex, Pi, and OpenCode on the same Host. This quota limit applies only to work the Orchestrator assigns to other agents. When it’s reached, iori tries the next candidate and waits if none are available.

```mermaid
flowchart LR
  A["Skip candidates below<br/>the minimum remaining quota"] --> B["Deprioritize candidates<br/>using quota too fast"]
  B --> C{"Any candidates left?"}
  C -->|Yes| D{"Room under the<br/>concurrency limit?"}
  C -->|No| W["Wait"]
  D -->|Yes| R["Start Agent"]
  D -->|"No, try next"| C
```

## Work in parallel with Git worktrees and review changes across files

Select **+** next to the repository, choose a CLI or Team, then select **Create worktree** to start in a separate folder for each task. That way, several AI agents can work at once without mixing their changes.

In Git’s **Changes** and **History** tabs, press `Ctrl+F` (`Cmd+F` on macOS) to search across files in the diff. In **Changes**, use the eye icon on the right to mark a file as **Viewed** and collapse its diff. Leave comments on individual lines, then copy feedback from multiple files into a single draft message to your AI agent. **Nothing is sent automatically. You can review the message before sending it.**

Connect **GitHub, Forgejo, or Gitea** to do the same with pull request (PR) review comments and log excerpts from failed builds and tests in continuous integration (CI).

- **Issues.** Search by part of a title or by number. Select **Load more** to search the next page, then select **Start with this Issue** to create a worktree.
- **PR / CI.** Open this tab from **Start** on desktop or **+** on mobile to create your first PR. When available, the latest commit subject and the repository’s PR template fill in the title and body. Uncommitted changes are excluded. For supported drafts, select **Ready for review** when you’re ready to request feedback.
- **CI.** Open the log to jump to the first error. Where supported, you can rerun failed jobs, rerun all jobs, or cancel a run in progress.

## Share Web Preview with an AI agent

**Web Preview** opens a page from your Host’s development server in a tab in iori Client or the WebUI. Enable it in the Host settings to use it without forwarding ports or exposing the page publicly.

Share the tab with one agent running in the same worktree and give instructions while looking at the same page. Choose **View only** or **View and control**. Sharing lasts up to 15 minutes and stops immediately when you click or tap the page.

You can also share pages on the internet. Share only trusted pages, as the agent can read page contents and input values.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/web-preview-share-light.png">
  <img src="docs/images/web-preview-share-dark.png" alt="Web Preview sharing a dark mode settings page with an Agent in View only mode, with a sharing bar and Stop sharing button at the bottom">
</picture>

## Install

| Platform                                         | Download or setup                                                                                                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Windows (x64)                                    | [Installer (.exe)](https://github.com/ioriapp/iori/releases/latest/download/iori-setup-windows-x64.exe)                                                                              |
| Linux (x64, Ubuntu 22.04 or Debian 12 and later) | [`.deb`](https://github.com/ioriapp/iori/releases/latest/download/iori-linux-x64.deb) · [AppImage](https://github.com/ioriapp/iori/releases/latest/download/iori-linux-x64.AppImage) |
| macOS (Apple Silicon)                            | [Disk image (.dmg)](https://github.com/ioriapp/iori/releases/latest/download/iori-macos-arm64.dmg)                                                                                   |
| Android, iPhone or desktop browser               | [Self-hosted WebUI (PWA)](guides/self-hosted-webui.md)                                                                                                                               |

1. Install and open iori Client. Follow the prompts to install iori Host on the same PC. The Client connects automatically without an invitation code.
2. Install your preferred CLI on that PC and sign in. In the iori sidebar, choose **Add folder** to open your project, select the CLI on the start screen, and send your first request.
3. To continue on your phone, [set up the WebUI](guides/self-hosted-webui.md) under **Settings → Mobile and WebUI** in iori Client. Select the Host on this PC, then select **Install and invite**. The WebUI automatically adds the selected Host. Scan the invitation QR code once with your phone’s camera, enter a device name and register. You can then add iori to your home screen. On iPhone, enable push notifications in the Home Screen app.

**To keep working with your laptop closed**, use iori Client on Windows, Linux or macOS to [install the Host on an always-on Linux x64 server](guides/getting-started.md#install-over-ssh-from-iori-client). Select that Host under **Settings → Mobile and WebUI** to install and manage the WebUI on the same server. Your phone can then control the server’s Host without going through the laptop. For the WebUI on Linux ARM64 or Docker, follow the [Docker Compose instructions](guides/self-hosted-webui.md#docker-compose).

**Mac users** — Copy iori to Applications (`/Applications`) and open it from there. iori has no Apple Developer ID signature or notarization, so macOS may be unable to verify the developer on first launch. Choose [System Settings → Privacy & Security → Open Anyway](https://support.apple.com/102445) only after verifying that the app came from the official release and hasn’t been tampered with.

After those checks, you can also run this command in Terminal on your Mac and reopen iori instead of choosing **Open Anyway**. If macOS detects malware or warns that the app is damaged, do not use either method.

```sh
xattr -rd com.apple.quarantine /Applications/iori.app
```

This command only removes the quarantine attribute set at download. It does not sign or notarize the app or verify its safety.

After an update, macOS may ask for your keychain password to grant iori access again.

**Android users** — We no longer distribute APKs. [Switch to the WebUI](guides/self-hosted-webui.md#switch-from-the-android-app) to keep using the same Host.

The **[getting started guide](guides/getting-started.md)** walks you through setup with screenshots, connecting your phone, installing a Host on another machine and updating iori.

## Supported CLIs

These six CLIs have been tested with iori. Where **Auto-detect** is **Yes**, you can also resume conversations started outside iori from the conversation list.

| CLI             | Notifications                | Usage                                            | Settings             | Auto-detect |
| --------------- | ---------------------------- | ------------------------------------------------ | -------------------- | ----------- |
| Claude Code     | Status, approvals, questions | Quota, credits                                   | Model, effort, speed | Yes         |
| Codex           | Status, approvals, questions | Quota, credits, rate limit resets                | Model, effort, speed | Yes         |
| Pi              | Status                       | Uses provider’s quota (Codex, OpenCode Go, etc.) | Model, effort        | Yes         |
| OpenCode        | Status, approvals, questions | OpenCode Go                                      | Model, effort (V2)   | Yes         |
| Antigravity CLI | Status, questions            | Quota, credits                                   | Model, effort        | No          |
| Grok Build      | Status, approvals            | Quota                                            | Model, effort        | Yes         |

Add other CLIs in **AI Agents → Add CLI** using a [JSON definition](guides/cli-definitions.md). Review the definition first. It can run commands and scripts as your user on the Host and install CLI hooks.

## More development tools

On a PC, use **split panes** to follow several Agents side by side or stack their conversations vertically. While you chat with an Agent, use the next pane to read code in Files, review a diff in Git, or track the Team’s progress on the Board. In iori Client, right-click a Files tab, an individual file tab, or a Git tab and choose `Move into New Window`.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/workspace-split-light.png">
  <img src="docs/images/workspace-split-dark.png" alt="A conversation with Claude Code on the left, the file tree and code for the dark mode toggle in Files at the top right, and the Team’s progress on the Board at the bottom right">
</picture>

- **Files** shows Git badges in the file tree and pauses autosave when external changes conflict with unsaved edits. Select **Show diff** to compare the two before reloading or overwriting the file. Open `README.md:10-20` from the terminal to highlight the relevant blocks in rendered Markdown. Download a folder as a ZIP file.
- **External editors.** The Client opens files, folders, or specific lines locally or on a remote Host over SSH in VS Code and its variants or Zed, with additional local support for Sublime Text and JetBrains IDEs. This feature is unavailable on mobile and in the WebUI.
- **Snippets and Quick Open.** Save frequently used prompts and commands, then search them across connected Hosts with `Ctrl+Shift+E` or the mobile key bar. Fill in placeholders like `{{name}}` each time you use a snippet. Keep secrets out of snippets because they’re stored on the Host. Press `Ctrl+Shift+K` to jump to a worktree, terminal, or PR across Hosts. Start typing to find Records, Automations, Teams, AI Agents, and Settings by Host, or Issues by repository.
- **Ports and commands.** Each worktree gets 10 consecutive ports, with the first port in the `IORI_PORT` environment variable. Opening a remote `localhost` link in iori Client forwards the port automatically. Save commands to run again or set commands to run after worktree creation and before removal.
- **Automations** start a CLI or Team on a schedule or via a LAN or VPN webhook. For **Once**, choose a future date and time. After it runs, you can edit its name or instructions while it stays disabled. After **Run now**, you can open the new conversation directly. When you enable the issue trigger in a Git repository, it runs when the account linked to the Host applies the specified label to an open issue.

## Guides

[Getting started](guides/getting-started.md) · [Remote access](guides/remote-access.md) · [Self-hosted WebUI](guides/self-hosted-webui.md) · [WSL](guides/wsl.md) · [Adding CLI definitions](guides/cli-definitions.md) · [OpenCode Go usage](guides/opencode-usage.md)

<details>
<summary>Build from source</summary>

Install Node.js 24, pnpm 11, the Rust toolchain in [rust-toolchain.toml](rust-toolchain.toml), and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.

```sh
pnpm install --frozen-lockfile
pnpm --filter @iori/host build:native
pnpm --filter @iori/host dev     # Start the Host
pnpm --filter @iori/host invite  # Create an invitation in another terminal
pnpm tauri dev                   # Start the Client
```

See [DEVELOPMENT.md](DEVELOPMENT.md) for details (in Japanese).

</details>

## About this project

I develop iori in my spare time and release it under the [MIT License](LICENSE). Please report bugs and feature requests in [GitHub Issues](https://github.com/ioriapp/iori/issues). I can’t promise support or a reply, and I’m not accepting pull requests at the moment. To report a vulnerability, see [SECURITY.md](SECURITY.md).
