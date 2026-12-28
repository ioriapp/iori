# 外出先から iori に接続する

[English](remote-access.md)

## スマートフォンから WebUI を開く

AndroidやiPhoneでは[セルフホスト WebUI](self-hosted-webui.ja.md)を使います。自宅のHostがWindows・Linux・macOS（Apple Silicon）のどれでも、外出先から接続するのはWebUIサーバー（`iori-web`）です。インターネットに直接公開しないでください。

1. WebUIを動かすPCまたはサーバーとスマートフォンに[Tailscale](https://tailscale.com/download)をインストールし、同じネットワーク（tailnet）に接続します。
2. Windows・Linux・macOSのPCアプリで「設定」→「モバイルとWebUI」を開き、[インストール先を選びます](self-hosted-webui.ja.md#インストール先を選ぶ)。
   - **ノートPCを閉じたあとも使う場合**は、「リモートLinuxサーバー（SSH）」で常時起動のLinux x64サーバーを指定します。[Hostもそのサーバーに用意](getting-started.ja.md#pc-アプリから-ssh-でインストールする)しておけば、スマートフォンから直接作業を続けられます。
   - **手元のPCを起動したまま使う場合**は、「この PC」（macOSでは「この Mac」）を選びます。PCアプリを閉じてもWebUIは動作しますが、PCのスリープ中や電源オフの間は接続できません。

   「Tailscale Serve（おすすめ）」を選び、WebUIを動かすマシンで[常時転送](self-hosted-webui.ja.md#1-tailscale-serve-で-https-を設定する)を設定します。必要なら同じマシンのHostを追加する項目にチェックを入れ、「インストールして招待」を選びます。

   Linux ARM64やDockerを使う場合は、PCアプリでのセットアップの代わりに[常時転送を設定](self-hosted-webui.ja.md#1-tailscale-serve-で-https-を設定する)し、[Docker Compose](self-hosted-webui.ja.md#docker-compose)で起動し、[ブラウザの招待を発行](self-hosted-webui.ja.md#最初のブラウザを登録する)します。

3. スマートフォンのカメラで[招待用のQRコード](self-hosted-webui.ja.md#3-ブラウザを登録する)を1回読み取り、招待リンクをiPhoneのSafariまたはAndroidのChromeで開きます。デバイス名を入力してブラウザを登録します。iPhoneで通知を受け取る場合は、登録後にSafariで「共有」→「ホーム画面に追加」を選び、「ウェブアプリとして開く」が表示されたらオンにして「追加」をタップします。ホーム画面からioriを開きます。まだHostを追加していない場合は[Hostを追加](self-hosted-webui.ja.md#4-host-を追加する)します。
4. 外出先ではTailscaleに接続し、WebUIのURLまたはホーム画面のアイコンから開きます。開けない場合は、VPNのアクセス制御とWebUIのURLを確認します。`iroh-relay` はブラウザからのHTTPS通信を中継しません。

[プッシュ通知](self-hosted-webui.ja.md#プッシュ通知)を有効にすると、WebUIを閉じている間も通知が届きます。通知から会話を開くにはWebUIへの接続が必要です。APKの配布は終了しました。Androidアプリをお使いの方は[移行手順](self-hosted-webui.ja.md#android-アプリから移行する)を参照してください。

## PC アプリから VPN を使う

手元のPCアプリからHostへ直接接続する場合は、両方のマシンで[Tailscale](https://tailscale.com/download)を使うか、[WireGuard](https://www.wireguard.com/)などでHostに接続できるVPNを用意します。

iori HostをWSLで動かす場合は、先に[WSL で iori Host を動かす](wsl.ja.md)の手順でネットワークのミラーリングモードとWindows Hyper-Vファイアウォールを設定します。Tailscaleは[Windows と WSL の手順](https://tailscale.com/docs/install/windows/wsl2)を参照してください。TailscaleはWSL内ではなくWindowsにインストールする方法を推奨しています。

### 設定する

1. HostのPCと手元のPCにTailscaleをインストールし、同じtailnetにサインインします。両方のデバイスがオンラインであることを確認します。
2. Windows Hostの場合は、HostのPCでiori Clientを開き、Hostの「接続」の設定から「ほかのデバイスからの接続を許可する」を選びます。Windowsの確認画面で許可します。このioriのファイアウォール規則はすべてのネットワークプロファイルを対象にし、VPNインターフェースを制限しません。Linux・macOSの場合は、Hostの「接続」に表示されるポートへの受信UDP通信をファイアウォールで許可します。
3. HostのPCでTailscaleを起動した状態で、登録済みのiori Clientの「設定」→「Host」で対象のHostを選び、「デバイス」から「新しいデバイスを招待する」を選びます。手元のPCのiori Clientで「招待で接続する」を選び、招待コードを貼り付けます。
4. 外出先では手元のPCでTailscaleに接続してから、iori Clientで登録済みのHostを開きます。

Hostは、OSが返すアドレスのうち、ループバックとIPv4・IPv6のリンクローカルアドレスを除いたものを招待に含めます。OSがTailscaleやWireGuardのアドレスを返す場合は、そのアドレスも含まれます。Clientは招待に含まれる各アドレスへ接続します。VPNの接続後に招待を発行すれば、VPNのアドレスをioriの設定へ手動で入力する必要はありません。

### 接続できない場合

- Tailscaleが両方のデバイスで起動していて、同じtailnetに参加し、tailnetのアクセス制御で接続が許可されていることを確認します。詳しくはTailscaleの[デバイスへの接続](https://tailscale.com/docs/how-to/connect-to-devices)を参照してください。
- HostのファイアウォールとVPNのアクセス制御を確認します。WindowsではHostの「接続」の設定で「ほかのデバイスからの接続を許可する」を有効にします。ioriの規則はすべてのネットワークプロファイルを対象にし、インターフェースを制限しません。別のファイアウォール規則やVPNのアクセス制御で接続がブロックされることがあります。Linux・macOSではHostの「接続」に表示されるポートへの受信UDP通信を許可します。
- HostでVPNに接続する前に発行した招待は、新しいアドレスを含まないことがあります。VPNに接続してから招待を発行し直します。
- Clientの切断中にHostのVPNアドレスが変わった場合は、iori Clientの「設定」→「Host」で対象のHostを選び、「接続」で古いIPアドレスを新しいものに置き換えます。アドレスに表示されているポート番号はそのまま使います。Clientの接続中にHostからアドレス変更を受け取ると、ioriが接続先に追加します。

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
3. iori ClientでHostの「接続」を開き、「RelayのURL」にURLを入力します。Relayが必要とする場合は、Relayに設定したアクセストークンも入力して保存します。登録済みのClientはHostからRelayの設定を受け取るため、手元のPCでRelayを設定する必要はありません。
4. Relayがアクセストークンを必須にする場合は、先に家のLANまたはVPN経由で手元のPCをHostに登録します。招待にはRelayのURLが含まれますが、アクセストークンは含まれません。Relayがトークンを求めない場合は、招待を発行する前にURLを設定すれば、Relay経由で手元のPCを登録できます。
5. 家の外からiori ClientでHostを開きます。ioriは直接接続を試し、直接接続できないときにRelayを使います。Relayの設定を保存すると、登録済みのClientは一度切断して再接続します。

### 接続できない場合

- `https://<relay-hostname>/healthz` を開き、Relayが応答することを確認します。DNSがサーバーを指していること、有効な証明書でHTTPS接続できること、必要なポートへ接続できることを確認します。
- iori Clientに設定したURLが起動中のRelayと一致し、アクセストークンを使う場合はRelayの設定と一致していることを確認します。
- アクセストークンが必要な場合は、手元のPCをLANまたはVPN経由で先に登録します。
- Hostの「接続」の設定で、接続の経路が「Relay」または「直接」と表示されていることを確認します。
