# <img src="apps/client/src/assets/iori-icon.svg" width="36" height="36" alt=""> iori

[English](README.md) | **日本語** · [最新リリース](https://github.com/ioriapp/iori/releases/latest) · [MIT ライセンス](LICENSE)

**Windows・Linux・macOS（Apple Silicon）のioriで開いたClaude CodeやCodexを、AndroidやiPhoneからも同じTerminalで使えます。Codexに実装を、Claude Codeにレビューを、1つのチームにまとめて頼めます。**

自分のマシンで動く **iori Host** に、**iori Client** や自分で運用するWebUI（ブラウザ・PWA）から接続します。ioriのアカウントも、ioriが運営するサーバーも不要です。

[**インストール**](#インストール) · [**ブラウザで使う（セルフホスト）**](guides/self-hosted-webui.ja.md) · [**対応 CLI**](#対応-cli) · [**仕組み**](#仕組み)

<p>
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-pc-light.png">
    <img src="docs/images/hero-pc-dark.png" width="560" alt="PC で開いた acme-web の Terminal。npm run build の承認待ち">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-mobile-light.png">
    <img src="docs/images/hero-mobile-dark.png" width="240" alt="Android で同じ acme-web の npm run build を承認する画面">
  </picture>
</p>

Clientを閉じても作業はHostで続きます。**Attention** には、承認待ちの操作、未回答の質問、担当できる候補がいないタスク、未確認の失敗が集まります。画面は日本語にも切り替えられます。

スマートフォンでは、画面下の補助キーや画像添付を使えます。[プッシュ通知](guides/self-hosted-webui.ja.md#プッシュ通知)を有効にすると、WebUIを閉じている間も通知を受け取れます。「設定」→「このブラウザ」→「表示」で、「行の高さ」を小・中（既定）・大から選べます。

## 仕組み

ioriは、開発作業を実行する **Host** と、手元で操作する **Client** に分かれています。Claude CodeやCodexなどのコマンドラインツール（CLI）を使うマシンにHostをインストールします。

HostとClientを同じPCにインストールすれば、1台で開発作業が完結します。リモートのマシンにHostをインストールすれば、手元のPCやスマートフォンからネットワーク経由でCLIを操作できます。

ブラウザから使う場合は、Hostと同じPCか、Hostに接続できるサーバーで `iori-web` を起動します。1つのWebUIから複数のHostを操作できます。[Tailscale Serve](guides/self-hosted-webui.ja.md#1-tailscale-serve-で-https-を設定する)を使えば、独自ドメインの取得やリバースプロキシの手動設定なしでHTTPSを使えます。独自ドメインを使う場合は、[リバースプロキシ](guides/self-hosted-webui.ja.md#nginx-proxy-managercaddynginx)を `iori-web` と同じマシンにも別のマシンにも配置できます。

CLIを実行するプログラム（Terminalデーモン）はHostとは別に動くため、Hostを再起動してもCLIの作業は続きます。デーモンに互換性があれば、Hostの更新中も作業を中断せずに済みます。デーモンの更新で作業が中断される場合は、アプリで更新を始める前に停止の確認画面が表示されます。

```mermaid
flowchart LR
  A["iori Client"] <-->|"iroh・エンドツーエンド暗号化<br/>LAN・VPN または自前の Relay"| H["iori Host<br/>Windows / Linux / macOS"]
  B["ブラウザ・PWA"] -->|HTTPS| P["リバースプロキシ"]
  P --> W["自分で運用する<br/>iori-web"]
  W <-->|iroh| H
  H --> D["Terminal デーモン<br/>CLI・シェルを実行"]
  H --> F["Files・Git<br/>Webプレビュー・Automations"]
```

- ioriは利用状況を収集しません。
- Clientの秘密鍵はWindowsのDPAPI、LinuxのSecret Service、macOSのキーチェーンで保護します。Hostの秘密鍵は、WindowsではDPAPIで保護し、Linux・macOSでは本人だけがアクセスできるファイルに保存します。
- **WebUIに登録したブラウザからは、そのWebUIに登録したすべてのHostを操作できます。** `iori-web` の公開先は信頼できるLAN・VPN内に限定し、インターネットに直接公開しないでください。

## 一度の依頼で、別々の CLI に実装やレビューを任せる

チームの役割と、各役割を担当するCLI・モデルをあらかじめ決めておきます。

たとえば、チームをまとめる **Orchestrator**（Claude Code）が、**Worker**（Codex）に実装を、**Reviewer**（別のClaude Code）にレビューを任せます。Orchestratorが両方の報告と変更を受け入れたら、自分でWebプレビューを開いて動作を確認できます。

PCのサイドバーやスマートフォンの作業一覧で、Orchestratorの会話のすぐ下にある **Board** を選ぶと、そのチームの計画と進捗を確認できます。

<details open>
<summary>チームの作業を見る（23 秒）</summary>

<picture>
  <source media="(prefers-reduced-motion: no-preference)" type="image/webp" srcset="docs/images/team-workflow-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/team-board-light.png">
  <img src="docs/images/team-board-dark.png" alt="Board に表示された計画と、実装・レビューを担当する AI エージェントの進捗">
</picture>

[動画を開く（実際のモデルで録画し、待ち時間を短縮）](docs/images/team-workflow-dark.webp) · [Board の静止画](docs/images/team-board-dark.png)

</details>

調査やUIデザイン、受け入れテストなどの役割にも、費用や性能に合わせてモデルを選べます。役割ごとに複数の候補を優先順に指定すると、最初の候補が使えないときに自動で次の候補に切り替わります。

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/team-quota-light.png">
  <img src="docs/images/team-quota-dark.png" alt="チームで使う利用枠と同時実行の上限">
</picture>

- **役割と難易度**　モデル、推論の深さ（Effort）、速度、CLI固有のオプション（Web検索、外部ツールと連携するMCP、サブエージェントなど）を設定できます。全チームのモデルを一括で置き換えたり、履歴から設定を戻したりできます。
- **Records**　作業記録を開くと、初回の報告で受け入れられた割合、差し戻し回数、所要時間を役割ごとに比較できます。散布図の点を選ぶと、その候補が担当したタスクを確認できます。点が重なっているときは一覧から候補を選びます。トークン量やキャッシュヒット率も、取得できた範囲で比較できます。

### タスクの履歴を読む

[BoardとRecords](guides/getting-started.ja.md#タスクの履歴を読む)から、依頼、質問と回答、報告、添付ファイルを古い順に確認できます。広い画面では一覧と本文が左右に並びます。作業と見比べたいときは「別ウィンドウで開く」を選びます。Clientでは別ウィンドウ、PCのWebUIでは全画面で開きます。

Orchestratorの会話を閉じると、既定では90日後にメッセージと添付ファイルが自動で削除されます。判定と理由、入力、集計、子の最後の画面は残ります。[Hostのストレージ](guides/getting-started.ja.md#タスクのメッセージと添付ファイルを管理する)で保持期間を変更できます。

### 利用枠に合わせて候補を自動で切り替える

たとえば、Codexのサブスクリプションで残量の下限を5%に設定すると、残量が5%未満になったときにその候補を除外します。リセットまでの消費ペースが設定した許容幅を超えた候補は、優先順位が下がります。

PiなどのサードパーティのCLIでCodexやOpenCode Goのサブスクリプションを使う場合も、契約元の利用枠の残量を参照できます。Piはどちらにも既定で対応しています。OpenCodeなどでは「AI Agents」でCLIを選び、「モデルが使う利用枠」で参照先を指定できます。残量の取得には、参照先のCLIで利用枠を確認できる環境が必要です。

利用枠、CLI、モデルごとに同時実行数の上限も設定できます。たとえば、同じHostでCodexの利用枠の同時実行数を1にすると、その枠を使う作業はCodex・Pi・OpenCodeを合わせて1件ずつ進みます。この上限は、Orchestratorがほかのエージェントに任せた作業だけに適用されます。上限に達したら次の候補を試し、どの候補にも空きがなければ待機します。

```mermaid
flowchart LR
  A["残量が下限未満の<br/>候補を除外"] --> B["消費ペースが許容幅を<br/>超えた候補を後回し"]
  B --> C{"候補がある？"}
  C -->|はい| D{"同時実行数の上限に<br/>空きがある？"}
  C -->|いいえ| W["待機"]
  D -->|はい| R["エージェントを起動"]
  D -->|いいえ・次の候補へ| C
```

## Git の worktree で並行して作業し、複数ファイルの差分をまとめてレビューする

リポジトリの「＋」でCLIやチームを選び、「作成」で新しいworktreeを使って作業を始められます。作業ごとにフォルダーが分かれるため、複数のAIエージェントに同時に依頼しても、それぞれの変更が混ざりません。

Gitの「変更」と「履歴」では`Ctrl+F`（macOSは`Cmd+F`）で複数ファイルの差分をまとめて検索できます。「変更」で各ファイルの右端にある目のアイコンで「確認済み」にすると、差分が折りたたまれます。気になる行にコメントをつけておくと、複数ファイル分の指摘をまとめてAIエージェントへのメッセージ欄に転記できます。**自動送信されないので、内容を確認してから送信できます。**

**GitHub・Forgejo・Gitea** と連携すると、プルリクエスト（PR）のレビューコメントや、自動ビルドやテスト（CI）が失敗したときのログの抜粋も同じように転記できます。

- **Issues**　題名の一部や番号で検索できます。続きがある場合は「続きを読み込む」で次のページを検索します。「このIssueで開始」からworktreeを作成できます。
- **PR / CI**　PCの「開始」やモバイルの「＋」から、最初のPRを作成できます。題名には最新のcommitの件名が入り、リポジトリにPRテンプレートがあれば本文にも反映されます。未commitの変更は含まれません。対応するDraftの概要で「レビュー可能にする」を選ぶと、Draftを解除できます。
- **CI**　ログを開くと最初のエラー箇所を確認できます。対応するCIでは、失敗したジョブだけの再実行、すべてのジョブの再実行、実行中のキャンセルができます。

## Webプレビューを AI エージェントと共有する

**Webプレビュー** では、Host上の開発サーバーのページをClientやWebUIのタブで開けます。Hostの設定で有効にすれば、ポート転送も外部公開も不要です。

同じworktreeで実行中のエージェントを1つ選んでタブを共有し、同じ画面を見ながら指示を出せます。共有時に「表示のみ」か「表示と操作」を選べます。共有は最長15分で、ページをクリックしたりタップしたりするとその場で停止します。

インターネット上のWebページも共有できます。ページの内容や入力値をエージェントが読み取れるため、信頼できるページだけを共有してください。

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/web-preview-share-light.png">
  <img src="docs/images/web-preview-share-dark.png" alt="Webプレビューでダークモードの設定画面を Agent と「表示のみ」で共有中。下端に共有バーと「共有を停止」ボタン">
</picture>

## インストール

| 環境                                       | ダウンロード・セットアップ                                                                                                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows（x64）                             | [インストーラー（.exe）](https://github.com/ioriapp/iori/releases/latest/download/iori-setup-windows-x64.exe)                                                                         |
| Linux（x64、Ubuntu 22.04・Debian 12 以降） | [`.deb`](https://github.com/ioriapp/iori/releases/latest/download/iori-linux-x64.deb) ・ [AppImage](https://github.com/ioriapp/iori/releases/latest/download/iori-linux-x64.AppImage) |
| macOS（Apple Silicon）                     | [ディスクイメージ（.dmg）](https://github.com/ioriapp/iori/releases/latest/download/iori-macos-arm64.dmg)                                                                             |
| Android・iPhone・PCのブラウザ              | [セルフホスト WebUI（PWA）](guides/self-hosted-webui.ja.md)                                                                                                                           |

1. iori Clientをインストールして起動します。画面の案内に従うと、同じPCにiori Hostがインストールされ、Clientが自動で接続します。招待コードは不要です。
2. そのPCに使いたいCLIをインストールし、ログインします。ioriのサイドバーで「フォルダーを追加」を選び、プロジェクトを開きます。開始画面からCLIを選んで最初の依頼を送ります。
3. スマートフォンでも使う場合は、Clientの「設定」→「モバイルとWebUI」でこのPCのHostを選び、[WebUIをセットアップ](guides/self-hosted-webui.ja.md)します。「インストールして招待」を選ぶと、このPCのHostがWebUIに自動で追加されます。スマートフォンのカメラで招待用のQRコードを1回読み取り、デバイス名を入力して登録します。必要に応じてホーム画面に追加します。iPhoneのプッシュ通知はホーム画面から開いたioriで有効にします。

**ノートPCを閉じたあとも作業を続けるには**　Windows・Linux・macOSのClientから[常時起動のLinux x64サーバーにHostをインストール](guides/getting-started.ja.md#iori-clientから-ssh-でインストールする)し、「設定」→「モバイルとWebUI」でそのHostを選び、同じサーバーにWebUIをインストールします。WebUIはClientから管理でき、スマートフォンからはノートPCを経由せずにサーバー上のHostを操作できます。Linux ARM64でWebUIを動かす場合やDockerを使う場合は、[Docker Composeの手順](guides/self-hosted-webui.ja.md#docker-compose)を参照してください。

**Macをお使いの方へ**　ioriを「アプリケーション」フォルダー（`/Applications`）にコピーし、そこから開きます。ioriはAppleのDeveloper IDによる署名と公証を受けていないため、初回起動時にmacOSが開発元を確認できないことがあります。公式リリースから入手し、改ざんされていないことを確認できた場合だけ、[「システム設定」→「プライバシーとセキュリティ」→「このまま開く」](https://support.apple.com/ja-jp/102445)を選びます。

確認が済んでいれば、「このまま開く」の代わりにMacのTerminalで次のコマンドを実行し、ioriを開くこともできます。マルウェアの検出やアプリの破損を知らせる警告が表示された場合は、どちらの方法でも開かないでください。

```sh
xattr -rd com.apple.quarantine /Applications/iori.app
```

このコマンドはダウンロード時に付く隔離属性だけを削除します。アプリの署名や公証、安全性の確認は行いません。

更新後、キーチェーンへのアクセスを再度許可するためにパスワードを求められることがあります。

**Androidアプリをお使いの方へ**　APKの配布は終了しました。[WebUIに移行](guides/self-hosted-webui.ja.md#android-アプリから移行する)して同じHostを使い続けられます。

**[はじめてのセットアップガイド](guides/getting-started.ja.md)** では、初回のセットアップを画面付きで説明します。スマートフォンからの接続、別のマシンへのHostのインストールや更新の手順も紹介しています。

## 対応 CLI

次の6つのCLIで動作を確認しています。「自動検出」が「はい」の場合は、ioriの外で始めた会話も一覧から再開できます。

| CLI             | 通知             | 利用枠                                          | 選択できる項目       | 自動検出 |
| --------------- | ---------------- | ----------------------------------------------- | -------------------- | -------- |
| Claude Code     | 状態・承認・質問 | 利用枠・クレジット                              | モデル・Effort・速度 | はい     |
| Codex           | 状態・承認・質問 | 利用枠・クレジット・レート制限リセット          | モデル・Effort・速度 | はい     |
| Pi              | 状態             | 契約元の利用枠を参照（Codex・OpenCode Go など） | モデル・Effort       | はい     |
| OpenCode        | 状態・承認・質問 | OpenCode Go                                     | モデル・Effort（V2） | はい     |
| Antigravity CLI | 状態・質問       | 利用枠・クレジット                              | モデル・Effort       | いいえ   |
| Grok Build      | 状態・承認       | 利用枠                                          | モデル・Effort       | はい     |

ほかのCLIは「AI Agents」→「CLIを追加」で [JSON の定義ファイル](guides/cli-definitions.ja.md)を指定して追加できます。定義に従って、Host上で自分の権限でコマンドやスクリプトが実行されたり、CLIにフックが設定されたりします。追加前に内容を確認してください。

## そのほかの開発機能

PCでは、**画面を左右や上下に分割**して、複数のエージェントの作業を見渡せます。会話しながら、隣のペインでコードやGitの差分を読んだり、Boardでチームの進捗を確認したりできます。Clientでは、Files・個別のファイル・Gitのタブを右クリックして「新しいウィンドウに移動」を選べます。

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/workspace-split-light.png">
  <img src="docs/images/workspace-split-dark.png" alt="左に Claude Code との会話、右上に Files のファイルツリーとダークモードを切り替えるコード、右下にチームの進捗を示す Board">
</picture>

- **Files**　ファイルツリーにGitの状態をバッジで表示し、未保存の編集と外部の変更が競合すると自動保存を停止します。「差分を表示」で内容を比べてから、再読み込みか上書きを選べます。Terminalの `README.md:10-20` を開くと、Markdownを整形したまま該当箇所を強調表示します。フォルダーはZIPでダウンロードできます。
- **外部エディター**　Clientでは、VS Code系・ZedでローカルとリモートHost（SSH）のファイルやフォルダー、指定行を開けます。ローカルではSublime TextやJetBrainsの各IDEも使えます。WebUI・モバイルは対象外です。
- **スニペットと Quick Open**　よく使う指示やコマンドを保存し、`Ctrl+Shift+E` またはモバイルの補助キーから、接続中のすべてのHostを対象に検索できます。`{{名前}}` などのプレースホルダーには使うたびに値を入力できます。Hostに保存するため、秘密情報は含めないでください。`Ctrl+Shift+K` でHostをまたいでworktree・Terminal・PRに移動できます。検索語を入力すると、HostごとのRecords・Automations・Teams・AI Agents・設定、リポジトリごとのIssuesも探せます。
- **ポートと実行コマンド**　worktreeごとに連続する10個のポートを割り当て、先頭の番号を環境変数 `IORI_PORT` で渡します。Clientでリモートの `localhost` リンクを開くと自動でポートを転送します。実行コマンドを保存し、worktreeの作成後や削除前に実行するコマンドも設定できます。
- **Automations**　スケジュールやLAN・VPN内のWebhookで、単独のCLIやチームを自動で起動できます。「1回」では未来の日時を指定します。実行後は無効になり、そのまま指示や名前を編集できます。「今すぐ実行」で起動した会話をその場で開けます。GitリポジトリでIssueによる起動を有効にすると、Hostと連携したアカウントが未解決のIssueに指定のラベルを付けたときにも起動します。

## ガイド

[はじめてのセットアップガイド](guides/getting-started.ja.md) · [外出先からの接続](guides/remote-access.ja.md) · [セルフホスト WebUI](guides/self-hosted-webui.ja.md) · [WSL](guides/wsl.ja.md) · [CLI 定義の追加](guides/cli-definitions.ja.md) · [OpenCode Go の利用枠](guides/opencode-usage.ja.md)

<details>
<summary>ソースからビルドする</summary>

Node.js 24、pnpm 11、[rust-toolchain.toml](rust-toolchain.toml) のRustと、OSごとの [Tauri の準備](https://v2.tauri.app/start/prerequisites/)が必要です。

```sh
pnpm install --frozen-lockfile
pnpm --filter @iori/host build:native
pnpm --filter @iori/host dev     # Host を起動
pnpm --filter @iori/host invite  # 別の Terminal で招待を作成
pnpm tauri dev                   # Client を起動
```

詳細は [DEVELOPMENT.md](DEVELOPMENT.md) を参照してください。

</details>

## このプロジェクトについて

ioriは個人で余暇に開発し、[MIT ライセンス](LICENSE)で公開しています。不具合や要望は [GitHub Issues](https://github.com/ioriapp/iori/issues) へお寄せください。対応や返答は約束できません。現在、PRは受け付けていません。脆弱性の報告は [SECURITY.md](SECURITY.md) を参照してください。
