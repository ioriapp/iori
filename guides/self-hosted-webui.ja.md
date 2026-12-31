# セルフホスト WebUI

[English](self-hosted-webui.md)

PC・Android・iPhoneのブラウザでiori Hostを操作できます。スマートフォンではWebUIをホーム画面に追加してアプリ（PWA）としても使えます。

まず、プロジェクトのある[手元のPC](getting-started.ja.md#2-同じ-pc-に-iori-host-をセットアップする)または[別のマシン](getting-started.ja.md#iori-clientから-ssh-でインストールする)にiori Hostをインストールします。[コマンド](getting-started.ja.md#コマンドでインストールする)でもインストールできます。WebUIサーバーの `iori-web` は、Hostと同じPCか、各Hostに接続できるサーバーで起動します。ブラウザから接続できるのは `iori-web` の起動中だけです。

1つの `iori-web` に複数のHostとブラウザを登録できます。**登録したどのブラウザからも、すべての登録済み Host を操作できます。**

> **WebUI をインターネットに直接公開しないでください。** 自宅の LAN や Tailscale などの VPN を使い、信頼できるネットワーク内に接続を制限してください。
>
> **データフォルダーを保護してください。** このフォルダーを読み取れるユーザーは、登録済みのすべての Host を操作できます。マシンを共有している場合は、`iori-web` を実行するユーザーだけがアクセスできるように OS の権限を設定してください。Docker の `/data` ボリュームも同様です。

## iori Clientでセットアップする

Windows・Linux・macOSのiori Clientで「設定」→「モバイルとWebUI」を開きます。

### インストール先を選ぶ

接続中のHostを選ぶと、そのマシンにWebUIをインストールできます。WebUIの管理にはHostとの接続を使うため、リモートでもWebUI用にSSHでログインする必要はありません。Hostが一覧にないときは「Hostの設定を開く」で登録や接続を確認してください。

- **手元のPCで使う**　そのPCのHostを選びます。Clientを閉じてもWebUIは動作しますが、PCがスリープ中や電源オフの間は接続できません。
- **ノートPCを閉じたあとも使う**　[常時起動のサーバーにHostをインストール](getting-started.ja.md#iori-clientから-ssh-でインストールする)して接続し、そのHostを選びます。スマートフォンからサーバー上のHostで作業を続けられます。
- **Linux ARM64やDockerで使う**　「別のサーバーで使う」の「ガイドを開く」を選び、[HTTPSを設定](#1-tailscale-serve-で-https-を設定する)してから[Docker Compose](#docker-compose)でWebUIを起動します。公式イメージはRaspberry PiなどのLinux ARM64にも対応しています。この場合は、Hostを対応する別のマシンで起動してください。

### ブラウザを招待する

1. 「WebUIへのアクセス方法」を選びます。
   - **Tailscale Serve（おすすめ）**　WebUIを動かすマシンとスマートフォンを同じTailscaleネットワークに接続します。Serveの転送先は同じマシンの `127.0.0.1` に限ります。転送用のコマンドが表示されたら、WebUIを動かすマシンで実行します。ターミナルを閉じても転送が続くように `--bg` を付けて[常時転送を設定](#1-tailscale-serve-で-https-を設定する)します。一時転送では進めません。ioriは転送設定を読み取るだけです。
   - **自分のHTTPS URL**　独自ドメインのHTTPS URLを入力し、「リバースプロキシ」でプロキシを動かす場所を選びます。基準はWebUIをインストールするマシンです。[リバースプロキシの設定例](#nginx-proxy-managercaddynginx)に沿って転送を設定します。
     - **同じマシン（既定）**　WebUIは `127.0.0.1:<port>` で待ち受けます。転送先は `http://127.0.0.1:<port>` です。
     - **別のマシン**　WebUIは `0.0.0.0:<port>`（すべてのIPv4アドレス）で待ち受けます。プロキシからWebUIまではHTTPで転送するため、信頼できるLANまたはVPN内で使います。**インストール前に、WebUIを動かすマシンのファイアウォールで、このポートへの接続をプロキシからだけ許可してください。** 転送先の候補から、プロキシがLANまたはVPN経由で接続できるURLを選び、「URLをコピー」をクリックします。`<IP>` と表示された場合は、WebUIを動かすマシンのLANまたはVPN内のIPv4アドレスに置き換えます。

   `<port>` は画面に表示されたポート番号です。どちらのアクセス方法でも、Funnelによるインターネット公開を検出するとインストールや招待はできません。

   **WebUI専用のホスト名をおすすめします。** ポート番号が違っても、同じホスト名のほかのHTTPSサービスにログイン情報（Cookie）が送られることがあります。ホスト名を共用する場合は、ほかのサービスもすべて自分で管理し、信頼できることを確認してください。「自分のHTTPS URL」でもこの確認が必要です。

2. 「インストールして招待」を選びます。選んだHostがWebUIに自動で追加され、登録済みのすべてのブラウザから操作できるようになります。追加に失敗した場合は、招待画面の「このHostを追加」で再試行できます。招待は発行から10分間、1回だけ使えます。QRコードや招待リンクはほかの人に見せないでください。
3. 「ブラウザを登録」に表示されたQRコードをスマートフォンのカメラで1回読み取り、招待リンクをiPhoneのSafariまたはAndroidのChromeで開きます。別のブラウザで開いた場合は「リンクをコピー」をタップし、登録したいブラウザのアドレス欄に貼り付けて開きます。「デバイス名」を入力し、「登録」をタップします。

登録後はそのまま使えます。[ホーム画面に追加](#スマートフォンのホーム画面に追加する)する案内は×で閉じられます。ほかのHostも追加する場合は[「4. Host を追加する」](#4-host-を追加する)へ進みます。

**Linuxで「ログアウトするとWebUIが停止します。」と表示された場合**は、ログアウト後もユーザーのサービスを実行できるよう、管理者にサーバーで `sudo loginctl enable-linger <ユーザー>` の実行を依頼してください。`<ユーザー>` はWebUIを実行するユーザー名に置き換えます。

### iori Clientから WebUI を管理する

「設定」→「モバイルとWebUI」を開きます。導入済みのWebUIが1台なら管理画面が直接開きます。複数のHostを使う場合は、通常は[同じWebUIに追加](#4-host-を追加する)します。メンテナンス中の予備や移行先が必要な場合は「…」→「別の Host で WebUI を有効にする…」を選びます。WebUIごとに別のURLを使います。2台以上のときだけ左の一覧で切り替えます。

構成図の「ブラウザ」で招待と登録解除、「WebUI」で起動・停止・再起動と接続の確認ができます。「操作できる Host」には、登録したブラウザから操作できるHostが表示されます。同じマシンのHostが未登録の場合は「このHostを追加」で登録できます。

- **Hostを一覧から削除する**　Clientの「設定」→「Host」で一覧から削除しても、WebUIは動作し続け、登録済みのブラウザから引き続き使えます。
- **アンインストール**　接続後に詳細から実行します。最初は「キャンセル」が選択されています。データを削除する項目は既定でオフです。オンにすると登録・鍵・設定・下書きも削除されます。Linuxのlingerの設定は変わりません。WebUIへの転送が残っている場合だけ、表示された解除コマンドでその転送を解除してください。

## Android アプリから移行する

APKの配布は終了しました。Hostで実行中の作業はそのまま続けられます。アプリの登録や下書き、通知設定はWebUIに移行されないため、必要な下書きは先にコピーしてください。

1. Clientまたは下の手順で `iori-web` を起動し、スマートフォンのブラウザを登録します。
2. HostがまだWebUIにない場合は、Hostから新しい招待を発行してWebUIに追加します。同じ会話を開けることを確認します。
3. 通知が必要な場合は[プッシュ通知](#プッシュ通知)を有効にします。旧アプリを使わなくなったら、Hostの「デバイス」で旧アプリの登録だけを解除します。

## 1. Tailscale Serve で HTTPS を設定する

**[Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) をおすすめします。** 独自ドメインの取得もリバースプロキシの手動設定も不要です。個人の非商用利用には[無料プラン](https://tailscale.com/pricing?plan=personal)を使えます。独自ドメインを使う場合は[リバースプロキシの設定例](#nginx-proxy-managercaddynginx)を参照してください。

1. `iori-web` を動かすサーバーとスマートフォンに[Tailscale](https://tailscale.com/download)をインストールし、同じネットワーク（tailnet）に接続します。サーバーにはTailscale 1.52以降が必要です。Dockerを使う場合は、Dockerを実行するマシンにTailscaleをインストールします。
2. Tailscale管理画面の[DNS設定](https://tailscale.com/docs/how-to/set-up-https-certificates)で **MagicDNS** と **HTTPS Certificates** を有効にします。証明書を発行すると、マシン名を含む `.ts.net` ドメイン名が公開の証明書透明性ログ（Certificate Transparency）に記録されます。URLがわかってもtailnetの外からは接続できませんが、マシン名に機密情報を含めないでください。
3. サーバーで `tailscale serve status` を実行し、既存の転送設定を確認します。HTTPSの443番ポートと、`iori-web` に使うローカルの8787番ポートが空いていれば、次のコマンドで転送を開始します。

   ```sh
   tailscale serve --bg 8787
   ```

   同じホスト名のほかのHTTPSサービスにもCookieが送られることがあります。すべて信頼できることを確認してください。443番ポートが使用中なら、既存の設定を上書きせず、`tailscale serve --bg --https=8443 8787` のように空いているポートを指定します。8787番ポートが使用中なら、最後の `8787` を空いている番号（`8793` など）に変更し、`iori-web` の設定にも同じ番号を使います。

4. 初回にHTTPSを有効にするためのリンクが表示されたら、リンク先で承認します。承認後にWebUIのURLが表示されない場合は、開始コマンドをもう一度実行します。
5. `Available within your tailnet` の下に表示されたURL（`https://my-pc.example.ts.net` など）をコピーします。`tailscale serve status` を実行し、URLの横に `tailnet only` と表示されることを確認します。`/` の転送先は同じマシンの `http://127.0.0.1:8787` です。ポートを変更した場合は、指定した番号になっていることを確認します。

**そのURLの横に `Funnel on` と表示された場合は、WebUIを起動しないでください。** `tailscale funnel` を使うとWebUIがインターネットに一般公開されるため、このコマンドは使わないでください。

`--bg` を指定すると、再起動や再接続の後もTailscaleがバックグラウンドで転送を再開します。`iori-web` は自動で起動しないため、次の手順で起動しておきます。

<details>
<summary>OSごとの設定と転送の解除</summary>

- **Linux**　権限が不足している場合は `sudo` を使うか、[Tailscaleのoperatorを設定](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission)します。
- **Windows**　サインアウト後もTailscaleを動かすには、[Run unattended](https://tailscale.com/docs/how-to/run-unattended) を有効にします。
- **macOS**　App Storeからインストールした場合は、[CLI連携](https://tailscale.com/docs/reference/tailscale-cli)を有効にするか、`tailscale` の代わりに `/Applications/Tailscale.app/Contents/MacOS/Tailscale` を使います。

後でWebUIへの転送だけを解除するには、サーバーで次のコマンドを実行します。HTTPSに8443番ポートを使った場合は `443` を `8443` に置き換えます。

```sh
tailscale serve --https=443 --set-path=/ off
```

</details>

## 2. iori-web をインストールして起動する

以下の `https://my-pc.example.ts.net` を、Tailscale Serveが表示したURLまたは独自ドメインのHTTPS URLに置き換えます。`--public-url` にはブラウザで開くURLを指定します。443番以外を使う場合は、ポート番号（`:8443` など）も含めます。末尾の `/` は省略できます。パス、クエリ（`?` 以降）、フラグメント（`#` 以降）は指定できません。

次のどちらかの方法を選びます。初回は起動前に `config set` で設定を保存します。後から設定を変更するときは、先に `iori-web` を停止してください。

### 単体実行ファイル（Docker 不要）

[GitHub Releases](https://github.com/ioriapp/iori/releases) からお使いのOSに合うファイルをダウンロードします。

- Windows（x64） — `iori-web-windows-x64.zip`
- Linux（x64） — `iori-web-linux-x64.tar.gz`
- macOS（Apple Silicon） — `iori-web-macos-arm64.tar.gz`

展開したフォルダーで次のコマンドを実行します。WindowsのPowerShellでは、`./iori-web` を `.\iori-web.exe` に置き換えてください。

Tailscale Serveの転送先のポートを変更した場合は、`--listen` の `8787` も同じ番号に変更します。独自のリバースプロキシを別のマシンやコンテナーで動かす場合は、`--listen` の `127.0.0.1` をWebUIを動かすマシンのLANまたはVPN内のIPアドレスに置き換え、ファイアウォールでプロキシからの接続だけを許可してください。

```sh
./iori-web config set --public-url https://my-pc.example.ts.net --listen 127.0.0.1:8787
./iori-web serve
```

`serve` は起動したままにします。データフォルダーは既定で、Linuxでは `~/.local/share/iori-web`、macOSでは `~/Library/Application Support/iori-web` です。`XDG_DATA_HOME` を設定している場合は `$XDG_DATA_HOME/iori-web` です。Windowsでは `%LOCALAPPDATA%\iori-web` です。`--data-dir` で変更する場合は、すべてのコマンドに同じフォルダーを指定します。

### Docker Compose

公式イメージは `linux/amd64` と `linux/arm64` に対応しています。安定バージョンには下の例の `latest` を使います。開発バージョン（pre-release）を試す場合は、`latest` を [GitHub Releases](https://github.com/ioriapp/iori/releases) の対象のタグ（`vX.Y.Z`）に置き換えます。

この例では、Dockerホスト（Dockerを実行するマシン）からのみ `127.0.0.1:8787` に接続できます。必要に応じて `ports:` の設定を変更します。

- **8787 番ポートが使用中の場合**は、2つのポート番号のうち**左側（ホスト側）だけ**を変更します。たとえば `"127.0.0.1:8793:8787"` にすると、プロキシの転送先は `127.0.0.1:8793` です。Tailscale Serveの開始コマンドは `tailscale serve --bg 8793` です。右側のポートとコンテナー内の `--listen 0.0.0.0:8787` は変更しません。
- **プロキシが別のマシンや別のコンテナーで動作する場合**は、たとえば `"0.0.0.0:8793:8787"` を指定します。`0.0.0.0` はDockerホストのすべてのIPv4アドレスで接続を受け付けるため、[公開するポート](https://docs.docker.com/engine/network/port-publishing/)への接続はプロキシからだけ許可してください。

1. 次の内容を `compose.yaml` に保存します。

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

2. `compose.yaml` を保存したフォルダーで、次のコマンドを実行して設定を保存します。`https://my-pc.example.ts.net` はブラウザで開くURLに置き換えます。

   ```sh
   docker compose run --rm web config set --public-url https://my-pc.example.ts.net --listen 0.0.0.0:8787
   ```

3. 同じフォルダーで `iori-web` を起動します。

   ```sh
   docker compose up -d
   ```

設定、鍵、登録情報を引き継ぐため、更新後も同じ `/data` ボリュームを使います。コンテナーは一般ユーザー（UID・GIDは `10001:10001`）で動作します。マシン上のフォルダーを直接マウントする場合は、所有者とグループをこの値に合わせ、権限を `0700` に設定してください。

<details>
<summary>ソースからビルドする場合</summary>

Node.js 24とpnpm 11を用意し、リポジトリのルートで次のコマンドを実行します。

```sh
pnpm install --frozen-lockfile
pnpm --filter @iori/client build:web
docker build -f apps/web/Dockerfile -t iori-web:local .
```

上の手順1で `image: iori-web:local` を指定し、手順2、3で設定を保存して起動します。

</details>

## 3. ブラウザを登録する

### 最初のブラウザを登録する

**PCのブラウザを経由せず、1台目からスマートフォンを登録できます。** Clientで登録済みなら、必要に応じて[ホーム画面に追加](#スマートフォンのホーム画面に追加する)します。手動でセットアップした場合は、サーバーで次のいずれかのコマンドを実行します。

- **単体実行ファイル** — 同じユーザーで別のTerminalを開き、`./iori-web invite` を実行します。
- **Docker** — `docker exec iori-webui iori-web invite` を実行し、**起動中のコンテナー**（上の例では `iori-webui`）から招待を発行します。別のコンテナーを起動しても発行できません。

招待コード、招待リンク、QRコードが表示されます。いずれも同じ招待で、発行から10分間、1回だけ使えます。ほかの人には見せないでください。

1. スマートフォンのカメラでQRコードを1回読み取り、招待リンクをiPhoneのSafariまたはAndroidのChromeで開きます。PCなどで使う場合は、登録するブラウザで招待リンクを開きます。WebUIのURL（`--public-url`）を開いて「招待コード」にブラウザの招待コードを貼り付けることもできます。
2. 「このブラウザを登録」で、「デバイス名」にブラウザを見分けやすい名前を入力し、「登録」を選びます。

別のブラウザで招待リンクを開いた場合は、登録前に「リンクをコピー」を選び、使いたいブラウザのアドレス欄に貼り付けて開きます。コピーできない場合はアドレス欄からURL全体をコピーしてください。

ログイン状態を保持できなかった場合は、ブラウザがWebUIのCookieを許可しているか確認してください。リバースプロキシを使っている場合は、登録時の応答の `Set-Cookie` ヘッダーがブラウザに届く設定か確認します。招待はすでに使用済みなので、新しい招待で登録してください。

### スマートフォンのホーム画面に追加する

登録したブラウザでそのまま使えます。アプリとして使う場合や、iPhoneで[プッシュ通知](#プッシュ通知)を受け取る場合は、登録後に同じブラウザで次の操作を行います。

- **iPhone**　[Safariの「共有」→「ホーム画面に追加」](https://support.apple.com/ja-jp/guide/iphone/iphea86e5236/ios)を選び、「ウェブアプリとして開く」が表示されたらオンにして「追加」をタップします。iOS 17.2以降では、追加したときにSafariのログイン情報（Cookie）がホーム画面のアプリにコピーされるため、再登録は不要です。通知が必要な場合はホーム画面からioriを開いて有効にします。
- **Android**　Chromeのメニューから「ホーム画面に追加」を選び、画面の案内に従ってインストールします。ホーム画面からもChromeと同じ登録で使えます。

以前に追加したアイコンやiOS 17.1以前のiPhoneなどで登録画面が表示された場合は、[新しい招待を発行](#2-台目以降のブラウザを登録する)します。ホーム画面から開いたioriで「QRコードを読み取る」を選ぶか、新しい招待コードを貼り付け、デバイス名を入力して登録します。

## 4. Host を追加する

**ClientでWebUIのインストール時にHostを追加済みなら、この手順は不要です。** ここでは、ブラウザの招待とは別に、Hostが発行する招待を使います。**このWebUIに登録したすべてのブラウザから、追加したHostを操作できます。**

1. Hostで `iori-host invite` を実行するか、登録済みのiori Clientの「設定」→「Host」で対象のHostを選び、「デバイス」→「新しいデバイスを招待する」を選びます。
2. WebUIの「Hostに接続する」で「Hostの招待コード」欄に発行したコードを貼り付けて「次へ」を選びます。対応ブラウザでは「QRコードを読み取る」を選ぶと、カメラで招待を読み取れます。通常のLANではHTTPSが必要です。同じPCの `localhost` は例外です。
3. Hostと接続先を確認します。「iori-webのデバイス名」に、Hostのデバイス一覧に表示するWebUIサーバーの名前を入力し、「登録する」を選びます。この名前はすべての登録済みブラウザで共通です。

「このHostはすでに登録済みです」と表示されたら、「このHostを開く」（すでに開いている場合は「閉じる」）を選びます。再登録は不要です。接続先や名前を変更する場合だけ「接続先やデバイス名を更新する」を開き、内容を確認して「接続先と登録を更新する」を選びます。

別のHostを追加するには「設定」→「Host」→「iori Hostを追加する」を選びます。各Hostの登録は1回で済みます。

## ブラウザを管理する

### 2 台目以降のブラウザを登録する

1. Clientの「設定」→「モバイルとWebUI」または登録済みのブラウザの「設定」→「ブラウザ」で、「新しいブラウザを招待する」を選びます。
2. 追加するスマートフォンのカメラでQRコードを読み取るか、追加するブラウザで招待リンクを開きます。「デバイス名」を入力し、「登録」を選びます。Hostを追加し直す必要はありません。

「ブラウザ」で「登録を解除」を選ぶと、その登録を使っているブラウザやアプリが切断されます。**Safariからログイン情報を引き継いだ場合は、Safariとホーム画面のアプリの両方が切断されます。** 別々に管理したい場合は、ホーム画面のアプリに登録画面が表示されたときに、Safariとは別の招待で登録してください。

Host側で `iori-web` の登録を解除すると、すべてのブラウザからそのHostに接続できなくなります。

### 登録済みのブラウザがすべて使えなくなったとき

Clientでセットアップした場合は、「モバイルとWebUI」で使えなくなったブラウザの登録を解除し、「新しいブラウザを招待する」を選びます。

手動でセットアップした場合は、サーバーで次の操作を行います。起動中の `iori-web` と同じユーザー、同じデータフォルダーを使ってください。単体実行ファイルの場合は、展開したフォルダーで次のコマンドを実行します。Dockerの場合は、各コマンドの `./iori-web` を `docker exec iori-webui iori-web` に置き換えます。

1. `./iori-web browsers list` で登録済みのブラウザとIDを確認します。
2. 紛失したデバイスのブラウザは、`./iori-web browsers revoke <BROWSER_ID>` の `<BROWSER_ID>` を該当のIDに置き換えて登録を解除します。対象のブラウザごとに実行してください。
3. 最後の登録を解除した場合や、すでに登録が残っていない場合は、`./iori-web invite` で新しい招待を発行し、最初のブラウザと同じ手順で登録します。

## プッシュ通知

Web Pushに対応したブラウザで使えます。通常のLANではHTTPSが必要です。同じPCの `localhost` は例外です。

iOS・iPadOS 16.4以降では、[ホーム画面に追加した Web アプリでのみプッシュ通知を利用できます](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)。Safariで登録後に[ホーム画面に追加](#スマートフォンのホーム画面に追加する)し、そこからioriを開いてください。

1. デバイスごとに通知を受け取るブラウザで「設定」→「このブラウザ」→「通知」を開きます。
2. 「このブラウザでプッシュ通知を受け取る」（既定はオフ）をオンにし、ブラウザの確認画面で許可します。
3. Attention、完了と失敗、出力の繰り返し（実験的）から、受け取る通知を選びます。

そのブラウザで対象の会話やチームを前面に表示している間は、同じ対象のプッシュ通知を送りません。承認待ちや質問待ちなど、すぐに対応が必要な通知は優先して送信します。通知をタップすると、対象の会話やチームが開きます。

通知はブラウザに応じてAppleやGoogleなどのサーバーを経由します。`iori-web` からブラウザまで、通知の内容はエンドツーエンドで暗号化されます。通知には会話の一部が含まれ、ロック画面にも表示されることがあります。

## WebUI の制限

- **ポート転送** — ブラウザとサーバーで `localhost` が指すマシンが異なる場合があります。WebUIではHostのポートを転送できません。転送にはPCのiori Clientを使ってください。

  Webプレビューに対応するHostなら、ポートを転送せずにページを操作できます。Terminalの `localhost` リンクを押すと、Webプレビューのタブが開きます。既定ではオフなので、Hostごとに初回は「有効化して開く」または「インストールして開く」を選びます。ページはHostのブラウザで開きます。起動できないときは表示された理由を確認し、「再試行」または「別のブラウザを選ぶ」を押します。

  タブの共有は既定でオフです。「…」→「Agentと共有…」から同じworktreeで実行中のAgentを選び、「表示のみ」または「表示と操作」を選んで「共有」を押します。「表示と操作」では、Agentはログイン中のアカウントでページを操作できます。**どちらの権限でも、画面の内容や入力した値が共有先のAIサービスに送信されることがあります。**

  共有は15分で自動的に終了します。Clientが切断されても期限までは共有が続きます。すぐに終了するには「共有を停止」を選びます。ページ上での最初のクリック、タップ、キー入力でも共有が停止します。次の操作からページに反映されます。

  「…」→「このworktreeの閲覧データを消去」を選ぶと、対象のページを確認できます。消去すると、このworktreeのログイン状態とCookieが削除され、プレビューのタブが閉じます。

- **Files** — PCのブラウザで「新しいタブで開く」を選ぶと、元のFilesを残して別のタブで開きます。PCのiori Clientでは別のウィンドウが開きます。WebUIから外部エディターを起動できません。PDFなど表示できないファイルは「ダウンロード…」で保存できます。複数のファイルをアップロードするときは、同名のファイルのうち、置き換えたくないものの選択を解除します。

- **SSH による Host のインストール** — WebUIはSSHの認証情報を扱いません。PCのiori Clientを使ってください。

## iori-web を更新する

- **Clientまたは登録済みブラウザ** — 「設定」→「更新」を開きます。Hostが管理するWebUIは「Host · WebUI」の行で一緒に更新できます。「すべて更新」では操作中のWebUIを最後に更新します。Filesに未保存の編集がある場合は、保存してからページを再読み込みしてください。Dockerや手動で起動したWebUIでは「更新方法」を選びます。「ガイドを開く」でこの節を開けます。
- **単体実行ファイル** — `iori-web` を停止して実行ファイルを入れ替え、同じデータフォルダーで `./iori-web serve` を実行します。
- **Docker Compose** — 同じ `/data` ボリュームを使い、`compose.yaml` のあるフォルダーで `docker compose pull && docker compose up -d` を実行します。タグを指定した場合は、先に更新先のタグに変更してください。

更新後、ページと `iori-web` のバージョンが異なると表示されたら、未保存の下書きをコピーしてから「ページを再読み込み」を選びます。

## Nginx Proxy Manager・Caddy・nginx

Clientでは[「自分のHTTPS URL」](#ブラウザを招待する)で「リバースプロキシ」の配置を選びます。手動でセットアップする場合は、手順1の代わりにここでHTTPSを設定し、手順2の `--public-url` にそのURLを指定します。

`iori-web` はHTTP接続だけを受け付けるため、リバースプロキシでHTTPS接続を受け、HTTPで転送します。

ブラウザが信頼する証明書を用意します。ネットワーク内のDNS名がリバースプロキシを指すように設定し、接続元をLANまたはVPNに制限してください。例のドメイン名、ポート番号、証明書のパスは自分の環境に合わせて変更します。

以下の転送先 `127.0.0.1:8787` は「同じマシン」の例です。「別のマシン」では、`127.0.0.1` をWebUIを動かすマシンのLANまたはVPN内のIPアドレスに置き換えます。転送先に `0.0.0.0` は指定しないでください。ファイアウォールでWebUIのポートへの接続をプロキシからだけ許可してください。

`iori-web` は `X-Forwarded-*` を参照しません。`Host` ヘッダーは1つだけ必要で、WebUIのURLのホスト名とポート番号（既定以外の場合）に完全に一致する必要があります。`Host` をそのまま転送し、`/ws` でWebSocketへの切り替え（Upgrade）を許可します。

### Nginx Proxy Manager（NPM）

「Hosts」→「Proxy Hosts」→「Add Proxy Host」を選びます。

1. **Details** タブで次の項目を設定します。
   - **Domain Names** にブラウザで開くドメイン名（`iori.example.com` など）を入力します。
   - **Scheme** は **`http`** を選びます。
   - **Forward Hostname / IP** には転送先のIPアドレスか、そのアドレスを指すホスト名を入力します。NPMが別のコンテナーで動作する場合、`127.0.0.1` はNPM自身を指すので、NPMから接続できるサーバーのアドレスを使ってください。
   - **Forward Port** に、Clientに表示されたポート番号を入力します。Dockerでは `compose.yaml` の `ports:` で指定した左側のポート番号を使います。上の例では `8787`、`"0.0.0.0:8793:8787"` なら `8793` です。単体実行ファイルの場合は `--listen` のポート番号を指定します。
   - **Websockets Support** を**オン**にします。
2. **SSL** タブで証明書を選び、**Force SSL** を**オン**にします。
3. **Advanced** タブの **Custom Nginx Configuration** は空のままにします。**下の nginx 用の `server { ... }` ブロックは貼り付けないでください。** 大きなファイルのアップロードでエラー 413が発生する場合だけ、`client_max_body_size 2m;` の1行を追加します。
4. 「Save」を選びます。

### Caddy

[Caddy のリバースプロキシ](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)は、次の設定で `Host` をそのままHTTPで転送し、WebSocketへの切り替えも自動で処理します。`Caddyfile` に追加してください。

```caddyfile
iori.example.com {
    tls /etc/ssl/iori/fullchain.pem /etc/ssl/iori/privkey.pem
    reverse_proxy 127.0.0.1:8787
}
```

### nginx

`http` ブロックに次の設定を追加します。`/ws` には [WebSocket 用のヘッダー](https://nginx.org/en/docs/http/websocket.html)を明示的に指定します。分割してアップロードするファイルを受け取れるように、[`client_max_body_size`](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size) を `2m` に引き上げます。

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

## LAN 内で HTTP を使う場合

HTTPで接続できるのは `--public-url http://...` を明示した場合だけです。通信が暗号化されず、盗聴されるおそれがあります。LAN内のアドレスにHTTPで接続すると、ブラウザは[安全な接続環境（Secure Context）](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts)とみなさず、PWAのインストール、プッシュ通知、カメラによるQRコード読み取り、クリップボードの読み取りを制限します。同じマシンの`localhost`・`127.0.0.1`・`[::1]`は例外で、ブラウザの登録画面にもHTTPの警告は表示されません。
