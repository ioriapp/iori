# Getting started with iori

[日本語](getting-started.ja.md) · [README](../README.md)

The screenshots show the English interface. You can switch to Japanese in the app settings.

If you work on one PC, you only need the first section. If your project lives on a different machine, skip to [Install the Host on another machine](#install-the-host-on-another-machine).

## Get started on one PC

### 1. Install and launch the desktop app

Install the desktop app (iori Client) on the PC you’ll use to interact with your project.

- **Windows (x64)** — Run the [installer (.exe)](https://github.com/ioriapp/iori/releases/latest/download/iori-setup-windows-x64.exe). SmartScreen may warn you because the installer is unsigned. Check where you downloaded it from before proceeding.
- **macOS (Apple Silicon)** — Open the [disk image (.dmg)](https://github.com/ioriapp/iori/releases/latest/download/iori-macos-arm64.dmg), copy iori to Applications (`/Applications`) and open it from there. iori has no Apple Developer ID signature or notarization, so macOS may be unable to verify the developer on first launch. Choose [System Settings → Privacy & Security → Open Anyway](https://support.apple.com/102445) only after verifying that the app came from the official release and hasn’t been tampered with.

  After those checks, you can also run this command in Terminal on your Mac and reopen iori instead of choosing **Open Anyway**. If macOS detects malware or warns that the app is damaged, do not use either method.

  ```sh
  xattr -rd com.apple.quarantine /Applications/iori.app
  ```

  This command only removes the quarantine attribute set at download. It does not sign or notarize the app or verify its safety.

- **Linux (x64, Ubuntu 22.04 or Debian 12 and later)** — The app needs an OS keyring (Secret Service) to store its private key. Choose one of the following downloads and run the corresponding commands in your download directory.
  - For the [Debian package](https://github.com/ioriapp/iori/releases/latest/download/iori-linux-x64.deb), run `sudo apt install ./iori-linux-x64.deb`.
  - For the [AppImage](https://github.com/ioriapp/iori/releases/latest/download/iori-linux-x64.AppImage), run `chmod +x iori-linux-x64.AppImage` to make it executable, then `./iori-linux-x64.AppImage` to launch it.

### 2. Set up iori Host on the same PC

1. Launch the desktop app and choose **Set up iori Host**. The Host works with your project files and runs command-line tools (CLIs) such as Claude Code and Codex.
2. Check **This device’s name** and select **This PC** (**This Mac** on macOS) under **Destination**. On Windows, you can clear **Allow connections from other devices** if you plan to work only on this PC.
3. Choose **Install**. If you’re allowing connections from other devices on Windows, approve the User Account Control prompt.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="../docs/images/getting-started-setup-light.png">
  <img src="../docs/images/getting-started-setup-dark.png" alt="The initial Connect to a Host screen with Set up iori Host and Connect with an invitation buttons">
</picture>

Once installation finishes, the desktop app connects to the Host on the same PC automatically. You don’t need an invitation code. If the Host is already installed, choose **Register with this iori Host** to connect.

### 3. Sign in to your CLI and open a project

1. Install [your preferred CLI](../README.md#supported-clis) on the same PC. Launch it in your usual shell and make sure you’re signed in and can use it.
2. In the iori sidebar, choose **Add folder**.
3. Select your project from **Recent folders**. If it isn’t listed, open **Browse**, enter the project path in **Folder path**, and choose **Add**.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="../docs/images/getting-started-folder-light.png">
  <img src="../docs/images/getting-started-folder-dark.png" alt="The Add folder dialog with Recent folders and Browse tabs">
</picture>

### 4. Choose a CLI and send your first request

On the start screen, choose the CLI you signed in to. Choose an existing Team here, or select **Edit** next to **Teams** to create one. If a file or conversation is already open, choose **+** (**New tab**) next to the tabs to open the start screen.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="../docs/images/getting-started-start-light.png">
  <img src="../docs/images/getting-started-start-dark.png" alt="The project start screen where you choose a CLI or Team">
</picture>

When the CLI appears in the terminal, type a request such as “How do I run this project?” and press Enter.

To work in a separate folder for each task in a Git repository, select **+** next to the repository name. The dialog opens in the center of the screen on a PC and fills the screen on a phone. Choose a CLI or Team. If you fill in **First instruction (optional)**, iori sends it when the CLI starts.

- **Start in a new worktree.** Review the name and base branch, then select **Create worktree**. On a PC, the settings are on the right.
- **Use the main worktree.** Check the branch and path shown under **Here (without a worktree)**, then select that button.

If you change the name, instruction, or setup command and close the dialog before creating the worktree, choose **Keep editing** to return to your input or **Discard** to close without saving it.

### 5. Review project changes

Open **Files** from **Start** or the **+** button next to the tabs. You can type directly into an empty Markdown file. If an agent changes a file while you have unsaved edits, select **Show diff** to compare your edits with the file on the Host. **Reload** discards your edits. **Overwrite** replaces the file on the Host with your copy.

In a Git repository, you can also do the following.

- Open **Git** to review and commit changes. Choose **Publish branch** if there’s no upstream branch, or **push** with the number of unpushed commits. If **Create PR** appears after the push, you can create a pull request from there.
- If the repository is linked to GitHub, Forgejo, or Gitea, open **Issues** and search by title or number (for example, `#123`). If more issues are available, select **Load more** to search the next page. Choose **Start with this Issue** to check the issue number and title as you create a worktree.

## Read task history

When you work with a Team, there are two ways to open **Task history**.

- **Board.** Open Board below the Orchestrator’s conversation. Under **Agents**, select any row to open the task history, whether the Agent is running, finished, stopped, or waiting. If a **Terminal** button appears at the right end of the row, select it to open that Agent’s Terminal. It opens in read-only mode after the Agent exits or stops.
- **Records.** Open Records on the Host, select a candidate for a role, then select a task row. You can still get here after closing the conversation.

On a wide screen, the list on the left starts with the oldest message. The first delegation opens on the right. On a narrow screen or phone, select a message from the list. Use **Previous** and **Next** to move between messages. If a document has headings, use **Headings** to jump to a section. Select an attachment to open it. You can zoom in and out on attached images. Choose **Back to message** to return to your place.

On a PC, iori remembers whether you expanded the dialog on that device. **Open in a separate window** opens a new window in the desktop app and switches to full screen in the WebUI. Choose **Return to main window** to go back.

<details>
<summary>Attach files and read earlier messages from a Team CLI</summary>

The Orchestrator can add `--attach PATH` to `iori delegate` or `iori send`. Child Agents can do the same with `iori ask` or `iori report`. For example, `iori report --file summary.md --attach tests.log --attach-title Tests` attaches a log to a report. Repeat `--attach` for more files. Use regular files inside the working directory. Symbolic links and Windows junctions are blocked.

For the Orchestrator, `iori read CHILD_ID` shows the child’s latest message, its attachments, unanswered questions, and suggested commands. Add `--list` for the index or `--after ID` for newer messages. Use `--message ID` or `--attachment ID` for one item and add `--lines 20-70` for lines 20 through 70. For binary attachments such as images, `--attachment ID` returns the metadata and a readable copy path inside the session directory. Use `--all` or `--json` alone for the previous full history format, or `--latest --json` for the latest message as JSON.

Child Agents omit `CHILD_ID`. After a handoff, the new Agent can read earlier messages and attachments from its predecessors on that task. Other tasks and the Orchestrator’s notes stay private.

</details>

## Open settings

The gear in the lower left always opens **This device → General** in the desktop app or **This browser → Display** in a desktop browser, even when an update is available. Use the tabs at the top to choose what to configure.

- **This device** (**This browser** in the WebUI) contains display and notification settings.
- Under **Host** or **Workspace**, select an item on the left to see its details on the right. Selecting another Host in settings leaves your current work in place. On long pages, use **Table of Contents** to jump to a section.
- **Mobile and WebUI** lets you set up the WebUI. In the WebUI, the last tab is **Browsers**, where you can invite browsers or revoke registrations.

On a phone, open settings at the bottom of the work list to see **This browser**. Select an item in a tab to open its details. The **Browsers** tab opens its controls directly.

You can save each section separately. If you leave with unsaved changes in several sections, choose **Save all**, **Don't save** or **Cancel**.

### Manage task messages and attachments

Open **Settings → Host**, select your Host, then go to **Storage**. You can copy the storage path and see how much space is **Reclaimable**, **Protected**, or **Excluded**.

Set **Retention period** to **30 days**, **90 days (default)**, or **Never delete automatically**. The period starts **when you close the Orchestrator’s conversation**, even for tasks without a decision. The Host protects the files if you only remove the worktree or if it cannot tell whether you closed the conversation. Shortening the period or turning automatic deletion back on affects existing closed conversations. If anything would be deleted immediately, you can review the counts and size before confirming.

To delete files manually, select **Delete now…**. If automatic deletion is off, first choose the **Deletion period**. Earlier revision requests are protected from automatic deletion. To include them in a manual deletion, check **Also delete earlier revision request messages**.

**Deletion cannot be undone.** The Host keeps decisions and reasons, input from the Orchestrator to child Terminals, statistics, and child Agents’ final screens. Text from a deleted message may still appear in a saved screen.

## Connect to the same Host from Android or iPhone

### 1. Start the WebUI and register your phone

Limit WebUI access to a trusted LAN or VPN. Never expose it directly to the internet.

For Linux ARM64 or Docker, replace step 1 with the manual steps to [set up HTTPS](self-hosted-webui.md#1-set-up-https-with-tailscale-serve), [start the WebUI with Docker Compose](self-hosted-webui.md#docker-compose) and [issue a browser invitation](self-hosted-webui.md#register-your-first-browser).

1. In the Windows, Linux or macOS desktop app, open **Settings → Mobile and WebUI** to [set up the WebUI](self-hosted-webui.md#set-up-the-webui-in-the-desktop-app).
   - **To use this computer**, choose **This PC** (**This Mac** on macOS).
   - **To keep working with your laptop closed**, first [install the Host on an always-on Linux x64 server](#install-over-ssh-from-the-desktop-app). Choose **Remote Linux server (SSH)** and specify that same server. Your phone can control the Host on the server even while your laptop sleeps. A Host on the sleeping laptop will be inaccessible.

   Check the box to add the Host on the machine running the WebUI and select **Install and invite**. **Every registered browser can control this Host.**

2. Use your phone’s camera to scan the invitation QR code once. Open the invitation link in Safari on iPhone or Chrome on Android. Enter a **Device name** and tap **Register**.
3. To use iori as an app, [add it to your home screen](self-hosted-webui.md#add-the-webui-to-your-home-screen) after registering. For push notifications on iPhone, choose **Share → Add to Home Screen** in Safari, turn on **Open as Web App** if shown and tap **Add**. Open iori from the Home Screen and [enable push notifications](self-hosted-webui.md#push-notifications).

**If you’ve added the Host, skip sections 2–4 below.** On your phone, select the Host and project you were working on and open the same conversation.

We no longer distribute APKs. If you use the Android app, see [how to switch](self-hosted-webui.md#switch-from-the-android-app).

### 2. Allow connections on the PC

Follow the remaining steps only if you need to add a Host separately, for example when the Host and WebUI run on different machines.

Skip to the next step if the standalone `iori-web` executable runs on the Host PC. If it connects from a different machine or a Docker container, open **Settings → Host** in the desktop app, select the Host and open **Connection**.

- **Windows** — If connections are already allowed, continue to the next step. Otherwise, choose **Allow connections from other devices** and approve the User Account Control (UAC) prompt. Windows Firewall will allow incoming connections to iori Host on all network profiles.
- **Linux and macOS** — If you use a firewall, allow incoming UDP traffic on the port shown.

### 3. Display the invitation QR code on the PC

In the desktop app, select the same Host under **Settings → Host**, open **Devices** and choose **Invite a new device**. This invitation adds the Host to the WebUI. It expires and works only once. Keep both the QR code and the invitation code private.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="../docs/images/getting-started-invite-light.png">
  <img src="../docs/images/getting-started-invite-dark.png" alt="An invitation QR code and invitation code in Devices settings on the PC">
</picture>

### 4. Add the Host to the WebUI

1. In the WebUI on your phone, choose **Scan QR code** and scan the Host invitation on your PC. To connect without a camera, paste the Host invitation code and choose **Continue**.
2. Check the destination, enter an **iori-web device name** and choose **Register**. **Every browser registered with this WebUI can control the Host.**
3. Select the project you opened on your PC from the list on your phone and open the same conversation.

You can also set up [remote access](remote-access.md) and [push notifications](self-hosted-webui.md#push-notifications).

## Install the Host on another machine

Install the Host where your project and CLI live. Use the desktop app to install over SSH or run an installation command on the remote machine.

### Install over SSH from the desktop app

You’ll need OpenSSH access from your PC to a Windows or Linux machine (x64). On a Windows destination, the SSH user must be an administrator.

1. In the desktop app, choose **Set up iori Host**. If you already have a Host, first choose **Settings → Host → Add iori Host**.
2. Under **Destination**, choose **Another machine (SSH)**. Select a destination from `~/.ssh/config` or enter an address such as `user@host` and choose **Use this SSH destination**.
3. On your first connection, verify that the host key fingerprint matches the destination’s fingerprint. Follow the prompts to authenticate and choose **Install**.
4. If prompted to sign in to Windows, sign in on the remote PC with the account you used for SSH, then choose **Register with this iori Host** on your local PC.

If you don’t have administrator privileges on Windows, set up the Host directly on the remote PC and ask an administrator to allow connections from other devices. Display an invitation code on that PC, then choose **Connect with an invitation** on your local PC.

### Install from the command line

Run the command for your platform on the remote machine as the user who will run the CLI.

**Linux and macOS (Apple Silicon)**

The macOS command requires OpenSSL 3. You can also install locally using **This Mac** in the desktop app. The SSH installer does not support Mac destinations.

```sh
curl -fsSL https://github.com/ioriapp/iori/releases/latest/download/install.sh | sh
```

**Windows (PowerShell)**

```powershell
irm https://github.com/ioriapp/iori/releases/latest/download/install.ps1 | iex
```

On Windows, this command leaves the firewall settings unchanged. On the PC where you installed the Host, open the desktop app and choose **Register with this iori Host**. Then [allow connections](#2-allow-connections-on-the-pc) before connecting from another device.

The installer displays a QR code and an invitation code after the first installation. To issue another invitation later, run `iori-host invite` on the remote machine.

1. In the desktop app on your local PC, choose **Connect with an invitation**. If you already use another Host, find this option under **Settings → Host → Add iori Host**.
2. Paste the code and choose **Continue**.
3. Check the destination and choose **Register**.

Once connected, sign in to the CLI on the remote machine and [open the project](#3-sign-in-to-your-cli-and-open-a-project) on that Host from your local app.

## Update the app and Host

- **To update the app**, open **Settings → This device → General**. To include pre-releases, first enable **Receive development versions**. Select **Also update connected iori Hosts** to bring connected Hosts up to the new version after the app updates.
- **To update Hosts only**, open **Settings → Host**, select **Update all** above the list, review the connected Hosts and choose **Update** to match the app’s current version. For a single Host, select it and choose **Update iori Host** under **Version**. When an update is available, the gear on that Host’s row opens **Version** directly.

After updating iori on macOS, you may need to [grant keychain access again](https://support.apple.com/guide/keychain-access/kyca1331/mac). Check that the request is from the updated iori app and enter your login keychain password to allow access.

Work continues during Host updates when the Terminal daemon that runs your CLI is compatible. If a Host needs to stop work, review the affected tasks and choose **Stop and update**. If several Hosts are waiting for confirmation, you can choose **Stop all and update**. Other Hosts continue updating while you decide. If you update using the installation commands above, the installer displays a warning and proceeds without waiting for confirmation.
