# セルフホスト WebUI（ブラウザ・PWA）

読むのは、セルフホスト WebUI（単体実行ファイル・Docker・PWA）の構成、認証とセキュリティ境界、ブラウザ向け画面、ファイル転送、通知を設計・実装・変更する時である。共通の画面と操作は [製品仕様](../product.md)、既存の通信・認可・Terminal の原則は [技術設計](../architecture.md) が持つ。

## 目的と位置づけ

自宅 LAN や Tailscale 等の閉じたネットワーク内にユーザー自身が WebUI サーバーを常駐させ、PC・Android・iPhone のブラウザや PWA から iori Host を操作できるようにする。

- 既存のネイティブ Client（Tauri）と共通の React 画面および Rust 通信コアを共有し、長期的な技術的負債を最小にする。
- 運営側による公式 WebUI ホスティングは前提とせず、認証と WebUI の運用境界はユーザー自身の環境内で完結させる（オプトインの Web Push 配送経路を除く）。一方、Rust 通信コアをネイティブ Client と共有するため、ユーザー自前または将来の外部 Relay 経由の Host 接続にはそのまま対応できる。
- **別途導入（オプトイン配布）**: Host 配布物へ強制同梱せず、WebUI を使いたいユーザーだけが `iori-web`（単体実行ファイルまたはマルチアーキテクチャ Docker イメージ）を別途導入する。1 台の Windows・Linux・macOS の PC で Host と並べて動かす運用（Docker 不要）と、常時起動の Linux サーバー等で単体実行ファイルや Docker により複数 Host を 1 つの WebUI へまとめる運用の両方を同じ実装で提供する。通常は 1 人あたり 1 つの `iori-web` へ複数 Host を登録して運用する。
- モバイルは Android の Chrome と iPhone の Safari およびホーム画面の PWA に対応する。PC では Chrome・Firefox・Edge・Safari を対象とする。APK の配布は終了し、[Android アプリからの移行](../../guides/self-hosted-webui.ja.md#android-アプリから移行する)ではブラウザと `iori-web` を新たに登録する。旧アプリから秘密鍵・下書き・通知設定を引き継がない。

## PCアプリからのセットアップ

Windows・Linux・macOSのPCアプリで「[設定](settings.md)」→「モバイルとWebUI」を開く。通常は1つのWebUIで複数のHostを使う。管理対象が1台なら直接その詳細を開き、2台以上なら左の一覧で切り替える。メンテナンス中の予備や移行先は「…」→「別の場所にWebUIを追加…」から追加する。各WebUIは別のURLと登録情報を持つ。

- 「この PC」（macOSでは「この Mac」）に導入したWebUIはPCアプリを閉じても動作する。PCのスリープ中や電源オフの間は接続できない。
- 「リモートLinuxサーバー（SSH）」では画面のないLinux x64サーバーに導入できる。常時起動のサーバーでHostとWebUIを動かせば、ノートPCを閉じたあともスマートフォンからそのHostを操作できる。
- 「手動インストール」では[単体実行ファイルとDocker Composeの手順](../../guides/self-hosted-webui.ja.md#2-iori-web-をインストールして起動する)を案内する。Raspberry PiなどのLinux ARM64ではDockerイメージ `ghcr.io/ioriapp/iori-web` を使う。

### リモートLinuxサーバー（SSH）

PCの管理一覧にはSSHの接続先などの公開情報だけを保存する。「前回の確認」は保存した状態の時点を示す。設定を開いただけではSSH接続しない。セットアップ、状態や登録済みブラウザの確認、招待・登録解除、起動・停止・再起動・更新、URLの変更、アンインストールなどの操作時だけOpenSSHで接続する。ホストキーの確認やパスフレーズの入力は既存のHost導入と共通にする。

サーバー側では署名検証済みの `iori-web manage-json` がローカル管理通信を行い、同じマシンのHostの照合・登録を完結させる。Node.jsは不要。Hostの招待や `relay.token` をPCに返さない（[技術設計](../architecture.md#共通の処理とosの境界)）。

Linuxでは `systemd --user` で起動し、ログアウト後もサービスを動かすためのlingerを確認する。無効の場合や権限が不足する場合は「ログアウトするとWebUIが停止します。」と表示し、管理者に `sudo loginctl enable-linger <ユーザー>` の実行を依頼するよう案内する。アンインストールしてもlingerの設定は変更しない。

「一覧から削除…」はこのPCの管理一覧からだけ削除し、稼働中のWebUIやブラウザの登録には影響しない。「アンインストール」は接続後の詳細からだけ実行できる。確認の初期フォーカスは「キャンセル」、データの削除は既定でオフにする。データも削除する場合は登録・鍵・設定・下書きが失われることを明示する。

### WebUIへのアクセス方法

「Tailscale Serve（おすすめ）」を既定とし、独自ドメインとリバースプロキシを使う場合は「自分のHTTPS URL」を選ぶ。URLの変更は「WebUIのURLを変更…」から行う。

- Serveの一時転送（Foreground）はそのコマンドの終了とともに停止する。常時転送（`--bg` やServices）と区別し、リモートLinuxでServeを使って新規セットアップするときは `--bg` による常時転送を必須とする。
- [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) では[同じマシンの `http://127.0.0.1:<port>` への転送](https://tailscale.com/docs/reference/tailscale-cli/serve)だけを使う。ioriは設定を読み取り、転送がなければ実行するコマンドと、証明書に含まれるマシン名が公開されることを示す。ユーザーが実行し、「もう一度確認」で同じローカルポートの転送を検出する。[VS Codeのポート転送](https://code.visualstudio.com/docs/debugtest/port-forwarding)と同様に転送先を表示し、URLをコピーできるようにする。ioriは転送を設定・解除しない。アンインストール後もWebUIへの転送が残る場合だけ、その転送を解除するコマンドを案内する。
- 「自分のHTTPS URL」では、WebUIのインストール先を基準に「リバースプロキシ」の配置を選ぶ。プロキシはHTTPSで受けた要求をHTTPで転送する。`Host` ヘッダーを維持し、`/ws` でWebSocketを有効にする。
  - 「同じマシン」（既定）では `iori-web` は `127.0.0.1:<port>` だけで待ち受ける。転送先は `http://127.0.0.1:<port>` とする。
  - 「別のマシン」では `iori-web` は `0.0.0.0:<port>`（すべてのIPv4アドレス）で待ち受ける。WebUIを動かすマシンで検出したIPv4アドレスごとに転送先のURLを表示し、「同じマシン」と共通の案内文と「URLをコピー」を使う。アドレスを取得できなければ `http://<IP>:<port>` の形式でポート番号を表示し、コピーボタンは表示しない。信頼できるLANまたはVPN内で使い、ユーザーがファイアウォールでプロキシからの接続だけを許可する。
- どちらのアクセス方法でも、Funnelによるインターネット公開を検出した場合は導入と招待を拒否する。
- ほかのHTTPSサービスと同じホスト名を使うときは、WebUIが443番ポートを使う場合も、[ブラウザのCookieがポートをまたいで共有される](https://www.rfc-editor.org/rfc/rfc6265#section-8.5)ことを示し、ほかのサービスも自分で管理・信頼していると明示した場合だけ進める。「自分のHTTPS URL」でも専用ホスト名であるか、同じホスト名のほかのHTTPSサービスをすべて信頼できるかの確認を必須とする。
- 導入後はWebUIのURLから同じWebUIへ接続できるかを確認する。別サービス・リダイレクトの場合も招待を発行しない。証明書エラーや到達できない場合は警告と再確認の操作を表示する。PCから確認できなくてもスマートフォンから接続できる場合があるため、ユーザーの判断で招待を発行できる。

### Hostの追加とブラウザの登録

WebUIと同じマシンで稼働しているHostの追加は既定でオフとする。登録済みの全ブラウザから操作できることを示し、ユーザーが選んだときだけ追加する。WindowsでこのPCからの接続に制限していても、WebUI経由ならほかのデバイスから操作できる。追加だけ失敗した場合は招待画面で再試行できる。別のマシンのHostだけを使うことも、あとから「このHostを追加」で登録することもできる。

ローカルHostのデバイス一覧を取得済みなら、その一覧でWebUIの登録が解除されている場合に再追加できる。ローカル管理通信に失敗しても設定の入口を残し、WebUIが実行中とわかる場合は再確認のほか、停止・再起動・アンインストールを選べる。

- 「インストールして招待」または「新しいブラウザを招待する」で招待を発行する。発行前に、登録したブラウザから全Hostを操作できることを伝える。「ブラウザを登録」では最初から招待リンクのQRコードを表示する。スマートフォンのカメラで1回読み取り、開いたブラウザでデバイス名を入力して登録する。ホーム画面への追加は登録後の任意の操作とする。
- 「モバイルとWebUI」を表示している間は直近の未使用の招待をメモリーに保持する。招待画面を開き直したときに状態を確認し、有効なら再発行せず同じQRコード・招待コード・取り消し操作を表示する。
- 登録が完了したら、招待画面にブラウザ名・登録日時と登録解除の操作を表示する。画面を閉じている間に登録が完了した場合も、開き直すと同じ結果を表示する。登録完了・期限切れ・取り消し後は「新しい招待を作成」で次のブラウザを招待できる。[GitHubのセッション管理](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/viewing-and-managing-your-sessions)では詳細を確認してから登録を解除できる。ioriでは同名のブラウザを区別できるよう、一覧と登録解除の確認画面の両方に登録日時と最終使用日時を表示する。

## 全体構成（Rust 共通コア＋独立 Web ブリッジ）

```text
ブラウザ / モバイル PWA（React 共通画面）
  │ HTTPS（推奨: Tailscale Serve / リバースプロキシ）
  │ 認証済み Cookie + 厳格な Origin / Host 照合
  │ ├ WebSocket: 制御要求・イベント購読・Terminal と Webプレビューの双方向ストリーム
  │ └ HTTP: 静的資産配信・ファイル / ZIP ダウンロード・アップロード
iori-web（独立 Web ブリッジ: 単体実行ファイル / Docker イメージ）
  ├ 静的フロントエンド資産（バイナリ同梱）
  ├ HTTP / WebSocket サーバー（axum 等）
  ├ ブラウザ登録・セッション管理・ブラウザ別の保存領域分離
  └ crates/iori-client-core（Tauri Client と共有する Rust コア）
        ├ 通信: iroh QUIC、共有 RelayEndpoint、複数 Relay 集約
        ├ Terminal ストリーム管理
        └ SQLite クライアント DB 層
  │ iroh QUIC（ALPN iori、通常の登録済みクライアントとして接続）
iori Host（1 台以上、OS 上に直接常駐。既存プロトコル・認可を変更しない）
```

- **Host との分離**: `iori-web` は Host 本体と別プロセスで動かし、Host へは通常の登録済み `iroh` クライアントとして接続する。Host 側へ HTTP 認証やブラウザ向け防御を混ぜず、複数 Host への同時接続をそのまま保つ。
- **独立 Cargo workspace**: `apps/web` はルート `Cargo.toml` の `exclude` に置き、独自の `apps/web/Cargo.lock` と `scripts/licenses/` の `web` プロファイルを持つ（ルート `Cargo.lock` に HTTP / WebSocket 依存を混ぜて Terminal デーモンの互換性検査へ影響させないため）。
- **配布形態**: ビルド済みフロントエンド資産（`apps/client/dist-web`）を `--features embed-web` で埋め込んだ単体実行ファイル（`iori-web-linux-x64.tar.gz`・`iori-web-windows-x64.zip`・`iori-web-macos-arm64.tar.gz`、署名付き Release へ同梱）と、同一ソースから公開用 GitHub Actions で生成するマルチアーキテクチャ Docker イメージ（[apps/web/Dockerfile](../../apps/web/Dockerfile) → `ghcr.io/ioriapp/iori-web`、`linux/amd64`・`linux/arm64`、非 root UID `10001`）を提供する。導入手順は [セルフホスト WebUI ガイド](../../guides/self-hosted-webui.ja.md)（[English](../../guides/self-hosted-webui.md)）に置く。
- **Tauri Client との共通化**: 通信・複数 Relay 集約・キャンセル・Terminal ストリーム管理・SQLite クエリ層を `crates/iori-client-core` として Tauri Client と共有する。Tauri のウィンドウ・OS 鍵保存・通知・自己更新・SSH 導入は Tauri 側に残す。

## 信頼境界とセキュリティ設計

PTY（実質フル権限のシェル）をブラウザ越しに扱うため、安全の土台は仕組み側で強制し、危険が大きすぎる機能は提供しない。ユーザー側で必要な防御策は設定画面と導入案内で明確に説明する。

### 鍵とデバイスのモデル

- **ブリッジ単位の `iroh` 鍵**: `iori-web` は 1 組の Ed25519 鍵を持ち、各 Host からは 1 台の登録デバイスとして見える。Host とのペアリングは 1 回で済み、Host 側のプロトコルを変更しない。Host のデバイス一覧で `iori-web` 自身の登録を解除するときは、「この `iori-web` を使うすべてのブラウザが、この Host に接続できなくなる」旨を確認ダイアログで明示する。
- **ブラウザの登録ごとの分離**　`iori-web` は招待を使った登録ごとに登録IDとセッションを発行し、下書き・配置・スクロール位置・設定・`activeHostKey` をサーバー側で登録IDごとのプレフィックスを付けて分離する。同じ登録を使う複数のタブやホーム画面のアプリから同時に設定や表示状態を保存しても、サーバー側で順に差分を反映し、変更の消失を防ぐ（LAN内のHTTPを含む）。現在のブラウザとほかのブラウザのどちらの登録も解除できる。送信中はキャンセル・Esc・枠外クリックを無効にする。
- **登録解除の範囲**　同じ登録を使うブラウザとホーム画面のアプリは、その登録を解除すると両方とも切断される。ホーム画面のアプリで別の招待を使って登録した場合は、個別に解除できる。
- **転送セッションの統一**: `iori-web` は起動ごとに 1 つの `uploadSessionId` を生成してサーバー側で強制統一し、ブラウザごとの転送 ID もサーバー内部のランダム ID へ対応付ける。これにより、同じ `iroh` 公開鍵を使う複数タブ・複数ブラウザ間で Host の `files.put.session` による進行中アップロード・ZIP の破棄や他ブラウザ転送への干渉を防ぐ。

### 認証（常時必須・招待方式）

- **認証なし起動の禁止**: loopback（`127.0.0.1`）待受であっても認証と `--public-url` の明示設定を必須とする。DNS Rebinding や同一マシン上の別プロセスからの無許可アクセスを防ぐためである。
- **期限付き・一回限りの招待**: パスワード管理・総当たり攻撃を避け、既存の Host 登録と同じ「期限付き（10 分）・一回限りの招待」でブラウザを登録する。招待コードとセッショントークンは 32 バイト乱数を使い、認証用 SQLite（`web-auth.sqlite3`）には SHA-256 ハッシュだけを保存して定数時間で照合する。消費・登録・セッション発行は単一トランザクションで原子的に行い、未認証の受け入れ入口には本文 4 KiB 上限と全体 30 回/分の試行上限を置く。
- **招待の受け取り**: 手動導入の初回は稼働中 `iori-web` へ管理用ローカル TCP（`control.json` の起動ごとトークンで保護）経由で `iori-web invite` を実行して発行する（Docker では稼働中コンテナーへ `docker exec <コンテナー> iori-web invite` を実行する）。登録済みブラウザの設定「ブラウザ」からも招待発行・一覧確認・個別登録解除ができる。コマンドと設定画面のどちらも招待コード、招待リンク、リンクを開く QR コードを表示する。スマートフォンのカメラで読み取れば、初回から直接ブラウザを登録できる。招待リンクは `/#invite=<コード>` のフラグメントを使い、ページ読み込み時および `hashchange` 時に即座にメモリーへ移して `history.replaceState` でアドレス欄から除去する。招待コード欄に同じ接続先のリンクを貼り付けた場合も `#invite=` からコードを取り出す。別のWebUIのリンクやHostの招待は入力を残し、招待コード欄にエラーを表示する。招待リンクからの登録で招待が無効（401）なら新しい招待を入力できる。通信エラーなどで失敗した場合は同じ画面で登録を再試行できる。
- **セッション Cookie**: 登録成功時に有効期間 1 年（`Max-Age=31536000`）の `HttpOnly; SameSite=Strict` Cookie を発行する。公開 URL が `https://` のときは `Secure` と `__Host-` 接頭辞を必須とし、`http://` 明示時は別名 Cookie（`Secure` なし）へ分ける。URL のパスやクエリへトークンを含めない。

### Origin・Host 検証と HTTPS（Secure Context）

- **明示的な公開 URL のみ許可**: `X-Forwarded-*` ヘッダーは偽装リスクがあるため信用しない。ユーザーが設定へ明示した「ブラウザで開く公開 URL」（例: `https://iori.tailnet.ts.net`、末尾の単一 `/` は正規化）と完全一致する単一の `Host` ヘッダーを全 HTTP / WebSocket 要求で必須とし、不一致時は秘密を含まない案内付きの 403 を返す。
- **Origin・CSRF 検証**: WebSocket upgrade（`/ws`）と状態変更要求（`POST` 等）では `Origin` ヘッダーの完全一致を必須とし、`GET`/`HEAD` はブラウザ仕様により `Origin` 欠落を許容し付与時のみ完全一致を照合する。認証済み `GET /api/*` は `Sec-Fetch-Site` が付与されている場合に `same-origin` のみ許可し、全 `POST` は独自ヘッダー `X-Iori-Request: 1` を必須とする。外部 CORS は許可しない。
- **HTTPS を正式な運用とする**: `iori-web` 自身に TLS 終端は持たず、Tailscale Serve や Caddy 等のリバースプロキシによる HTTPS を正式な運用として案内する。
- **LAN 内 HTTP の制限付き許可**: 暗号化なしの `http://` 公開 URL は、ユーザーが設定で明示的に指定した場合だけ許可する。この状態では通信の盗聴リスクがあることを画面と文書で明示し、さらに非 Secure Context（`localhost` / `127.0.0.1` 以外の HTTP）では PWA インストール・Web Push・クリップボード API 等が動作しないことも案内する。LAN 内 HTTP でも動作するよう、Client の UUID 生成は `crypto.getRandomValues` フォールバックを持つ。

### CSP と保存データの保護

- **CSP・フレーム抑止**: 全応答へ `Content-Security-Policy`（`default-src 'none'`、`script-src 'self'`、`style-src 'self' 'unsafe-inline'`［`@xterm/xterm` の DOM 描画に必要な最小緩和］、`connect-src 'self' <ws(s)://公開authority>`、`img-src 'self' data: blob:`、`font-src 'self' data:`、`worker-src 'self'`、`manifest-src 'self'`、`base-uri 'none'`、`frame-ancestors 'none'`、`object-src 'none'`、`form-action 'self'`）、`X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin` を付与する。API / WebSocket は `Cache-Control: no-store`、HTML / `sw.js` は `no-cache`、`/assets/` のみ長期キャッシュとする。静的 JS・CSS はビルド時および `--static-dir` 起動時に gzip で事前圧縮し、`Accept-Encoding` の品質値・優先度に応じて `Content-Encoding: gzip` と `Vary: Accept-Encoding` 付きで配信する（非対応時は非圧縮へフォールバック）。HTTP・WebSocket 待受ソケットでは `TCP_NODELAY` を有効にして小さい応答の送信待ちを抑える。
- **保存領域の保護**: データディレクトリ単位の単一起動ロック（`flock`）で多重起動を防ぎ、保存ディレクトリ `0700`・鍵／設定／SQLite／`control.json` のファイル権限 `0600` を強制する。初回生成した公開鍵を DB へ保存して起動ごとに照合し、`device-key` の破損・欠損時に黙って新しい鍵を作り直さない。Docker コンテナーは非 root 実行とし、同じボリューム内に暗号化鍵を並べる見せかけの暗号化は行わず、「データディレクトリを読める権限は登録済み全 Host の操作権限と等価である」ことを導入手順へ明記する（デスクトップ環境向けの OS キーリング連携は未実装・今後の強化候補）。

## 通信・ファイル転送・再接続

- **制御とイベント**: 製品 Web ビルド（`pnpm --filter @iori/client build:web` → `apps/client/dist-web`）は Tauri 依存を一切含まず、認証済み WebSocket（`/ws`）で `iori-web` が許可したコマンドだけを実行する。`iori-web` はプロセス共有の `ClientCore` 上で Host 接続を多重化し、最後の利用タブ・転送が終了したときだけ Host 接続を閉じる。
- **切断検知・プロキシ維持・自動再接続**: `iori-web` はリバースプロキシの無操作切断を防ぐため 30 秒ごとに WebSocket の Ping を送り、Unix では `SIGINT`・`SIGTERM` の両方で即時終了する。WebSocket 切断時、Web プラットフォーム層は保持中の Host 接続へ `native://disconnected` を発火して既存の自動再接続・再購読へ合流させる。同一ブラウザ・バージョン一致で再接続したときは、一時失敗していたワークスペース配置と Files スクロール位置の保存だけをキー別の最新値で自動再保存する（一般操作や Terminal 入力は自動再送しない）。モバイルブラウザでは背面へ移って Host 接続を手放した時点で古い WebSocket が半開きのまま残るのを防ぐため、前面復帰時の Host 再接続より先に既存の WebSocket を破棄して張り直し（5 秒の ping タイムアウト待ちを避ける）、通知タップで指定された遷移先も切断・再接続をまたいで保持する。失効や認証切れ時は再接続を止めて登録画面へ戻す。
- **Terminal 流量制御**: `iori-web` は各 Terminal ストリームに連番 `sequence` を付与し、未確認バイト数の上限（128 KiB）・下限（32 KiB）で制御する。ブラウザは `view.apply` 完了後に累積 `sequence` を非ブロッキング送信し、遅延のあるモバイル回線でも大量出力が詰まらないようにする（snapshot は単独 1 件許可して適用を待つ）。
- [Webプレビュー](web-preview.md)の操作と制御は既存の `/ws` のテキストでやりとりする。画像はストリーム ID を先頭に付けたバイナリフレームでブラウザへ送る。Terminal・承認などのテキストと各プレビューの制御を優先し、送信待ちの画像はストリームごとに最新の 1 枚だけを保持する。
- **ファイル転送の HTTP 分離**: Files の単体ダウンロード・フォルダー ZIP ダウンロードは `POST /api/downloads` で当該ブラウザ所有の短期参照（10 分・1 回限り）を作成し、Cookie 認証の `GET /api/downloads/{id}`（`Content-Disposition: attachment`・ストリーミング）で配信する。HTML ダウンロードは OS のディスク保存完了を取得できないため、ZIP 作成中の進捗とキャンセルを扱い、ブラウザへ渡しただけで「保存済み」と表示しない。アップロードは `POST /api/uploads/{id}`（`X-Iori-Request: 1`・`X-Iori-Offset`）でチャンク送信し、転送中は `beforeunload` で離脱確認を出す。WebSocket 切断時はアップロードに 15 秒、ダウンロード参照発行前の ZIP には 5 分の再開猶予を置き、猶予内に同一ブラウザから再開がなければ自動で `files.put.cancel` / `files.zip.cancel` を送って Host の一時ファイル（`.iori-put-…` / `.iori-zip-…`）を回収する（期限時に Host が一時切断中の場合は、対象 Host へのタブ接続時（`files.put.session`）に回収を再送する）。参照発行済みの ZIP は WebSocket 切断では取り消さず、10 分の未使用期限または GET ストリーム終了時に完了・回収する。
- **バージョン不整合の解消**: WebSocket 接続時にサーバーから `release-version.json` のバージョンとプロトコル番号を `hello` で送り、不一致時は操作を再送せず下書きを保持したまま再読み込みを促す。

## モバイルブラウザ・PWA の体験要件

モバイルブラウザと PWA は、[モバイルの一覧と詳細](workspace-layout.md#mobileと戻る操作)を使う。通常の起動では、PC のサイドバーと同じ構成の一覧を全画面で表示する。通知から開いたときは通知先を、OS による再読み込みでは直前の画面を優先する。

1. **仮想キーボード表示時のレイアウト追従**
   - `viewport` に `interactive-widget=resizes-content` を設定し（Android Chrome 向け）、あわせて `visualViewport` の高さ・オフセット変化へ CSS 変数で追従する（iOS Safari 向け）。キーボード表示中もトップバー・入力欄・補助キー帯が隠れない高さを保つ。
2. **横画面回転時のレイアウト維持と能力判定の分離**
   - Web では幅 768px 未満または高さ 500px 未満をモバイル表示とし、スマホ横向き（例: 965×450px）でもモバイル表示を維持する（入力中の高さ縮小だけで PC からモバイルへ急変しないよう抑止する）。起動時の幅スナップショットではなくリアルタイムの画面判定と機能可否（ポート転送・別ウィンドウ・OS 通知等）を分離し、製品 Web では非対応機能を表示しない。
3. **ブラウザの「戻る」操作との連動**
   - History API（`pushState` / `popstate`）を[戻る操作](workspace-layout.md#詳細と戻る操作)と連動させる。重なった画面、Files 内の移動や設定の下位階層、訪れたタブの順に戻り、最後に一覧へ戻る。左上の「一覧へ戻る」からは直接一覧に戻る。どちらの経路でも一覧で訪問履歴を区切り、画面上の操作で閉じたものを二重に処理しない。
4. **下スワイプによる再読み込みの防止**
   - ページの上端から下にスワイプしても意図せず再読み込みされないよう、`html` と `body` に `overscroll-behavior-y: contain` を設定する。左端からのスワイプは OS・ブラウザの標準の戻る操作を優先する。各領域の縦横のスクロールは妨げない。
5. **OS によるタブ破棄・再読み込みからの画面復帰**
   - Web モバイルでは開いている対象（Host・workspace・フォルダー・worktree・アクティブタブ）を `sessionStorage` へ随時保持し、OS によるタブ再読み込み後も直前の画面へ自動復帰する。一覧へ戻ったときや Host 削除・失効・対象消滅時は、詳細画面の復帰先を解除する。
6. **PWA インストールとオプトイン Web Push**
   - `apps/client/public-web/` に Web App Manifest（`display: standalone`、`crossorigin="use-credentials"`）・192/512 PNG アイコン・最小構成の Service Worker（オフラインキャッシュや `fetch` 横取りは行わず、通知表示とクリック遷移のみを担当）を配置し、製品 Web ビルドの Secure Context でのみ登録する。
   - モバイルの通常のブラウザで安全な接続（HTTPS）を使って登録に成功した直後だけ、ホーム画面への追加を案内するバーを画面上部に1回表示する。操作を遮らず、×で閉じられる。表示状態はメモリーだけに保持し、PCブラウザ、ホーム画面から起動したPWA、登録済みのブラウザでの再訪問では表示しない。
   - iPhone・iPadでは[Safariの「共有」→「ホーム画面に追加」](https://support.apple.com/ja-jp/guide/iphone/iphea86e5236/ios)から「ウェブアプリとして開く」をオンにし、「追加」をタップしてホーム画面からioriを開くよう案内する。Web Pushはホーム画面のアプリで有効にする。[iOS・iPadOS 17.2以降のWebKit](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/)は追加時にログインCookieをコピーする。iPhone実機でも、Safariで登録後に追加すると再登録なしで開けることを確認済み。追加後のCookieの変更は同期しない。
   - Androidでは[Chromeのメニューからインストール](https://support.google.com/chrome/answer/9658361?hl=ja&co=GENIE.Platform%3DAndroid)するよう案内する。[WebAPKはChromeとCookieを共有する](https://web.dev/articles/webapks)ため、同じ登録のまま使える。
   - 以前に追加したアイコンやiOS 17.1以前などで登録画面が表示された場合は、ホーム画面から開いたioriで「QRコードを読み取る」か招待コードの貼り付けを使い、新しい招待で登録する。
   - Web Push は既定オフのオプトインとし、設定 › このブラウザ › 通知 でブラウザ単位に有効化・種別切替（Attention・完了・出力の繰り返し(実験的)）ができる。有効化前から Apple / Google 等の外部サーバー経由・本文エンドツーエンド暗号化・会話の一部表示を明示する。設定変更は変更した項目だけを部分更新で保存し、複数タブで同時に別項目を操作しても互いの変更を上書きしない（再購読時も明示した言語を反映しつつ未指定の通知種別は保存済み設定を維持する）。
   - 有効な購読を持つブラウザが 1 台以上ある Host に対してのみ、`iori-web` が共有接続上でバックグラウンド監視（有界イベントチャネル・満杯時は一覧再取得へ合流）を維持し、前面表示中タブの抑止・初回既読・重複抑止を経て VAPID（`sub` は `https://github.com/ioriapp/iori` 固定・JWT 12 時間キャッシュかつ期限 2 分前更新・TTL 86400 秒・HTTPS と公開 IP 検証による SSRF 保護）で配送する。配送は全 Host 横断で購読ごとに有界キューで直列化し、`429 Too Many Requests` と `5xx` のみ `Retry-After`（欠落時は指数バックオフ＋ジッター）を尊重して最新状態・未解決を再照合したうえで有限回数・鮮度上限内で再送する（タイムアウトや 401/403 を含む 4xx は再送せず、別購読を詰まらせない）。承認待ち・質問待ち・チームの候補なしなど即応が必要な通知は `Urgency: high` で送信し、再接続時も保存済み既読と比較して未解決の新しい判断待ちを取りこぼさない。同じ会話の通知に加えてチームの候補なし通知もチーム単位の `tag` とブラウザ固有の不透明な `Topic` ヘッダーで重複・未配送分を置き換える（Web Notifications API には遷移先が異なる複数通知を OS 側で折りたたみ集約する標準 API がないため、旧 Android アプリの折りたたみグループ化とは扱いを分ける）。配送や監視・転送の失敗は秘密・URL・本文を含まない固定分類と型付き HTTP ステータスのみで stderr へ出力する。ブラウザ登録解除・404/410 失効時は該当購読を削除し、有効購読ゼロの Host は監視を停止する。通知クリック時は Files 専用タブを除いた既存メインタブを前面化（失敗時は次候補、無ければ新規メインタブを `/#notify=...` で起動し即座に URL から除去）して対象会話・Team へ遷移し、同一 worktree の旧タブ自動復元より通知先を優先する。

## Tauri 固有機能の切り分け

| 機能                                                        | 扱い                        | 方針                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ファイル・ZIP ダウンロード／アップロード                    | 対応済み（代替実装）        | ブリッジの認証付き HTTP ストリーミングへ分離（Android・iOS・PC 共通）。                                                                                                                                                                                  |
| 画像添付（ファイル選択・クリップボード貼り付け）            | 対応済み                    | 既存の `<input type="file">` 経由の添付に加え、`paste` イベントと Secure Context 下の Clipboard API を分離して 1 操作 1 回で添付する。PC 右クリックの「画像を選ぶ」および非 HTTPS・拒否時のファイル選択回復を備える。                                    |
| Web Push 通知                                               | 対応済み（オプトイン）      | 既定オフ。有効化時のみ、`iori-web` がバックグラウンド監視で各ブラウザの Push 購読へ暗号化配送する（Host の変更不要）。Apple / Google 等の配送サーバー経由・内容暗号化・会話の一部表示を設定画面で明示する。                                              |
| 別ウィンドウ（Files ポップアウト）                          | 対応済み（PC ブラウザ専用） | 元の Files を残したまま PC ブラウザの「新しいタブで開く」（Files・一時 Files・単一ファイル対象。モバイル表示では非表示）。URL にパスや未保存本文を含めず、同期確保した同一オリジンタブの `sessionStorage` へ直接受け渡し、`browserId` で登録を照合する。 |
| ポート転送（ローカル TCP）                                  | 非対応                      | ブラウザとブリッジでは `localhost` が指すマシンが異なり得る。WebUI と同一オリジンの HTTP プロキシは採用しない。Terminal の `localhost` リンクは対応 Host の[Webプレビュー](web-preview.md)で開く。                                                       |
| SSH による Host 導入                                        | 非対応                      | `iori-web` に SSH 鍵・パスワードを集約しない。Host には招待で接続する。                                                                                                                                                                                  |
| WebUI 内での QR コードの読み取り                            | 対応済み                    | ブラウザの登録時と Host の追加時は HTTPS（Secure Context）でカメラを使える。CSP を維持し、ブラウザ内で読み取り、映像を保存・送信しない。非 Secure Context・非対応・権限拒否時も招待コードを貼り付けられる。                                              |
| Client 自己更新・ローカルフォント一覧・カスタムタイトルバー | 非対応                      | 更新は `iori-web` 側の更新で自動反映。フォントは固定一覧を使用。                                                                                                                                                                                         |

## 今後の確認・検討事項

- **デスクトップ単体実行時の OS キーリング連携**: DPAPI / Secret Service / キーチェーン連携は未実装（現状は `0600` 権限強制とデータディレクトリ権限の明記で保護し、需要に応じて別タスクで検討する）。

## 正本文書との対応

- [製品仕様](../product.md): セルフホスト WebUI（ブラウザ・PWA）の位置づけと、本書への参照を持つ。
- [技術設計](../architecture.md): `crates/iori-client-core` と `apps/web`（`iori-web`）の技術境界・独立 Cargo workspace・配布形態を持つ。
- [用語集](wording.md): ブラウザ登録・管理・再読み込み等の基本語を追加済み。Web Push 等で新しく画面の文を足すときも基準製品で照合して追加する。
