# セルフホスト WebUI

[English](self-hosted-webui.md)

PC や Android のブラウザーから iori Host を操作できます。WebUI をアプリ（PWA）としてインストールすることもできます。iOS・iPadOS には今後対応する予定です。

WebUI サーバーの `iori-web` は [iori Host](../README.ja.md#2-iori-host-をインストールする) とは別にインストールします。Host と同じ PC か、各 Host に接続できるサーバーで常時起動しておきます。ブラウザーから接続できるのは `iori-web` の起動中だけです。

1 つの `iori-web` に複数の Host とブラウザーを登録できます。**登録したどのブラウザーからも、すべての登録済み Host を操作できます。**

> **WebUI をインターネットに直接公開しないでください。** 自宅の LAN や Tailscale などの VPN を使い、信頼できるネットワーク内に接続を制限してください。
>
> **データフォルダーを保護してください。** このフォルダーを読み取れるユーザーは、登録済みのすべての Host を操作できます。マシンを共有している場合は、`iori-web` を実行するユーザーだけがアクセスできるように OS の権限を設定してください。Docker の `/data` ボリュームも同様です。

## HTTPS を設定する

`iori-web` 自体は HTTP にのみ対応しています。同じマシンでリバースプロキシを起動し、ブラウザーからの HTTPS 接続を受け付けて `127.0.0.1:8787` に転送します。設定が簡単な [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) がおすすめです。ネットワーク内で使う DNS 名とブラウザーが信頼する証明書があれば、[Caddy または nginx](#caddy-または-nginx) も使えます。

Tailscale Serve を使う場合は、サーバーと手元のデバイスを同じ tailnet（Tailscale のネットワーク）に接続します。サーバーで次のコマンドを実行し、HTTPS の有効化を求められたら画面の案内に従います。

```sh
tailscale serve --bg 8787
```

以降の例では、`https://iori.example.com` を Tailscale Serve が表示した HTTPS の URL か、リバースプロキシに設定した URL に置き換えます。`--public-url` にはブラウザーで開く URL を正確に指定します。既定以外のポート番号は含め、パスやクエリ、フラグメント（`#` 以降）は省きます。

## iori-web をインストールして起動する

次のどちらかの方法を選びます。初回は起動前に `config set` で設定を保存します。後から設定を変更するときは、先に `iori-web` を停止してください。

### 単体実行ファイル（Docker 不要）

[GitHub Releases](https://github.com/ioriapp/iori/releases) から `iori-web-linux-x64.tar.gz` または `iori-web-windows-x64.zip` をダウンロードし、展開したフォルダーで次のコマンドを実行します。Windows の PowerShell では、`./iori-web` を `.\iori-web.exe` に置き換えてください。

```sh
./iori-web config set --public-url https://iori.example.com --listen 127.0.0.1:8787
./iori-web serve
```

`serve` は起動したままにします。データフォルダーの既定の場所は、Linux では `~/.local/share/iori-web`（`XDG_DATA_HOME` を設定している場合は `$XDG_DATA_HOME/iori-web`）、Windows では `%LOCALAPPDATA%\iori-web` です。`--data-dir` で変更する場合は、すべてのコマンドに同じフォルダーを指定します。

### Docker Compose

公式イメージは `linux/amd64` と `linux/arm64` に対応しています。安定バージョンには `latest` を使います。開発バージョン（pre-release）を使う場合は、`latest` を該当するタグ（`vX.Y.Z`）に置き換えます。次の内容を `compose.yaml` に保存します。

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

設定、鍵、登録情報を引き継ぐため、更新後も同じ `/data` ボリュームを使います。コンテナーは一般ユーザー（UID・GID は `10001:10001`）で動作します。マシン上のフォルダーを直接マウントする場合は、所有者とグループをこの値に合わせ、権限を `0700` に設定してください。

ソースからビルドする場合は、Node.js 24 と pnpm 11 を用意して、リポジトリのルートで次のコマンドを実行します。`compose.yaml` には `image: iori-web:local` を指定します。

```sh
pnpm install --frozen-lockfile
pnpm --filter @iori/client build:web
docker build -f apps/web/Dockerfile -t iori-web:local .
```

`compose.yaml` を保存したフォルダーで次のコマンドを実行し、設定を保存して起動します。コンテナー内ではすべてのネットワークインターフェースで接続を受け付けますが、Docker がポートを公開するのは同じマシン内だけです。

```sh
docker compose run --rm web config set --public-url https://iori.example.com --listen 0.0.0.0:8787
docker compose up -d
```

## ブラウザーを登録して Host を追加する

サーバーでブラウザーの招待リンクを発行します。

- **単体実行ファイル** — 同じユーザーで別の Terminal を開き、`./iori-web invite` を実行します。
- **Docker** — サーバーで `docker exec iori-webui iori-web invite` を実行し、**起動中のコンテナー**（上の例では `iori-webui`）から発行します。別のコンテナーを起動しても発行できません。

1. 出力の 2 行目にあるリンクを、登録するブラウザーで開きます。リンクは発行から 10 分間、1 回だけ使えます。ほかの人には知らせないでください。「デバイス名」を入力し、「登録」を選びます。
2. Host で `iori-host invite` を実行するか、登録済みの iori Client で「デバイス」→「新しいデバイスを招待する」を選びます。
3. Host の招待コードを WebUI の「Hostに接続する」に貼り付けます。「次へ」を選び、Host と接続先を確認して「登録する」を選びます。

別の Host を追加するには「設定」→「Host」→「iori Hostを追加する」を選びます。各 Host の登録は 1 回で済みます。

別のブラウザーを追加するには、登録済みのブラウザーで「設定」→「このデバイス」→「ブラウザー」を開き、「新しいブラウザーを招待する」を選びます。ブラウザーを個別に切断するには、同じ画面で「登録を解除」を選びます。Host 側で `iori-web` の登録を解除すると、すべてのブラウザーからその Host に接続できなくなります。

## プッシュ通知

プッシュ通知は既定でオフです。利用には HTTPS が必要です。通知を受け取るブラウザーごとに「設定」→「このデバイス」→「通知」を開き、プッシュ通知をオンにして、ブラウザーの確認画面で許可します。

iOS・iPadOS では、[ホーム画面に追加した Web アプリでのみプッシュ通知を利用できます](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)。Safari でホーム画面に追加し、そこから開いてください。

通知はブラウザーに応じて Apple や Google などのサーバーを経由します。`iori-web` からブラウザーまで、通知の内容はエンドツーエンドで暗号化されます。通知には会話の一部が含まれ、ロック画面にも表示されることがあります。

## WebUI の制限

- **ポート転送** — ブラウザーとサーバーで `localhost` が指すマシンが異なる場合があります。WebUI では Host のポートを転送できません。`localhost` のリンクは PC の iori Client で開いてください。
- **SSH による Host のインストール** — WebUI は SSH の認証情報を扱いません。PC の iori Client を使ってください。
- **更新** — WebUI には Client の自己更新機能がありません。実行ファイルまたはコンテナーイメージを入れ替え、同じデータフォルダーを使って `iori-web` を再起動します。

## Caddy または nginx

ネットワーク内の DNS 名がサーバーを指すように設定します。以下の例の名前と証明書のパスを自分の環境に合わせて変更し、接続元を LAN または VPN に制限してください。

`iori-web` は `X-Forwarded-*` を参照しません。`Host` ヘッダーは 1 つだけ必要で、`--public-url` のホスト名とポート番号（既定以外の場合）に完全に一致する必要があります。`Host` をそのまま転送し、`/ws` で WebSocket への切り替え（Upgrade）を許可します。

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

HTTP で接続できるのは `--public-url http://...` を明示した場合だけです。通信が暗号化されず、盗聴されるおそれがあります。LAN 内のアドレスに HTTP で接続すると、ブラウザーは[安全な接続環境（Secure Context）](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts)とみなさず、PWA のインストール、プッシュ通知、クリップボードの読み取りを制限します。`localhost` や `127.0.0.1` などのローカルアドレスは例外です。
