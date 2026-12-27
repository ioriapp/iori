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

On the start screen, choose the CLI you signed in to. If you’ve set up a Team, you can also select it here. If a file or conversation is already open, choose **+** (**New tab**) next to the tabs to open the start screen.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="../docs/images/getting-started-start-light.png">
  <img src="../docs/images/getting-started-start-dark.png" alt="The project start screen where you choose a CLI or Team">
</picture>

When the CLI appears in the terminal, type a request such as “How do I run this project?” and press Enter.

## Connect to the same Host from Android or iPhone

### 1. Start the WebUI and register your phone

Follow the [self-hosted WebUI guide](self-hosted-webui.md) to run `iori-web` on the Host PC or a server that can reach it. [Tailscale Serve](self-hosted-webui.md#1-set-up-https-with-tailscale-serve) provides HTTPS without a custom domain or manual reverse proxy setup. Limit access to a trusted LAN or VPN. Never expose the WebUI directly to the internet.

To use the WebUI as a progressive web app (PWA) on iPhone, open it in Safari, choose **Share → Add to Home Screen**, turn on **Open as Web App** and tap **Add**.

Open the WebUI from your home screen or browser and register it using the invitation code from `iori-web`.

We no longer distribute APKs. If you use the Android app, see [how to switch](self-hosted-webui.md#switch-from-the-android-app).

### 2. Allow connections on the PC

Skip to the next step if the standalone `iori-web` executable runs on the Host PC. If it connects from a different machine or a Docker container, open **Settings** in the desktop app, select the Host and open **Connection**.

- **Windows** — If connections are already allowed, continue to the next step. Otherwise, choose **Allow connections from other devices** and approve the User Account Control (UAC) prompt. Windows Firewall will allow incoming connections to iori Host on all network profiles.
- **Linux and macOS** — If you use a firewall, allow incoming UDP traffic on the port shown.

### 3. Display the invitation QR code on the PC

In the desktop app’s **Settings**, open **Devices** for the same Host and choose **Invite a new device**. Invitations expire and work only once. Keep both the QR code and the invitation code private.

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

1. In the desktop app, choose **Set up iori Host**. If you already have a Host, first choose **Add iori Host** in **Settings**.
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

1. In the desktop app on your local PC, choose **Connect with an invitation**. If you already use another Host, find this option under **Settings → Add iori Host**.
2. Paste the code and choose **Continue**.
3. Check the destination and choose **Register**.

Once connected, sign in to the CLI on the remote machine and [open the project](#3-sign-in-to-your-cli-and-open-a-project) on that Host from your local app.

## Update the app and Host

1. Update the app in **Settings → This device → General**. To include pre-releases, first enable **Receive development versions**.
2. In **Settings**, open **Version** for each Host and choose **Update iori Host** to match the app’s version.

After updating iori on macOS, you may need to [grant keychain access again](https://support.apple.com/guide/keychain-access/kyca1331/mac). Check that the request is from the updated iori app and enter your login keychain password to allow access.

Work continues during Host updates when the Terminal daemon that runs your CLI is compatible. If replacing the daemon would interrupt your work, the app asks you to confirm before stopping it. If you update using the installation commands above, the installer displays a warning and proceeds without waiting for confirmation.
