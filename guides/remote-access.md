# Remote access

[日本語](remote-access.ja.md)

## Open the WebUI on your phone

Use the [self-hosted WebUI](self-hosted-webui.md) on Android or iPhone. Whether your Host runs on Windows, Linux or macOS (Apple Silicon), your phone connects to the WebUI server (`iori-web`). Never expose the WebUI directly to the internet.

1. Install [Tailscale](https://tailscale.com/download) on your phone and the PC or server that will run the WebUI. Connect both devices to the same Tailscale network (tailnet).
2. In the Windows, Linux or macOS desktop app, open **Settings → Mobile and WebUI** and [choose where to install the WebUI](self-hosted-webui.md#choose-where-to-install-the-webui).
   - **To keep working with your laptop closed**, select **Remote Linux server (SSH)** and specify an always-on Linux x64 server. [Install the Host on that server](getting-started.md#install-over-ssh-from-the-desktop-app) so you can continue working from your phone.
   - **If you leave your PC running**, select **This PC** (**This Mac** on macOS). The WebUI keeps running after you close the desktop app. You can’t connect while the PC is asleep or off.

   Choose **Tailscale Serve (recommended)** and [set up persistent forwarding](self-hosted-webui.md#1-set-up-https-with-tailscale-serve) on the machine running the WebUI. Check the box to add the Host on that machine if needed, then select **Install and invite**.

   For Linux ARM64 or Docker, skip the desktop setup. [Set up persistent forwarding](self-hosted-webui.md#1-set-up-https-with-tailscale-serve), start the WebUI with [Docker Compose](self-hosted-webui.md#docker-compose) and [issue a browser invitation](self-hosted-webui.md#register-your-first-browser).

3. Scan the [invitation QR code](self-hosted-webui.md#3-register-your-browser) once with your phone’s camera, open the link in Safari on iPhone or Chrome on Android and enter a device name to register your browser. For notifications on iPhone, after registration choose **Share → Add to Home Screen**, turn on **Open as Web App** if shown and tap **Add**. Open iori from the Home Screen. [Add your Host](self-hosted-webui.md#4-add-a-host) if you haven’t already.
4. When away, connect to Tailscale and open the WebUI URL or tap the home screen icon. If it won’t open, check the VPN access policy and the configured WebUI URL. An iroh relay cannot forward HTTPS traffic from your browser.

Enable [push notifications](self-hosted-webui.md#push-notifications) to receive alerts while the WebUI is closed. Opening the conversation requires access to the WebUI. We no longer distribute APKs. If you use the Android app, see [how to switch](self-hosted-webui.md#switch-from-the-android-app).

## Use a VPN with the desktop app

To connect directly from the desktop app, use [Tailscale](https://tailscale.com/download) on both machines or set up a VPN such as [WireGuard](https://www.wireguard.com/) that lets your computer reach the Host.

If iori Host runs inside WSL, first follow [Running iori Host in WSL](wsl.md) for mirrored networking and the Windows Hyper-V firewall rule. For Tailscale, see its [Windows and WSL guidance](https://tailscale.com/docs/install/windows/wsl2). Tailscale recommends installing it on Windows.

### Set it up

1. Install Tailscale on the Host PC and client PC, then sign in to the same tailnet. Confirm that both devices are online.
2. On a Windows Host, open iori Client on the Host PC and select **Allow connections from other devices** in the Host's **Connection** settings. Approve the Windows prompt. This iori firewall rule applies to all network profiles and does not restrict network interfaces, including VPN interfaces. On Linux and macOS, allow incoming UDP traffic to the port listed in the Host's **Connection** settings if its firewall blocks it.
3. With Tailscale running on the Host PC, open **Settings → Host** in a registered iori Client, select the Host and choose **Devices → Invite a new device**. On your client PC, open iori Client, choose **Connect with an invitation**, then paste the invitation code.
4. Away from home, connect Tailscale on your client PC and open the registered Host in iori Client.

The Host includes IP addresses reported by the operating system, except loopback and IPv4 or IPv6 link-local addresses. This includes Tailscale or WireGuard addresses when the operating system reports them. The Client tries the addresses in the invitation. You do not need to copy the VPN address into iori settings when you create the invitation after the VPN is running.

### If the connection fails

- Confirm that Tailscale is running on both devices, they are in the same tailnet, and the tailnet's access controls allow the connection. See Tailscale's [device connection guide](https://tailscale.com/docs/how-to/connect-to-devices).
- Check the Host firewall and VPN access policy. On Windows, enable **Allow connections from other devices** in the Host's **Connection** settings. The iori rule allows all network profiles and does not limit the interface. Another firewall rule or VPN policy can still block the connection. On Linux and macOS, allow incoming UDP traffic to the port listed in the Host's **Connection** settings.
- If you created the invitation before the VPN was connected on the Host, create a new invitation after it is connected.
- If the Host's VPN address changed while the Client was disconnected, replace the old IP address in iori Client’s **Settings → Host** for that Host under **Connection**, keeping the port shown with the address. When a Client is connected, iori adds address changes it receives from the Host.

## Use your own iroh relay

A relay lets a registered Client reach the Host when a direct connection is unavailable. You run and maintain the relay server. iori does not provide one.

### What you need

- A server running `iroh-relay`, reachable from the internet.
- A DNS name pointing to that server. For the ACME configuration shown in the self-hosting guide, the server must accept traffic on ports 80 and 443 and have a writable certificate directory and a contact email.
- The HTTPS URL for the relay. Use HTTPS for a public server, especially when it requires an access token.

Use the [`iroh-relay` repository documentation](https://github.com/n0-computer/iroh/blob/main/iroh-relay/README.md) for server settings and access modes. The [self-hosting guide](https://docs.iroh.computer/iroh-services/relays/self-hosted) lists available binaries and shows a basic HTTPS configuration. The relay's [health check](https://docs.iroh.computer/iroh-services/relays/self-hosted#simple-health-check) is available at `https://<relay-hostname>/healthz`.

### Set it up

1. Install and start `iroh-relay` on the server. Use its HTTPS URL, for example `https://relay.example.org/`.
2. A Windows Host requires **Allow connections from other devices** even for relay connections. Select it in the Host’s **Connection** settings in iori Client on the Host PC and approve the Windows prompt.
3. In iori Client, open the Host's **Connection** settings. Enter the URL in **Relay URL** and, if the relay requires it, enter the same shared token configured on the relay. Save the settings. Registered Clients receive the relay settings from the Host. No relay settings are needed on the client PC.
4. If the relay requires a token, register the client PC with the Host over the home LAN or a VPN first. Invitations include the relay URL but do not include its token. If the relay does not require a token, you can set its URL before creating an invitation and register the client PC through the relay.
5. Open the Host in iori Client from outside the home network. iori tries a direct connection first and uses the relay when a direct path is unavailable. Saving relay settings briefly reconnects the Host's registered Clients.

### If the connection fails

- Open `https://<relay-hostname>/healthz` and confirm that the relay responds. Check that DNS points to the server, HTTPS uses a valid certificate, and the required ports are reachable.
- Confirm that the URL in iori Client matches the running relay and that its access token matches the relay configuration.
- If a token is required, make sure the client PC was registered over the LAN or VPN before it tries to use the relay.
- In the Host's **Connection** settings, check whether iori reports the connection route as **Relay** or **Direct**.
