# Self-hosted WebUI

[日本語](self-hosted-webui.ja.md)

Use iori Host from a browser on your PC or Android device, or install the WebUI as a progressive web app (PWA). Support for iOS and iPadOS is planned.

The WebUI server, `iori-web`, is a separate download from [iori Host](../README.md#2-install-iori-host). Keep it running on the same PC as your Host or on a server that can reach your Hosts. Browsers can connect only while `iori-web` is running.

You can register multiple Hosts and browsers with one `iori-web`. **Every registered browser can control all those Hosts.**

> **Keep the WebUI on a trusted private network** such as your home LAN or a VPN like Tailscale. Never expose it directly to the internet.
>
> **Protect the data directory.** Anyone who can read it can control every registered Host. On a shared machine, restrict access to the account running `iori-web`. This also applies to the Docker volume mounted at `/data`.

## Set up HTTPS

`iori-web` serves HTTP only. Use a reverse proxy to accept HTTPS connections from browsers and forward requests to `iori-web`.

- **[Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)** is the simplest option. Connect the server and your devices to the same tailnet (Tailscale network). Run this on the server and follow any prompts to enable HTTPS.

  ```sh
  tailscale serve --bg 8787
  ```

- For **[Nginx Proxy Manager, Caddy or nginx](#nginx-proxy-manager-caddy-or-nginx)** or another reverse proxy, use a private DNS name and a certificate your browser trusts. **Forward the original `Host` header and enable WebSocket support.**

Replace `https://iori.example.com` below with the HTTPS URL that Serve prints or the URL of your proxy. Set `--public-url` to the exact address you open in the browser, including any non-default port. Omit any path, query or fragment.

## Install and start iori-web

Choose one method. Run `config set` before starting the server. To change the settings later, stop `iori-web` first.

### Standalone executable (no Docker required)

Download `iori-web-linux-x64.tar.gz` or `iori-web-windows-x64.zip` from [GitHub Releases](https://github.com/ioriapp/iori/releases) and extract it. Run the commands from the extracted directory. In Windows PowerShell, use `.\iori-web.exe` in place of `./iori-web`.

If the proxy runs on another machine or in a container, replace `127.0.0.1` in `--listen` with the server's LAN IP address and allow connections only from the proxy.

```sh
./iori-web config set --public-url https://iori.example.com --listen 127.0.0.1:8787
./iori-web serve
```

Keep `serve` running. The default data directory is `~/.local/share/iori-web` on Linux (`$XDG_DATA_HOME/iori-web` if set) or `%LOCALAPPDATA%\iori-web` on Windows. If you specify `--data-dir`, use the same directory for every command.

### Docker Compose

The official image supports `linux/amd64` and `linux/arm64`. Use a pre-release until a stable release includes the WebUI. **For a pre-release, replace `latest` in the example below with the exact tag (`vX.Y.Z`) from [GitHub Releases](https://github.com/ioriapp/iori/releases).**

The example makes `127.0.0.1:8787` accessible only on the Docker host (the machine running Docker). Adjust `ports:` if needed.

- **If port 8787 is in use**, change **only the left port number** (the host port). For example, with `"127.0.0.1:8793:8787"`, point the proxy at `127.0.0.1:8793`. For Tailscale Serve, run `tailscale serve --bg 8793`. Keep the right port number and the container's `--listen 0.0.0.0:8787` unchanged.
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

2. In the directory containing `compose.yaml`, save the configuration. Replace `https://iori.example.com` with the URL you open in your browser.

   ```sh
   docker compose run --rm web config set --public-url https://iori.example.com --listen 0.0.0.0:8787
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

## Register your browser and add a Host

### Register your first browser

**You can register your phone as your first device without using a PC browser.** Run one of these commands on the server.

- **Standalone** — Run `./iori-web invite` in another terminal as the same user.
- **Docker** — On the server, run `docker exec iori-webui iori-web invite` to issue the invitation from the **running container** (`iori-webui` above). A separate container cannot issue the invitation.

The command displays an invitation code, a link and a QR code. All three represent the same invitation, which works once and expires after 10 minutes. Keep them private.

1. Scan the QR code with your phone's camera and open the link. If you're registering a PC or don't see a QR code, open the invitation link in the browser you want to register.
2. On **Register this browser**, enter a **Device name** to identify the browser, then select **Register**.

### Add a Host

1. On the Host, run `iori-host invite` or select **Devices → Invite a new device** in a registered iori Client.
2. Paste the Host invitation into **Connect to a Host** in the WebUI and select **Continue**. Over HTTPS, you can also select **Scan QR code** to scan it with your camera.
3. Check the Host and address. In **This device’s name**, enter a name for the WebUI server and select **Register**. The Host's device list shows this name for all registered browsers.

To add another Host, select **Settings → Host → Add iori Host**. Each Host needs to be added only once.

### Register another browser

1. In a registered browser, open **Settings → This device → Browsers** and select **Invite a new browser**.
2. Scan the QR code with the new phone's camera or open the invitation link in the new browser. Enter a **Device name** and select **Register**. You don't need to add your Hosts again.

To disconnect an individual browser, select **Revoke registration** in **Browsers**. Revoking `iori-web` on a Host disconnects all browsers from that Host.

## Push notifications

Push notifications are off by default and require HTTPS. In each browser where you want them, open **Settings → This device → Notifications**, turn on push notifications and allow them when prompted.

On iOS and iPadOS, [Web Push requires a Home Screen web app](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). Add the site to the Home Screen in Safari and open it from there.

Depending on your browser, notifications travel through servers operated by Apple, Google or another provider. The content is encrypted end to end between `iori-web` and your browser. Notifications can show part of a conversation, including on your lock screen.

## WebUI limitations

- **Port forwarding** — `localhost` can refer to different machines in your browser and on the server. The WebUI cannot forward Host ports. For port forwarding, use iori Client on a PC.

  If your Host supports Web Preview, you can interact with a page without forwarding a port. Select a `localhost` link in Terminal to open a Web Preview tab. Web Preview is off by default on each Host. The first time you use it, select **Enable and open** or **Install and open**. The page runs in a browser on the Host.

- **Host installation over SSH** — Use iori Client on a PC. The WebUI does not handle SSH credentials.

- **Updates** — The WebUI has no Client self-update. Replace the executable or container image and restart `iori-web` with the same data directory.

## Nginx Proxy Manager, Caddy or nginx

Point your private DNS name at the reverse proxy and restrict access to your LAN or VPN. Replace the example domain, upstream address and certificate paths below with your own.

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
