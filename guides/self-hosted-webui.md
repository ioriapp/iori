# Self-hosted WebUI

[日本語](self-hosted-webui.ja.md)

Use iori Host from a browser on your PC, Android device or iPhone. You can also add the WebUI to your home screen as a progressive web app (PWA).

First, install iori Host using the [desktop app](getting-started.md#2-set-up-iori-host-on-the-same-pc) or the [command line](getting-started.md#install-from-the-command-line). Run the WebUI server, `iori-web`, on the same PC as your Host or on a server that can reach your Hosts. Browsers can connect only while `iori-web` is running.

**To use the desktop app on Windows, Linux or macOS**, open **Settings → This device → Mobile and WebUI**. Follow the instructions to install the WebUI and register your browser. You can add the Host on this PC during installation. Use the same settings to start, stop or update the WebUI and manage browsers.

**For manual setup**, start with step 1 below. On a Mac with Apple Silicon, you can also use the standalone executable or Docker.

You can register multiple Hosts and browsers with one `iori-web`. **Every registered browser can control all those Hosts.**

> **Keep the WebUI on a trusted private network** such as your home LAN or a VPN like Tailscale. Never expose it directly to the internet.
>
> **Protect the data directory.** Anyone who can read it can control every registered Host. On a shared machine, restrict access to the account running `iori-web`. This also applies to the Docker volume mounted at `/data`.

## Switch from the Android app

We no longer distribute APKs. Work running on the Host continues. The app’s registration, drafts and notification settings do not transfer to the WebUI. Copy any drafts you need first.

1. Start `iori-web` and register your phone’s browser as described below.
2. If the Host is new to this WebUI, issue a fresh Host invitation and add it. Check that you can open the same conversation.
3. Enable [push notifications](#push-notifications) if you want them. Once you’ve stopped using the Android app, revoke only its registration under **Devices** on the Host.

## 1. Set up HTTPS with Tailscale Serve

**We recommend [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) because it provides HTTPS without a custom domain or manual reverse proxy setup.** The [free plan](https://tailscale.com/pricing?plan=personal) covers personal, non-commercial use. If you have your own domain, see the [reverse proxy examples](#nginx-proxy-manager-caddy-or-nginx).

1. Install [Tailscale](https://tailscale.com/download) on the server that will run `iori-web` and on your phone. Connect both devices to the same Tailscale network (tailnet). Use Tailscale 1.52 or later on the server. For Docker, run Tailscale on the machine running Docker.
2. Enable **MagicDNS** and **HTTPS Certificates** in the [DNS settings](https://tailscale.com/docs/how-to/set-up-https-certificates) of the Tailscale admin console. When Tailscale issues a certificate, public Certificate Transparency logs record the `.ts.net` domain name, including the machine name. Knowing the URL doesn’t grant access from outside the tailnet, but keep sensitive information out of the machine name.
3. Run `tailscale serve status` on the server to check existing forwarding rules. If HTTPS port 443 and local port 8787 for `iori-web` are both free, start forwarding with this command.

   ```sh
   tailscale serve --bg 8787
   ```

   If port 443 is taken, preserve the existing configuration by choosing a free port, for example `tailscale serve --bg --https=8443 8787`. If port 8787 is taken, replace the final `8787` with a free port such as `8793` and use that port when configuring `iori-web`.

4. If prompted to enable HTTPS on first use, open the link and approve the request. If the WebUI URL doesn’t appear after approval, run the start command again.
5. Copy the URL under `Available within your tailnet`, for example `https://my-pc.example.ts.net`. Run `tailscale serve status` and check that the URL shows `tailnet only` and that `/` forwards to the local port you chose (`http://127.0.0.1:8787` by default).

**If you see `Funnel on` for that URL, do not start the WebUI.** Avoid `tailscale funnel` because it exposes the service to the public internet.

With `--bg`, Tailscale runs forwarding in the background and resumes it after a reboot or reconnection. You still need to start `iori-web` separately in the next section and keep it running.

<details>
<summary>Platform settings and how to stop forwarding</summary>

- **Linux** — If you lack permission, use `sudo` or [set a Tailscale operator](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission).
- **Windows** — To keep Tailscale running after you sign out, enable [Run unattended](https://tailscale.com/docs/how-to/run-unattended).
- **macOS** — If you installed Tailscale from the App Store, enable [CLI integration](https://tailscale.com/docs/reference/tailscale-cli) or use `/Applications/Tailscale.app/Contents/MacOS/Tailscale` in place of `tailscale`.

To remove just the WebUI forwarding rule later, run this command on the server. Replace `443` with `8443` if you used that HTTPS port.

```sh
tailscale serve --https=443 --set-path=/ off
```

</details>

## 2. Install and start iori-web

Replace `https://my-pc.example.ts.net` in the examples below with the URL printed by Tailscale Serve. Set `--public-url` to the address you’ll open in the browser, including any non-default port such as `:8443`. A trailing `/` is optional. Omit any path, query (`?`) or fragment (`#`).

Choose one method. Run `config set` before starting the server. To change the settings later, stop `iori-web` first.

### Standalone executable (no Docker required)

Download the file for your operating system from [GitHub Releases](https://github.com/ioriapp/iori/releases).

- Windows (x64) — `iori-web-windows-x64.zip`
- Linux (x64) — `iori-web-linux-x64.tar.gz`
- macOS (Apple Silicon) — `iori-web-macos-arm64.tar.gz`

Extract the file and run the commands from the extracted directory. In Windows PowerShell, use `.\iori-web.exe` in place of `./iori-web`.

If you changed the local port for Tailscale Serve, replace `8787` in `--listen` with that port. If your own reverse proxy runs on another machine or in a container, replace `127.0.0.1` in `--listen` with the server's LAN IP address and allow connections only from the proxy.

```sh
./iori-web config set --public-url https://my-pc.example.ts.net --listen 127.0.0.1:8787
./iori-web serve
```

Keep `serve` running. The default data directory is `~/.local/share/iori-web` on Linux, `~/Library/Application Support/iori-web` on macOS and `%LOCALAPPDATA%\iori-web` on Windows. On Linux and macOS, setting `XDG_DATA_HOME` changes the default to `$XDG_DATA_HOME/iori-web`. If you specify `--data-dir`, use the same directory for every command.

### Docker Compose

The official image supports `linux/amd64` and `linux/arm64`. Use `latest` as shown below for the stable release. To try a pre-release, replace `latest` with the exact tag (`vX.Y.Z`) from [GitHub Releases](https://github.com/ioriapp/iori/releases).

The example makes `127.0.0.1:8787` accessible only on the Docker host (the machine running Docker). Adjust `ports:` if needed.

- **If port 8787 is in use**, change **only the left port number** (the host port). For example, with `"127.0.0.1:8793:8787"`, point the proxy at `127.0.0.1:8793`. The corresponding Tailscale Serve command is `tailscale serve --bg 8793`. Keep the right port number and the container's `--listen 0.0.0.0:8787` unchanged.
- **If your proxy runs on another machine or in a separate container**, you can use `"0.0.0.0:8793:8787"`. Since `0.0.0.0` accepts connections on all IPv4 interfaces of the Docker host, restrict access to the [published port](https://docs.docker.com/engine/network/port-publishing/) to the proxy alone.

1. Save the following as `compose.yaml`.

   ```yaml
   services:
     web:
       image: ghcr.io/ioriapp/iori-web:latest
       container_name: iori-webui
       restart: unless-stopped
       ports:
         - "127.0.0.1:8787:8787"
       volumes:
         - web-data:/data

   volumes:
     web-data: {}
   ```

2. In the directory containing `compose.yaml`, save the configuration. Replace `https://my-pc.example.ts.net` with the URL you open in your browser.

   ```sh
   docker compose run --rm web config set --public-url https://my-pc.example.ts.net --listen 0.0.0.0:8787
   ```

3. Start `iori-web` from the same directory.

   ```sh
   docker compose up -d
   ```

Keep the `/data` volume across updates to retain your settings, keys and registrations. The container runs as a non-root user (`10001:10001`). If you mount a directory from the host, give it the same owner and group and set its permissions to `0700`.

<details>
<summary>Building from source</summary>

With Node.js 24 and pnpm 11 installed, run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm --filter @iori/client build:web
docker build -f apps/web/Dockerfile -t iori-web:local .
```

Use `image: iori-web:local` in step 1 above, then follow steps 2 and 3 to configure and start the service.

</details>

## 3. Register your browser

### Add the WebUI to your home screen

To use the WebUI as an app, open the HTTPS URL you set with `--public-url` before registering your browser.

- **iPhone** — In [Safari, choose Share → Add to Home Screen](https://support.apple.com/guide/iphone/iphea86e5236/ios), turn on **Open as Web App** and tap **Add**.
- **Android** — In Chrome, choose **Add to Home screen** from the menu and follow the prompts.

Open the WebUI from its home screen icon. If you already registered in Safari or another browser and the home screen app asks you to register again, [invite it as another browser](#register-another-browser).

### Register your first browser

**You can register your phone as your first device without using a PC browser.** Run one of these commands on the server.

- **Standalone** — Run `./iori-web invite` in another terminal as the same user.
- **Docker** — On the server, run `docker exec iori-webui iori-web invite` to issue the invitation from the **running container** (`iori-webui` above). A separate container cannot issue the invitation.

The command displays an invitation code, a link and a QR code. All three represent the same invitation, which works once and expires after 10 minutes. Keep them private.

1. Open the WebUI from the home screen or visit the URL you set with `--public-url` in a browser. Enter the **browser invitation code** in **Invitation**. In a regular browser, you can also open the invitation link in that browser or scan the QR code with your phone’s camera and open the link.
2. On **Register this browser**, enter a **Device name** to identify the browser, then select **Register**.

## 4. Add a Host

Use a separate invitation issued by the Host for this step. **Every browser registered with this WebUI can control the Host you add.**

1. On the Host, run `iori-host invite` or select **Devices → Invite a new device** in a registered iori Client.
2. Paste the Host invitation into **Connect to a Host** in the WebUI and select **Continue**. In a supported browser, you can also select **Scan QR code** to use your camera. This requires HTTPS on a typical LAN, with an exception for `localhost` on the same PC.
3. Check the Host and address. In **iori-web device name**, enter a name for the WebUI server and select **Register**. The Host's device list shows this name for all registered browsers.

If you see **This Host is already registered**, select **Open this Host** (or **Close** if it’s already open). You don’t need to register again. To change the address or name, expand **Update address or device name**, review the details and select **Update registration**.

To add another Host, select **Settings → Host → Add iori Host**. Each Host needs to be added only once.

## Manage browsers

### Register another browser

1. In a registered browser, open **Settings → This device → Browsers** and select **Invite a new browser**.
2. Scan the QR code with the new phone's camera or open the invitation link in the new browser. Enter a **Device name** and select **Register**. You don't need to add your Hosts again.

To disconnect an individual browser, select **Revoke registration** in **Browsers**. Revoking `iori-web` on a Host disconnects all browsers from that Host.

### If you lose access to all registered browsers

If you used the desktop app, open **Mobile and WebUI**, revoke the registrations for browsers you can no longer access and select **Invite a new browser**.

For a manual installation, use the same account and data directory on the server as the running `iori-web`. For a standalone installation, run these commands from the extracted directory. For Docker, replace `./iori-web` in each command with `docker exec iori-webui iori-web`.

1. Run `./iori-web browsers list` to see registered browsers and their IDs.
2. For each browser on a lost device, run `./iori-web browsers revoke <BROWSER_ID>`, replacing `<BROWSER_ID>` with the corresponding ID.
3. Once you’ve revoked the last registration, or if none remain, run `./iori-web invite` to issue a new invitation and follow the steps for your first browser.

## Push notifications

Use a browser that supports Web Push. You need HTTPS on a typical LAN, with an exception for `localhost` on the same PC.

1. On each device, open **Settings → This device → Notifications** in the browser where you want notifications.
2. Turn on **Receive push notifications in this browser** (off by default) and allow notifications when prompted.
3. Choose which notifications to receive for Attention, completion and failure, and repeated output (experimental).

While a conversation or team is in the foreground in that browser, iori suppresses push notifications for it. iori sends time-sensitive requests for approval or answers at high priority. Tap a notification to open the conversation or team.

On iOS and iPadOS 16.4 or later, [Web Push requires a Home Screen web app](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). Add the site to the Home Screen in Safari and open it from there.

Depending on your browser, notifications travel through servers operated by Apple, Google or another provider. The content is encrypted end to end between `iori-web` and your browser. Notifications can show part of a conversation, including on your lock screen.

## WebUI limitations

- **Port forwarding** — `localhost` can refer to different machines in your browser and on the server. The WebUI cannot forward Host ports. For port forwarding, use iori Client on a PC.

  If your Host supports Web Preview, you can interact with a page without forwarding a port. Select a `localhost` link in Terminal to open a Web Preview tab. Web Preview is off by default on each Host. The first time you use it, select **Enable and open** or **Install and open**. The page runs in a browser on the Host.

  Tab sharing is off by default. Select **… → Share with Agent…**, choose a running Agent in the same worktree, select **View only** or **View and control**, then select **Share**. **With either permission, screen contents and values you enter may reach the Agent’s AI provider.** With **View and control**, the Agent can interact with the page using your signed-in account.

  Sharing ends after 15 minutes and continues if you disconnect. Select **Stop sharing** to end it immediately. Your first click, tap or keystroke on the page also stops sharing. The page receives your next action.

- **Files** — In a desktop browser, **Open in a new tab** leaves the original Files view open. The desktop app opens a separate window. The WebUI cannot launch external editors.

- **Host installation over SSH** — Use iori Client on a PC. The WebUI does not handle SSH credentials.

## Update iori-web

- **Desktop app** — Go to **Settings → This device → Mobile and WebUI** and select **Update**.
- **Standalone** — Stop `iori-web`, replace the executable and run `./iori-web serve` with the same data directory.
- **Docker Compose** — Keep the same `/data` volume and run `docker compose pull && docker compose up -d` in the directory containing `compose.yaml`. If you pinned a tag, change it to the desired version first.

If the page reports a version mismatch with `iori-web` after an update, copy any unsaved drafts before selecting **Reload page**.

## Nginx Proxy Manager, Caddy or nginx

If you use your own domain and reverse proxy, set up HTTPS here in place of step 1, then use that URL for `--public-url` in step 2. Since `iori-web` accepts only HTTP, configure your proxy to accept HTTPS and forward requests over HTTP.

Use a certificate your browser trusts. Point your private DNS name at the reverse proxy and restrict access to your LAN or VPN. Replace the example domain, upstream address and certificate paths below with your own.

`iori-web` ignores `X-Forwarded-*`. It requires a single `Host` header matching the hostname and any non-default port in `--public-url` exactly. Preserve that header and allow WebSocket upgrades on `/ws`.

### Nginx Proxy Manager (NPM)

Select **Hosts → Proxy Hosts → Add Proxy Host**.

1. On the **Details** tab, set the following fields.
   - **Domain Names** — Enter the domain you open in your browser, such as `iori.example.com`.
   - **Scheme** — Select **`http`**.
   - **Forward Hostname / IP** — Enter the hostname or IP address of the machine running `iori-web`. If NPM runs in a separate container, `127.0.0.1` points to NPM itself. Use a server address that NPM can reach.
   - **Forward Port** — Enter the left port number under `ports:` in `compose.yaml`. Use `8787` for the example above or `8793` for `"0.0.0.0:8793:8787"`. For the standalone executable, use the port in `--listen`.
   - **Websockets Support** — Turn this **on**.
2. On the **SSL** tab, select your certificate and turn on **Force SSL**.
3. On the **Advanced** tab, leave **Custom Nginx Configuration** blank. **Never paste the nginx `server { ... }` block below into this field.** Add the single line `client_max_body_size 2m;` only if large uploads fail with HTTP 413.
4. Select **Save**.

### Caddy

[Caddy's reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) forwards `Host` unchanged to this HTTP backend and handles WebSocket upgrades automatically. Add this site to your `Caddyfile`.

```caddyfile
iori.example.com {
    tls /etc/ssl/iori/fullchain.pem /etc/ssl/iori/privkey.pem
    reverse_proxy 127.0.0.1:8787
}
```

### nginx

Add this server to the `http` block. Set the [WebSocket headers](https://nginx.org/en/docs/http/websocket.html) explicitly for `/ws`. Raising [`client_max_body_size`](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size) to `2m` allows nginx to accept each chunk of a file upload.

```nginx
server {
    listen 443 ssl;
    server_name iori.example.com;
    ssl_certificate /etc/ssl/iori/fullchain.pem;
    ssl_certificate_key /etc/ssl/iori/privkey.pem;
    client_max_body_size 2m;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $http_host;
    }

    location = /ws {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

## HTTP on a LAN

Plain HTTP requires an explicit `--public-url http://...`. Traffic is unencrypted and can be intercepted. Browsers restrict PWA installation, push notifications, camera QR code scanning and clipboard reads on ordinary LAN addresses over HTTP because they are outside a [secure context](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts). Local addresses such as `localhost` and `127.0.0.1` are exceptions.
