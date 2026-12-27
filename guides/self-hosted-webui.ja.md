# セルフホスト WebUI

[English](self-hosted-webui.md)

PC・Android・iPhoneのブラウザでiori Hostを操作できます。スマートフォンではWebUIをホーム画面に追加してアプリ（PWA）としても使えます。

まず、[PC アプリ](getting-started.ja.md#2-同じ-pc-に-iori-host-をセットアップする)または[コマンド](getting-started.ja.md#コマンドでインストールする)でiori Hostをインストールします。WebUIサーバーの `iori-web` は別途、下の手順でインストールします。Hostと同じPCか、各Hostに接続できるサーバーで常時起動しておきます。ブラウザから接続できるのは `iori-web` の起動中だけです。

MacでHostを動かす場合も、`iori-web` はDockerか、Hostに接続できるWindows・Linuxのマシンで起動します。

1つの `iori-web` に複数のHostとブラウザを登録できます。**登録したどのブラウザからも、すべての登録済み Host を操作できます。**

> **WebUI をインターネットに直接公開しないでください。** 自宅の LAN や Tailscale などの VPN を使い、信頼できるネットワーク内に接続を制限してください。
>
> **データフォルダーを保護してください。** このフォルダーを読み取れるユーザーは、登録済みのすべての Host を操作できます。マシンを共有している場合は、`iori-web` を実行するユーザーだけがアクセスできるように OS の権限を設定してください。Docker の `/data` ボリュームも同様です。

## Android アプリから移行する

APKの配布は終了しました。Hostで実行中の作業はそのまま続けられます。アプリの登録や下書き、通知設定はWebUIに移行されないため、必要な下書きは先にコピーしてください。

1. 下の手順で `iori-web` を起動し、スマートフォンのブラウザを登録します。
2. Hostから新しい招待を発行してWebUIにHostを追加し、同じ会話を開けることを確認します。すでにWebUIに追加済みのHostはそのまま使えます。
3. 通知が必要な場合は[プッシュ通知](#プッシュ通知)を有効にします。旧アプリを使わなくなったら、Hostの「デバイス」で旧アプリの登録だけを解除します。

## HTTPS を設定する

`iori-web` が直接受け付けるのはHTTP接続だけです。ブラウザからのHTTPS接続はリバースプロキシで受け、`iori-web` に転送します。

- **[Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)** を使うと簡単に設定できます。サーバーと手元のデバイスを同じtailnet（Tailscaleのネットワーク）に接続します。サーバーで次のコマンドを実行し、HTTPSの有効化を求められたら画面の案内に従います。

  ```sh
  tailscale serve --bg 8787
  ```

- **[Nginx Proxy Manager・Caddy・nginx](#nginx-proxy-managercaddynginx)** などを使う場合は、ネットワーク内のDNS名とブラウザが信頼する証明書を用意します。**`Host` ヘッダーをそのまま転送し、WebSocket を有効にしてください。**

以降の例では、`https://iori.example.com` をTailscale Serveが表示したHTTPSのURLか、リバースプロキシに設定したURLに置き換えます。`--public-url` にはブラウザで開くURLを正確に指定します。既定以外のポート番号は含め、パスやクエリ、フラグメント（`#` 以降）は省きます。

## iori-web をインストールして起動する

次のどちらかの方法を選びます。初回は起動前に `config set` で設定を保存します。後から設定を変更するときは、先に `iori-web` を停止してください。

### 単体実行ファイル（Docker 不要）

[GitHub Releases](https://github.com/ioriapp/iori/releases) から `iori-web-linux-x64.tar.gz` または `iori-web-windows-x64.zip` をダウンロードし、展開したフォルダーで次のコマンドを実行します。WindowsのPowerShellでは、`./iori-web` を `.\iori-web.exe` に置き換えてください。

プロキシが別のマシンやコンテナーで動作する場合は、`--listen` の `127.0.0.1` をサーバーのLAN内のIPアドレスに置き換え、プロキシからの接続だけを許可してください。

```sh
./iori-web config set --public-url https://iori.example.com --listen 127.0.0.1:8787
./iori-web serve
```

`serve` は起動したままにします。Linuxのデータフォルダーは既定で `~/.local/share/iori-web` です。`XDG_DATA_HOME` を設定している場合は `$XDG_DATA_HOME/iori-web` です。Windowsでは `%LOCALAPPDATA%\iori-web` です。`--data-dir` で変更する場合は、すべてのコマンドに同じフォルダーを指定します。

### Docker Compose

公式イメージは `linux/amd64` と `linux/arm64` に対応しています。安定バージョンには下の例の `latest` を使います。開発バージョン（pre-release）を試す場合は、`latest` を [GitHub Releases](https://github.com/ioriapp/iori/releases) の対象のタグ（`vX.Y.Z`）に置き換えます。

この例では、Dockerホスト（Dockerを実行するマシン）からのみ `127.0.0.1:8787` に接続できます。必要に応じて `ports:` の設定を変更します。

- **8787 番ポートが使用中の場合**は、2つのポート番号のうち**左側（ホスト側）だけ**を変更します。たとえば `"127.0.0.1:8793:8787"` にすると、プロキシの転送先は `127.0.0.1:8793` です。Tailscale Serveでは `tailscale serve --bg 8793` を使います。右側のポートとコンテナー内の `--listen 0.0.0.0:8787` は変更しません。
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

2. `compose.yaml` を保存したフォルダーで、次のコマンドを実行して設定を保存します。`https://iori.example.com` はブラウザで開くURLに置き換えます。

   ```sh
   docker compose run --rm web config set --public-url https://iori.example.com --listen 0.0.0.0:8787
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

## ブラウザを登録して Host を追加する

### スマートフォンのホーム画面に追加する

アプリとして使う場合は、ブラウザを登録する前に、`--public-url` に指定したHTTPSのURLを開きます。

- **iPhone**　[Safariの「共有」→「ホーム画面に追加」](https://support.apple.com/ja-jp/guide/iphone/iphea86e5236/ios)を選び、「ウェブアプリとして開く」をオンにして「追加」をタップします。
- **Android**　Chromeのメニューから「ホーム画面に追加」を選び、画面の案内に従います。

ホーム画面のアイコンからWebUIを開き、次の手順で発行した**ブラウザの招待コード**を入力します。すでにSafariなどで登録済みでも、ホーム画面から開いたときに登録を求められたら、[別のブラウザとして招待](#2-台目以降のブラウザを登録する)してください。

### 最初のブラウザを登録する

**PCのブラウザを経由せず、1台目からスマートフォンを登録できます。** サーバーで次のいずれかのコマンドを実行します。

- **単体実行ファイル** — 同じユーザーで別のTerminalを開き、`./iori-web invite` を実行します。
- **Docker** — `docker exec iori-webui iori-web invite` を実行し、**起動中のコンテナー**（上の例では `iori-webui`）から招待を発行します。別のコンテナーを起動しても発行できません。

招待コード、招待リンク、QRコードが表示されます。いずれも同じ招待で、発行から10分間、1回だけ使えます。ほかの人には見せないでください。

1. スマートフォンのカメラでQRコードを読み取り、表示されたリンクを開きます。PCで登録するときやQRコードが表示されないときは、登録するブラウザで招待リンクを開きます。手動で入力するには、`--public-url` に指定したURLを開き、「招待コード」にブラウザの招待コードを入力します。
2. 「このブラウザを登録」で、「デバイス名」にブラウザを見分けやすい名前を入力し、「登録」を選びます。

### Host を追加する

1. Hostで `iori-host invite` を実行するか、登録済みのiori Clientで「デバイス」→「新しいデバイスを招待する」を選びます。
2. Hostの招待コードをWebUIの「Hostに接続する」に貼り付けて「次へ」を選びます。対応ブラウザでは「QRコードを読み取る」を選ぶと、カメラで招待を読み取れます。通常のLANではHTTPSが必要です。同じPCの `localhost` は例外です。
3. Hostと接続先を確認します。「iori-webのデバイス名」に、Hostのデバイス一覧に表示するWebUIサーバーの名前を入力し、「登録する」を選びます。この名前はすべての登録済みブラウザで共通です。

「このHostはすでに登録済みです」と表示されたら、「このHostを開く」（すでに開いている場合は「閉じる」）を選びます。再登録は不要です。接続先や名前を変更する場合だけ「接続先やデバイス名を更新する」を開き、内容を確認して「接続先と登録を更新する」を選びます。

別のHostを追加するには「設定」→「Host」→「iori Hostを追加する」を選びます。各Hostの登録は1回で済みます。

### 2 台目以降のブラウザを登録する

1. 登録済みのブラウザで「設定」→「このデバイス」→「ブラウザ」を開き、「新しいブラウザを招待する」を選びます。
2. 追加するスマートフォンのカメラでQRコードを読み取るか、追加するブラウザで招待リンクを開きます。「デバイス名」を入力し、「登録」を選びます。Hostを追加し直す必要はありません。

ブラウザを個別に切断するには、「ブラウザ」の設定で「登録を解除」を選びます。Host側で `iori-web` の登録を解除すると、すべてのブラウザからそのHostに接続できなくなります。

### 登録済みのブラウザがすべて使えなくなったとき

サーバーで、起動中の `iori-web` と同じユーザー、同じデータフォルダーを使って操作します。単体実行ファイルの場合は、展開したフォルダーで次のコマンドを実行します。Dockerの場合は、各コマンドの `./iori-web` を `docker exec iori-webui iori-web` に置き換えます。

1. `./iori-web browsers list` で登録済みのブラウザとIDを確認します。
2. 紛失したデバイスのブラウザは、`./iori-web browsers revoke <BROWSER_ID>` の `<BROWSER_ID>` を該当のIDに置き換えて登録を解除します。対象のブラウザごとに実行してください。
3. 最後の登録を解除した場合や、すでに登録が残っていない場合は、`./iori-web invite` で新しい招待を発行し、最初のブラウザと同じ手順で登録します。

## プッシュ通知

Web Pushに対応したブラウザで使えます。通常のLANではHTTPSが必要です。同じPCの `localhost` は例外です。

1. デバイスごとに通知を受け取るブラウザで「設定」→「このデバイス」→「通知」を開きます。
2. 「このブラウザでプッシュ通知を受け取る」（既定はオフ）をオンにし、ブラウザの確認画面で許可します。
3. Attention、完了と失敗、出力の繰り返し（実験的）から、受け取る通知を選びます。

そのブラウザで対象の会話やチームを前面に表示している間は、同じ対象のプッシュ通知を送りません。承認待ちや質問待ちなど、すぐに対応が必要な通知は優先して送信します。通知をタップすると、対象の会話やチームが開きます。

iOS・iPadOS 16.4以降では、[ホーム画面に追加した Web アプリでのみプッシュ通知を利用できます](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)。Safariでホーム画面に追加し、そこから開く必要があります。

通知はブラウザに応じてAppleやGoogleなどのサーバーを経由します。`iori-web` からブラウザまで、通知の内容はエンドツーエンドで暗号化されます。通知には会話の一部が含まれ、ロック画面にも表示されることがあります。

## WebUI の制限

- **ポート転送** — ブラウザとサーバーで `localhost` が指すマシンが異なる場合があります。WebUIではHostのポートを転送できません。転送にはPCのiori Clientを使ってください。

  Webプレビューに対応するHostなら、ポートを転送せずにページを操作できます。Terminalの `localhost` リンクを押すと、Webプレビューのタブが開きます。既定ではオフなので、Hostごとに初回は「有効化して開く」または「インストールして開く」を選びます。ページはHostのブラウザで開きます。

  タブの共有は既定でオフです。「…」→「Agentと共有…」から同じworktreeで実行中のAgentを選び、「表示のみ」または「表示と操作」を選んで「共有」を押します。「表示と操作」では、Agentはログイン中のアカウントでページを操作できます。**どちらの権限でも、画面の内容や入力した値が共有先のAIサービスに送信されることがあります。**

  共有は15分で自動的に終了します。Clientが切断されても期限までは共有が続きます。すぐに終了するには「共有を停止」を選びます。ページ上での最初のクリック、タップ、キー入力でも共有が停止します。次の操作からページに反映されます。

- **Files** — PCのブラウザで「新しいタブで開く」を選ぶと、元のFilesを残して別のタブで開きます。PCのiori Clientでは別のウィンドウが開きます。WebUIから外部エディターを起動できません。

- **SSH による Host のインストール** — WebUIはSSHの認証情報を扱いません。PCのiori Clientを使ってください。

## iori-web を更新する

- **単体実行ファイル** — `iori-web` を停止して実行ファイルを入れ替え、同じデータフォルダーで `./iori-web serve` を実行します。
- **Docker Compose** — 同じ `/data` ボリュームを使い、`compose.yaml` のあるフォルダーで `docker compose pull && docker compose up -d` を実行します。タグを指定した場合は、先に更新先のタグに変更してください。

更新後、ページと `iori-web` のバージョンが異なると表示されたら、未保存の下書きをコピーしてから「ページを再読み込み」を選びます。

## Nginx Proxy Manager・Caddy・nginx

ネットワーク内のDNS名がリバースプロキシを指すように設定し、接続元をLANまたはVPNに制限してください。以下の例の名前、転送先、証明書のパスは自分の環境に合わせて変更します。

`iori-web` は `X-Forwarded-*` を参照しません。`Host` ヘッダーは1つだけ必要で、`--public-url` のホスト名とポート番号（既定以外の場合）に完全に一致する必要があります。`Host` をそのまま転送し、`/ws` でWebSocketへの切り替え（Upgrade）を許可します。

### Nginx Proxy Manager（NPM）

「Hosts」→「Proxy Hosts」→「Add Proxy Host」を選びます。

1. **Details** タブで次の項目を設定します。
   - **Domain Names** にブラウザで開くドメイン名（`iori.example.com` など）を入力します。
   - **Scheme** は **`http`** を選びます。
   - **Forward Hostname / IP** に `iori-web` を実行するマシンのホスト名かIPアドレスを入力します。NPMが別のコンテナーで動作する場合、`127.0.0.1` はNPM自身を指すので、NPMから接続できるサーバーのアドレスを使ってください。
   - **Forward Port** に、`compose.yaml` の `ports:` で指定した左側のポート番号を入力します。上の例では `8787`、`"0.0.0.0:8793:8787"` なら `8793` です。単体実行ファイルの場合は `--listen` のポート番号を指定します。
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

HTTPで接続できるのは `--public-url http://...` を明示した場合だけです。通信が暗号化されず、盗聴されるおそれがあります。LAN内のアドレスにHTTPで接続すると、ブラウザは[安全な接続環境（Secure Context）](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts)とみなさず、PWAのインストール、プッシュ通知、カメラによるQRコード読み取り、クリップボードの読み取りを制限します。`localhost` や `127.0.0.1` などのローカルアドレスは例外です。
