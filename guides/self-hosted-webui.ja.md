# セルフホスト WebUI

[English](self-hosted-webui.md)

PC や Android のブラウザから iori Host を操作できます。WebUI をアプリ（PWA）としてインストールすることもできます。iOS・iPadOS には今後対応する予定です。

WebUI サーバーの `iori-web` は [iori Host](../README.ja.md#2-iori-host-をインストールする) とは別にインストールします。Host と同じ PC か、各 Host に接続できるサーバーで常時起動しておきます。ブラウザから接続できるのは `iori-web` の起動中だけです。

1 つの `iori-web` に複数の Host とブラウザを登録できます。**登録したどのブラウザからも、すべての登録済み Host を操作できます。**

> **WebUI をインターネットに直接公開しないでください。** 自宅の LAN や Tailscale などの VPN を使い、信頼できるネットワーク内に接続を制限してください。
>
> **データフォルダーを保護してください。** このフォルダーを読み取れるユーザーは、登録済みのすべての Host を操作できます。マシンを共有している場合は、`iori-web` を実行するユーザーだけがアクセスできるように OS の権限を設定してください。Docker の `/data` ボリュームも同様です。

## HTTPS を設定する

`iori-web` が直接受け付けるのは HTTP 接続だけです。ブラウザからの HTTPS 接続はリバースプロキシで受け、`iori-web` に転送します。

- **[Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)** を使うと簡単に設定できます。サーバーと手元のデバイスを同じ tailnet（Tailscale のネットワーク）に接続します。サーバーで次のコマンドを実行し、HTTPS の有効化を求められたら画面の案内に従います。

  ```sh
  tailscale serve --bg 8787
  ```

- **[Nginx Proxy Manager・Caddy・nginx](#nginx-proxy-managercaddynginx)** などを使う場合は、ネットワーク内の DNS 名とブラウザが信頼する証明書を用意します。**`Host` ヘッダーをそのまま転送し、WebSocket を有効にしてください。**

以降の例では、`https://iori.example.com` を Tailscale Serve が表示した HTTPS の URL か、リバースプロキシに設定した URL に置き換えます。`--public-url` にはブラウザで開く URL を正確に指定します。既定以外のポート番号は含め、パスやクエリ、フラグメント（`#` 以降）は省きます。

## iori-web をインストールして起動する

次のどちらかの方法を選びます。初回は起動前に `config set` で設定を保存します。後から設定を変更するときは、先に `iori-web` を停止してください。

### 単体実行ファイル（Docker 不要）

[GitHub Releases](https://github.com/ioriapp/iori/releases) から `iori-web-linux-x64.tar.gz` または `iori-web-windows-x64.zip` をダウンロードし、展開したフォルダーで次のコマンドを実行します。Windows の PowerShell では、`./iori-web` を `.\iori-web.exe` に置き換えてください。

プロキシが別のマシンやコンテナーで動作する場合は、`--listen` の `127.0.0.1` をサーバーの LAN 内の IP アドレスに置き換え、プロキシからの接続だけを許可してください。

```sh
./iori-web config set --public-url https://iori.example.com --listen 127.0.0.1:8787
./iori-web serve
```

`serve` は起動したままにします。データフォルダーの既定の場所は、Linux では `~/.local/share/iori-web`（`XDG_DATA_HOME` を設定している場合は `$XDG_DATA_HOME/iori-web`）、Windows では `%LOCALAPPDATA%\iori-web` です。`--data-dir` で変更する場合は、すべてのコマンドに同じフォルダーを指定します。

### Docker Compose

公式イメージは `linux/amd64` と `linux/arm64` に対応しています。WebUI を含む安定バージョンの公開までは、開発バージョン（pre-release）を使います。**開発バージョンでは、下の例の `latest` を [GitHub Releases](https://github.com/ioriapp/iori/releases) のタグ（`vX.Y.Z`）に置き換えてください。**

この例では、Docker ホスト（Docker を実行するマシン）からのみ `127.0.0.1:8787` に接続できます。必要に応じて `ports:` の設定を変更します。

- **8787 番ポートが使用中の場合**は、2 つのポート番号のうち**左側（ホスト側）だけ**を変更します。たとえば `"127.0.0.1:8793:8787"` にすると、プロキシの転送先は `127.0.0.1:8793` です。Tailscale Serve では `tailscale serve --bg 8793` を使います。右側のポートとコンテナー内の `--listen 0.0.0.0:8787` は変更しません。
- **プロキシが別のマシンや別のコンテナーで動作する場合**は、たとえば `"0.0.0.0:8793:8787"` を指定します。`0.0.0.0` は Docker ホストのすべての IPv4 アドレスで接続を受け付けるため、[公開するポート](https://docs.docker.com/engine/network/port-publishing/)への接続はプロキシからだけ許可してください。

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

2. `compose.yaml` を保存したフォルダーで、次のコマンドを実行して設定を保存します。`https://iori.example.com` はブラウザで開く URL に置き換えます。

   ```sh
   docker compose run --rm web config set --public-url https://iori.example.com --listen 0.0.0.0:8787
   ```

3. 同じフォルダーで `iori-web` を起動します。

   ```sh
   docker compose up -d
   ```

設定、鍵、登録情報を引き継ぐため、更新後も同じ `/data` ボリュームを使います。コンテナーは一般ユーザー（UID・GID は `10001:10001`）で動作します。マシン上のフォルダーを直接マウントする場合は、所有者とグループをこの値に合わせ、権限を `0700` に設定してください。

<details>
<summary>ソースからビルドする場合</summary>

Node.js 24 と pnpm 11 を用意し、リポジトリのルートで次のコマンドを実行します。

```sh
pnpm install --frozen-lockfile
pnpm --filter @iori/client build:web
docker build -f apps/web/Dockerfile -t iori-web:local .
```

上の手順 1 で `image: iori-web:local` を指定し、手順 2、3 で設定を保存して起動します。

</details>

## ブラウザを登録して Host を追加する

### 最初のブラウザを登録する

**PC のブラウザを経由せず、1 台目からスマートフォンを登録できます。** サーバーで次のいずれかのコマンドを実行します。

- **単体実行ファイル** — 同じユーザーで別の Terminal を開き、`./iori-web invite` を実行します。
- **Docker** — `docker exec iori-webui iori-web invite` を実行し、**起動中のコンテナー**（上の例では `iori-webui`）から招待を発行します。別のコンテナーを起動しても発行できません。

招待コード、招待リンク、QR コードが表示されます。いずれも同じ招待で、発行から 10 分間、1 回だけ使えます。ほかの人には見せないでください。

1. スマートフォンのカメラで QR コードを読み取り、表示されたリンクを開きます。PC で登録するときや QR コードが表示されないときは、登録するブラウザで招待リンクを開きます。
2. 「このブラウザを登録」で、「デバイス名」にブラウザを見分けやすい名前を入力し、「登録」を選びます。

### Host を追加する

1. Host で `iori-host invite` を実行するか、登録済みの iori Client で「デバイス」→「新しいデバイスを招待する」を選びます。
2. Host の招待コードを WebUI の「Hostに接続する」に貼り付けて「次へ」を選びます。HTTPS 環境では「QRコードを読み取る」からカメラで読み取ることもできます。
3. Host と接続先を確認します。「このデバイスの名前」に、Host のデバイス一覧に表示する WebUI サーバーの名前を入力し、「登録する」を選びます。この名前はすべての登録済みブラウザで共通です。

別の Host を追加するには「設定」→「Host」→「iori Hostを追加する」を選びます。各 Host の登録は 1 回で済みます。

### 2 台目以降のブラウザを登録する

1. 登録済みのブラウザで「設定」→「このデバイス」→「ブラウザ」を開き、「新しいブラウザを招待する」を選びます。
2. 追加するスマートフォンのカメラで QR コードを読み取るか、追加するブラウザで招待リンクを開きます。「デバイス名」を入力し、「登録」を選びます。Host を追加し直す必要はありません。

ブラウザを個別に切断するには、「ブラウザ」の設定で「登録を解除」を選びます。Host 側で `iori-web` の登録を解除すると、すべてのブラウザからその Host に接続できなくなります。

## プッシュ通知

プッシュ通知は既定でオフです。利用には HTTPS が必要です。通知を受け取るブラウザごとに「設定」→「このデバイス」→「通知」を開き、プッシュ通知をオンにして、ブラウザの確認画面で許可します。

iOS・iPadOS では、[ホーム画面に追加した Web アプリでのみプッシュ通知を利用できます](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)。Safari でホーム画面に追加し、そこから開いてください。

通知はブラウザに応じて Apple や Google などのサーバーを経由します。`iori-web` からブラウザまで、通知の内容はエンドツーエンドで暗号化されます。通知には会話の一部が含まれ、ロック画面にも表示されることがあります。

## WebUI の制限

- **ポート転送** — ブラウザとサーバーで `localhost` が指すマシンが異なる場合があります。WebUI では Host のポートを転送できません。転送には PC の iori Client を使ってください。

  Webプレビューに対応する Host なら、ポートを転送せずにページを操作できます。Terminal の `localhost` リンクを押すと、Webプレビューのタブが開きます。既定ではオフなので、Host ごとに初回は「有効化して開く」または「インストールして開く」を選びます。ページは Host のブラウザで開きます。

- **SSH による Host のインストール** — WebUI は SSH の認証情報を扱いません。PC の iori Client を使ってください。

- **更新** — WebUI には Client の自己更新機能がありません。実行ファイルまたはコンテナーイメージを入れ替え、同じデータフォルダーを使って `iori-web` を再起動します。

## Nginx Proxy Manager・Caddy・nginx

ネットワーク内の DNS 名がリバースプロキシを指すように設定し、接続元を LAN または VPN に制限してください。以下の例の名前、転送先、証明書のパスは自分の環境に合わせて変更します。

`iori-web` は `X-Forwarded-*` を参照しません。`Host` ヘッダーは 1 つだけ必要で、`--public-url` のホスト名とポート番号（既定以外の場合）に完全に一致する必要があります。`Host` をそのまま転送し、`/ws` で WebSocket への切り替え（Upgrade）を許可します。

### Nginx Proxy Manager（NPM）

「Hosts」→「Proxy Hosts」→「Add Proxy Host」を選びます。

1. **Details** タブで次の項目を設定します。
   - **Domain Names** にブラウザで開くドメイン名（`iori.example.com` など）を入力します。
   - **Scheme** は **`http`** を選びます。
   - **Forward Hostname / IP** に `iori-web` を実行するマシンのホスト名か IP アドレスを入力します。NPM が別のコンテナーで動作する場合、`127.0.0.1` は NPM 自身を指すので、NPM から接続できるサーバーのアドレスを使ってください。
   - **Forward Port** に、`compose.yaml` の `ports:` で指定した左側のポート番号を入力します。上の例では `8787`、`"0.0.0.0:8793:8787"` なら `8793` です。単体実行ファイルの場合は `--listen` のポート番号を指定します。
   - **Websockets Support** を**オン**にします。
2. **SSL** タブで証明書を選び、**Force SSL** を**オン**にします。
3. **Advanced** タブの **Custom Nginx Configuration** は空のままにします。**下の nginx 用の `server { ... }` ブロックは貼り付けないでください。** 大きなファイルのアップロードでエラー 413 が発生する場合だけ、`client_max_body_size 2m;` の 1 行を追加します。
4. 「Save」を選びます。

### Caddy

[Caddy のリバースプロキシ](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)は、次の設定で `Host` をそのまま HTTP で転送し、WebSocket への切り替えも自動で処理します。`Caddyfile` に追加してください。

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

HTTP で接続できるのは `--public-url http://...` を明示した場合だけです。通信が暗号化されず、盗聴されるおそれがあります。LAN 内のアドレスに HTTP で接続すると、ブラウザは[安全な接続環境（Secure Context）](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts)とみなさず、PWA のインストール、プッシュ通知、カメラによる QR コード読み取り、クリップボードの読み取りを制限します。`localhost` や `127.0.0.1` などのローカルアドレスは例外です。
