# Self-hosted WebUI

[日本語](self-hosted-webui.ja.md)

Use iori Host from a browser on your PC or Android device, or install the WebUI as a progressive web app (PWA). Support for iOS and iPadOS is planned.

The WebUI server, `iori-web`, is a separate download from [iori Host](../README.md#2-install-iori-host). Keep it running on the same PC as your Host or on a server that can reach your Hosts. Browsers can connect only while `iori-web` is running.

You can register multiple Hosts and browsers with one `iori-web`. **Every registered browser can control all those Hosts.**

> **Keep the WebUI on a trusted private network** such as your home LAN or a VPN like Tailscale. Never expose it directly to the internet.
>
> **Protect the data directory.** Anyone who can read it can control every registered Host. On a shared machine, restrict access to the account running `iori-web`. This also applies to the Docker volume mounted at `/data`.

## Set up HTTPS

`iori-web` serves HTTP only. Run a reverse proxy on the same machine to handle HTTPS and forward requests to `127.0.0.1:8787`. We recommend [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) for the simplest setup. If you have a private DNS name and a trusted certificate, you can also use [Caddy or nginx](#caddy-or-nginx).

For Tailscale Serve, connect the server and your devices to the same tailnet (Tailscale network). Run this on the server and follow any prompts to enable HTTPS.

```sh
tailscale serve --bg 8787
```

Replace `https://iori.example.com` below with the HTTPS URL that Serve prints or the URL of your proxy. Set `--public-url` to the exact address you open in the browser, including any non-default port. Omit any path, query or fragment.

## Install and start iori-web

Choose one method. Run `config set` before starting the server. To change the settings later, stop `iori-web` first.

### Standalone executable (no Docker required)

Download `iori-web-linux-x64.tar.gz` or `iori-web-windows-x64.zip` from [GitHub Releases](https://github.com/ioriapp/iori/releases) and extract it. Run the commands from the extracted directory. In Windows PowerShell, use `.\iori-web.exe` in place of `./iori-web`.

```sh
./iori-web config set --public-url https://iori.example.com --listen 127.0.0.1:8787
./iori-web serve
```

Keep `serve` running. The default data directory is `~/.local/share/iori-web` on Linux (`$XDG_DATA_HOME/iori-web` if set) or `%LOCALAPPDATA%\iori-web` on Windows. If you specify `--data-dir`, use the same directory for every command.

### Docker Compose

The official image supports `linux/amd64` and `linux/arm64`. Use `latest` for stable releases. For a pre-release, replace `latest` with its exact tag (`vX.Y.Z`). Save this as `compose.yaml`.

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

Keep the `/data` volume across updates to retain your settings, keys and registrations. The container runs as a non-root user (`10001:10001`). If you mount a directory from the host, give it the same owner and group and set its permissions to `0700`.

To build from source, run the following from the repository root with Node.js 24 and pnpm 11, then use `image: iori-web:local` in `compose.yaml`.

```sh
pnpm install --frozen-lockfile
pnpm --filter @iori/client build:web
docker build -f apps/web/Dockerfile -t iori-web:local .
```

From the directory containing `compose.yaml`, save the configuration and start the service. The server listens on all interfaces inside the container. Docker publishes the port only on the local machine.

```sh
docker compose run --rm web config set --public-url https://iori.example.com --listen 0.0.0.0:8787
docker compose up -d
```

## Register your browser and add a Host

Create a browser invitation on the server.

- **Standalone** — Run `./iori-web invite` in another terminal as the same user.
- **Docker** — On the server, run `docker exec iori-webui iori-web invite` to issue the invitation from the **running container** (`iori-webui` above). A separate container cannot issue the invitation.

1. Open the link on the second line of the output in the browser you want to register. The link works once and expires after 10 minutes. Keep it private. Enter a **Device name** and select **Register**.
2. On the Host, run `iori-host invite` or open **Devices → Invite a new device** in a registered iori Client.
3. Paste the Host invitation into **Connect to a Host** in the WebUI. Select **Continue**, check the Host and address, then select **Register**.

To add another Host, select **Settings → Host → Add iori Host**. Each Host needs to be added only once.

To add another browser, open **Settings → This device → Browsers** in a registered browser and select **Invite a new browser**. Use **Revoke registration** there to disconnect an individual browser. Revoking `iori-web` on a Host disconnects all browsers from that Host.

## Push notifications

Push notifications are off by default and require HTTPS. In each browser where you want them, open **Settings → This device → Notifications**, turn on push notifications and allow them when prompted.

On iOS and iPadOS, [Web Push requires a Home Screen web app](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). Add the site to the Home Screen in Safari and open it from there.

Depending on your browser, notifications travel through servers operated by Apple, Google or another provider. The content is encrypted end to end between `iori-web` and your browser. Notifications can show part of a conversation, including on your lock screen.

## WebUI limitations

- **Port forwarding** — `localhost` can refer to different machines in your browser and on the server. The WebUI cannot forward Host ports. Open `localhost` links in iori Client on a PC.
- **Host installation over SSH** — Use iori Client on a PC. The WebUI does not handle SSH credentials.
- **Updates** — The WebUI has no Client self-update. Replace the executable or container image and restart `iori-web` with the same data directory.

## Caddy or nginx

Point your private DNS name at the server. Replace the example name and certificate paths below with your own. Restrict access to your LAN or VPN.

`iori-web` ignores `X-Forwarded-*`. It requires a single `Host` header matching the hostname and any non-default port in `--public-url` exactly. Preserve that header and allow WebSocket upgrades on `/ws`.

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

Plain HTTP requires an explicit `--public-url http://...`. Traffic is unencrypted and can be intercepted. Browsers restrict PWA installation, push notifications and clipboard reads on ordinary LAN addresses over HTTP because they are outside a [secure context](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts). Local addresses such as `localhost` and `127.0.0.1` are exceptions.
