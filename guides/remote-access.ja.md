# 外出先から iori に接続する

[English](remote-access.md)

iori Clientは、LANまたはVPN経由でiori Hostに直接接続します。家の外から接続するには、Hostとスマートフォンを同じVPNに接続するか、自分でiroh-relayを用意します。

どちらの方法でも、通常のioriのデバイス登録を使います。Relayは暗号化されたioriの通信を中継するだけで、デバイスの登録やHostへのアクセス許可は行いません。

ブラウザやPWAで自宅の [WebUI](self-hosted-webui.ja.md) を使う場合は、LAN内から、または外出先からVPN経由で `iori-web` のHTTPS URLを開きます。`iroh-relay` はブラウザのHTTPS通信を中継しません。

## VPN を使う

HostのPCとスマートフォンの両方でVPNを使える場合は、この方法が簡単です。以下ではTailscaleを例にします。[WireGuard](https://www.wireguard.com/) などのVPNでも、Hostにスマートフォンから接続できるVPNアドレスが割り当てられ、そのアドレスへの通信経路があれば同じように使えます。

### 必要なもの

- WindowsまたはLinuxのPCで動作するiori Host。
- HostのPCとAndroidスマートフォンにインストールしたTailscale。同じtailnetにサインインし、アクセス制御で相互の接続を許可します。
- Windows Hostの場合は、Windowsファイアウォールでiori Hostへの接続を許可できる管理者権限。

Tailscaleのインストール方法は[Windows](https://tailscale.com/docs/install/windows)、[Linux](https://tailscale.com/docs/install/linux)、[Android](https://tailscale.com/docs/install/android)を参照してください。HostのPC自体でTailscaleを使う場合、サブネットルーターの設定は必要ありません。

iori HostをWSLで動かす場合は、先に[WSL で iori Host を動かす](wsl.ja.md)の手順でネットワークのミラーリングモードとWindows Hyper-Vファイアウォールを設定します。Tailscaleは[Windows と WSL の手順](https://tailscale.com/docs/install/windows/wsl2)を参照してください。TailscaleはWSL内ではなくWindowsにインストールする方法を推奨しています。

### 設定する

1. HostのPCとスマートフォンにTailscaleをインストールし、同じtailnetにサインインします。両方のデバイスがオンラインであることを確認します。
2. Windows Hostの場合は、HostのPCでiori Clientを開き、Hostの「接続」の設定から「ほかのデバイスからの接続を許可する」を選びます。Windowsの確認画面で許可します。このioriのファイアウォール規則はすべてのネットワークプロファイルを対象にし、VPNインターフェースを制限しません。Linuxの場合は、Hostの「接続」に表示されるポートへの受信UDP通信をファイアウォールで許可します。
3. HostのPCでTailscaleを起動した状態で、登録済みのiori Clientの「デバイス」から「新しいデバイスを招待する」を選びます。スマートフォンのiori Clientで「招待で接続する」を選び、QRコードを読み取るか、招待コードを貼り付けます。
4. 外出先ではスマートフォンでTailscaleに接続してから、iori Clientで登録済みのHostを開きます。

Hostは、OSが返すアドレスのうち、ループバックとIPv4・IPv6のリンクローカルアドレスを除いたものを招待に含めます。OSがTailscaleやWireGuardのアドレスを返す場合は、そのアドレスも含まれます。Clientは招待に含まれる各アドレスへ接続します。VPNの接続後に招待を発行すれば、VPNのアドレスをioriの設定へ手動で入力する必要はありません。

### 接続できない場合

- Tailscaleが両方のデバイスで起動していて、同じtailnetに参加し、tailnetのアクセス制御で接続が許可されていることを確認します。詳しくはTailscaleの[デバイスへの接続](https://tailscale.com/docs/how-to/connect-to-devices)を参照してください。
- HostのファイアウォールとVPNのアクセス制御を確認します。WindowsではHostの「接続」の設定で「ほかのデバイスからの接続を許可する」を有効にします。ioriの規則はすべてのネットワークプロファイルを対象にし、インターフェースを制限しません。別のファイアウォール規則やVPNのアクセス制御で接続がブロックされることがあります。LinuxではHostの「接続」に表示されるポートへの受信UDP通信を許可します。
- HostでVPNに接続する前に発行した招待は、新しいアドレスを含まないことがあります。VPNに接続してから招待を発行し直します。
- Clientの切断中にHostのVPNアドレスが変わった場合は、iori Clientの「設定」で対象のHostを選び、「接続」で古いIPアドレスを新しいものに置き換えます。アドレスに表示されているポート番号はそのまま使います。Clientの接続中にHostからアドレス変更を受け取ると、ioriが接続先に追加します。

## 自分で用意した iroh-relay を使う

直接接続できないときに、登録済みのClientからHostへ接続できます。Relayサーバーは自分で用意し、管理します。ioriが提供するRelayはありません。

### 必要なもの

- インターネットから接続できるサーバーで動作する `iroh-relay`。
- サーバーを指すDNS名。セルフホストの手順で紹介されているACMEの設定を使う場合は、80番と443番ポートで接続できること、証明書の保存先と連絡先メールアドレスが必要です。
- RelayのHTTPS URL。公開サーバーでは、特にアクセストークンを使う場合にHTTPSを使います。

サーバーの設定とアクセス制御は、[`iroh-relay` のリポジトリの説明](https://github.com/n0-computer/iroh/blob/main/iroh-relay/README.md)を参照してください。[セルフホストの手順](https://docs.iroh.computer/iroh-services/relays/self-hosted)には利用できるバイナリとHTTPSの基本設定が記載されています。Relayの[ヘルスチェック](https://docs.iroh.computer/iroh-services/relays/self-hosted#simple-health-check)は `https://<relay-hostname>/healthz` で確認できます。

### 設定する

1. サーバーに `iroh-relay` をインストールして起動します。`https://relay.example.org/` のように、RelayのHTTPS URLを用意します。
2. Windows Hostでは、Relayを使う場合もHostのPCでiori Clientを開き、Hostの「接続」で「ほかのデバイスからの接続を許可する」を選びます。Windowsの確認画面で許可します。
3. iori ClientでHostの「接続」を開き、「RelayのURL」にURLを入力します。Relayが必要とする場合は、Relayに設定したアクセストークンも入力して保存します。登録済みのClientはHostからRelayの設定を受け取るため、スマートフォンでRelayを設定する必要はありません。
4. Relayがアクセストークンを必須にする場合は、先に家のLANまたはVPN経由でスマートフォンをHostに登録します。招待にはRelayのURLが含まれますが、アクセストークンは含まれません。Relayがトークンを求めない場合は、招待を発行する前にURLを設定すれば、Relay経由でスマートフォンを登録できます。
5. 家の外からiori ClientでHostを開きます。ioriは直接接続を試し、直接接続できないときにRelayを使います。Relayの設定を保存すると、登録済みのClientは一度切断して再接続します。

### 接続できない場合

- `https://<relay-hostname>/healthz` を開き、Relayが応答することを確認します。DNSがサーバーを指していること、有効な証明書でHTTPS接続できること、必要なポートへ接続できることを確認します。
- iori Clientに設定したURLが起動中のRelayと一致し、アクセストークンを使う場合はRelayの設定と一致していることを確認します。
- アクセストークンが必要な場合は、スマートフォンをLANまたはVPN経由で先に登録します。
- Hostの「接続」の設定で、接続の経路が「Relay」または「直接」と表示されていることを確認します。

## Android アプリを閉じている間に通知を受け取る

UnifiedPushを使うと、LANやVPNの外でも暗号化された通知を受け取れます。通知をタップして会話を開いたり、承認の依頼に回答したりするには、VPNやRelayなどでHostに接続できる必要があります。

1. Androidにntfyなどの [UnifiedPush 対応の配信アプリ](https://unifiedpush.org/users/distributors/)をインストールし、一度開きます。
2. Androidのiori ClientでHostに接続し、「設定」→「このデバイス」→「通知」を開きます。受け取りたい通知をオンにします。
3. 「アプリを閉じているとき」で「UnifiedPush」を選びます。Androidの確認画面が表示されたら、ioriの通知を許可します。「UnifiedPushのアプリ」で使用する配信アプリを選びます。

「バックグラウンドで接続を維持」を選ぶと、接続中のHostから直接通知を受け取れます。接続中は通知が常に1件表示され、バッテリーを消費します。

ブラウザやPWAでは [Web Push](self-hosted-webui.ja.md#プッシュ通知) を使います。
