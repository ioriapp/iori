<div align="center">
  <img src="apps/client/src/assets/iori-icon.svg" alt="iori" width="72" height="72">
  <h1>iori</h1>
  <p><strong>自分のマシンで動く CLI の AI エージェントを、PC からも Android からも、CLI 自身の画面のまま使い続けられるアプリ。アカウント不要、iori のサーバーも通りません。</strong></p>

  <p>
    <a href="https://github.com/ioriapp/iori/releases/latest"><img src="https://img.shields.io/github/v/release/ioriapp/iori?style=flat-square&color=3b82f6" alt="最新リリース"></a>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/ioriapp/iori?style=flat-square&color=475569" alt="MIT ライセンス"></a>
    <img src="https://img.shields.io/badge/Client-Windows%20%7C%20Linux%20%7C%20Android-26324B?style=flat-square" alt="Client 対応 OS: Windows・Linux・Android">
    <img src="https://img.shields.io/badge/Host-Windows%20%7C%20Linux-26324B?style=flat-square" alt="Host 対応 OS: Windows・Linux">
  </p>

  <p>
    <a href="README.md">English</a> | <strong>日本語</strong>
  </p>

  <p>
    <a href="#iori-の特徴">iori の特徴</a> ·
    <a href="#できること">できること</a> ·
    <a href="#対応-cli">対応 CLI</a> ·
    <a href="#仕組みとプライバシー">仕組みとプライバシー</a> ·
    <a href="#インストール">インストール</a> ·
    <a href="#ガイド">ガイド</a> ·
    <a href="#ソースからビルドする">ソースからビルドする</a>
  </p>
</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-light.png">
  <img alt="iori で動く Claude Code と横に開いたプロジェクトのファイル、サイドバーの worktree 一覧とステータスバーの利用枠" src="docs/images/hero-dark.png">
</picture>

> スクリーンショットは英語表示のものです。アプリ自体は日本語表示にも切り替えられます。

## iori の特徴

- **CLI 自身の画面のまま、既存の環境を活かせる:** CLI は実 PTY で動作し、既存の契約、hooks、MCP サーバー、Skill、sandbox を引き続き使えます。Claude Code・Codex・Pi・OpenCode・Grok Build では、最近使ったフォルダーを開いたり、過去の会話を一覧から選んで再開したりできます。Cursor CLI・Antigravity CLI や独自の CLI も起動できます。
- **常時稼働する Host と暗号化直接接続:** プロジェクトのある Windows・Linux マシンで **iori Host** が動き、手元の Windows・Linux・Android から **iori Client** で接続します。Client を閉じても、PC と Android を切り替えても、Host を更新してもエージェントは動き続けます。LAN や VPN（または自前の Relay）でエンドツーエンド暗号化して直接接続し、アカウントも iori が運営するサーバーも不要です。
- **利用枠まで見渡せるマルチ CLI の Team:** 役割と難易度ごとに異なる CLI やモデルを割り当てて連携できます。利用枠の残量下限や消費ペースに応じて自動で候補を切り替えられ、全 Team 横断のモデル一括置換や、**Records** による 1 回目受け入れ率とトークン量の比較にも対応しています。
- **Terminal の周りに揃った開発環境:** worktree ごとの自動ポート割り当て、保存済み実行コマンド、リモート Host 上の `localhost` 自動ポート転送、オプトインのリモート Webプレビューを備えています。自動保存エディターと Markdown 整形表示、エージェントへ送信できる Git 差分コメント、GitHub・Forgejo・Gitea の PR・CI 連携も 1 つのアプリにまとめています。

## できること

### 複数 Host をまたぐ CLI ワークスペース

1 つの Client から複数の Windows・Linux Host へ同時に接続し、ネイティブアプリ（Tauri + Rust）のなかで全プロジェクトを管理できます。

- **分割ペインと別ウィンドウ切り出し:** 複数の CLI とシェルを並べて動かせます。PC では **Files** や **Git** のタブを別ウィンドウへ切り出し、メイン画面と連携したまま広く見渡せます。
- **全 Host 横断のクイック移動:** `Ctrl+Shift+K`（macOS は `Cmd+Shift+K`）で、任意の Host・worktree・エージェント・Terminal・PR へ即座に移動できます。Terminal や編集欄にフォーカスがある状態でも使えます。
- **CLI と Host を横断するスニペット:** よく使うプロンプトやコマンドを `{{名前}}` のプレースホルダー付きで保存し、接続中のすべての Host から名前で検索できます（PC は `Ctrl+Shift+E` / `Cmd+Shift+E`、モバイルはキー帯から）。入力先へ挿入して送信前に編集できます。
- **大規模な並行作業の整理:** 重要な worktree のピン留め、実行中のプロセスを停止せずに隠せるアーカイブ、「作業中のみ」フィルター、確認画面から対象を選べる配下 Terminal の一括終了を備えています。
- **利用枠とクレジットの常時表示:** ステータスバーで各 CLI の周期利用枠、経過時間に対する消費ペースの目安、従量課金クレジット、保存済みレート制限リセットを確認できます。

### Team による役割分担・Board・Records

<img alt="Orchestrator が計画して委譲し、Codex の Worker が実装して報告、Claude Code の Reviewer が確認し、Orchestrator が両方を受け入れる。Board が計画の進捗を表示する" src="docs/images/team-delegation-dark.gif">

大きな仕事は、複数のエージェントからなる **Team** に任せられます。**Orchestrator** がユーザーと相談して目標と計画を決め、Worker・Reviewer・Scout・Advisor などの役割へ仕事を委譲します。

- **役割と難易度ごとの CLI・モデル割り当て:** 高・中・低の難易度ごとに異なる CLI、モデル、Effort、速度（`Standard` / `Fast` 等）、CLI 固有のオプション（Web 検索・MCP・サブエージェント等）を設定できます。開発・調査・執筆のテンプレートをもとに自由に編集できます。
- **利用枠に応じたフォールバックと一括置換:** 候補ごとに利用枠の残量下限と消費ペースの許容幅を設定でき、枠が逼迫したときに自動で別候補へ切り替えられます。モデル更新時は全 Team 横断（または単一 Team の下書き）で一括置換でき、履歴からいつでも以前のバージョンへ戻せます。
- **リアルタイムの Board:** Orchestrator の横に開き、計画の進捗、稼働中・完了した子エージェント、変更行数、トークン量を一覧できます。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/team-board-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/team-board-light.png">
  <img alt="4 件のタスクの計画と、実行中の Worker、報告済みの Reviewer、トークン量と変更行数が並ぶ Board" src="docs/images/team-board-dark.png">
</picture>

- **Records:** 役割ごとに各 CLI・モデル・Effort・速度・オプションの実績（1 回目の受け入れ率、差し戻し回数、所要時間、入出力トークン量、キャッシュヒット率）を比較でき、実績をもとに割り当てを見直せます。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/records-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/records-light.png">
  <img alt="1 回目の受け入れ率とトークン量で候補を比較する Records" src="docs/images/records-dark.png">
</picture>

### Git worktree・差分レビュー・Forge 連携（GitHub / Forgejo / Gitea）

サイドバーからタスクごとに Git の worktree を作成し、複数のエージェントや Team を変更が混ざらない状態で並行稼働させられます。

- **エージェントへ直接送信できる差分レビュー:** 作業ツリーやベースブランチ全体の差分を 1 列または並べて表示できます。確認済みのチェックや行コメントをつけて、まとめてエージェントへ送信できます。
- **日常の Git 操作:** ファイルやハンク単位の stage / unstage、変更の破棄、commit、fetch、pull、push、ファイル履歴の確認をアプリ内で完結できます。
- **GitHub・Forgejo・Gitea 連携:** PR・CI 統合タブで PR の確認と作成、CI ログの検索・再実行・キャンセルを行えます。失敗箇所やレビューコメントをエージェントへ直接送信でき、Issue から worktree とエージェントを開始することもできます。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/worktrees-git-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/worktrees-git-light.png">
  <img alt="サイドバーに並ぶ 3 つの worktree と、エージェントへ送信できる行コメント付きの Git 差分" src="docs/images/worktrees-git-dark.png">
</picture>

### Files・保存済みコマンド・ポート転送

別のエディターへ切り替えずに、エージェントの横でファイルの閲覧・編集・動作確認まで行えます。

- **Files と Markdown:** Git 変更状態バッジ付きファイルツリー、並べ替え、除外パターン、プロパティと下端の 1 行情報バーを備えています。外部変更の競合を保護する自動保存エディター、ファイル名移動（`Ctrl+P`）、全文検索（`Ctrl+Shift+F`）も使えます。Terminal の `docs/sign-in.md:13-19` や `src/app.ts:10-20` のようなリンクを押すと、Markdown は整形表示のまま該当ブロックを強調し、コードでは指定範囲を選択します。ファイルや画像のドラッグ＆ドロップ入力にも対応しています。
- **外部エディターで開く** — PC アプリのサイドバー、Files、Git、Terminal から、同じ PC 上のファイルやフォルダーを VS Code などで開けます。リモート Host の場合は、SSH 対応のエディターを選び、初回に SSH の接続先を指定します。
- **保存済み実行コマンドと削除前フック:** ワークスペースごとに開発サーバーやテストの実行コマンドを登録し、ステータスバーから起動・再起動・停止できます。worktree 削除前の自動コマンド実行も設定できます。
- **衝突しないポート枠とリモート `localhost` 転送:** worktree ごとに連続 10 ポート（`IORI_PORT`）を自動割り当てします。リモート Host の Terminal に出た `localhost` リンクをクリックすると、暗号化接続経由でポートを自動転送して手元のブラウザで開けます。
- **オプトインのリモート Webプレビュー:** Host ごとに必要なときだけ隔離した Chromium 系ブラウザ（導入済みブラウザまたは Chrome for Testing）を有効にし、ポート転送や外部公開なしで PC・Android・セルフホスト WebUI のタブから Host 上の開発サーバーを確認・操作できます。確認中のタブは同じ worktree で実行中の Agent と「表示のみ」または「表示と操作」の権限で時限共有でき、ユーザー操作で即座に共有を停止できます。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/files-markdown-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/files-markdown-light.png">
  <img alt="Git 状態バッジ付きファイルツリー、指定範囲を強調した Markdown 整形表示、下端の情報バーを表示する Files" src="docs/images/files-markdown-dark.png">
</picture>

### Automations

**Automations** は、決まった時刻のスケジュール、LAN 内からの Webhook、GitHub・Forgejo・Gitea の Issue に付いたラベルを契機に、CLI エージェントや Team を自動で開始します。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/automations-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/automations-light.png">
  <img alt="毎日のスケジュール、Webhook、Issue ラベル起動を設定する Automation 編集画面" src="docs/images/automations-dark.png">
</picture>

### Android Client と Attention

**Attention** には、接続中のすべての Host と Team から、ユーザーの判断が必要な承認待ちと質問だけが集まります。Android ではエージェント本来の画面を開き、画面下の補助キーバーや画像添付を使って回答できます。Google のサービスを使わない **UnifiedPush**（ntfy など）に対応し、アプリを閉じている間も承認待ちの通知を受け取れます。

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/mobile-attention-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/mobile-attention-light.png">
    <img alt="Android の Attention に並ぶ承認待ちと質問" src="docs/images/mobile-attention-dark.png" width="320">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/mobile-terminal-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/images/mobile-terminal-light.png">
    <img alt="Android で開いた Claude Code の承認画面と補助キーバー" src="docs/images/mobile-terminal-dark.png" width="320">
  </picture>
</p>

## 対応 CLI

次の 7 つの CLI は iori で動作を確認しています。ほかにもいくつかの CLI 定義を同梱しており、**AI Agents → CLIを追加** から定義ファイルで任意の CLI を追加できます（[CLI 定義追加手順](guides/cli-definitions.ja.md)）。

| CLI                 | 状態・承認通知   | 利用枠・クレジット                                          | モデル・Effort・速度 | 会話の再開           |
| ------------------- | ---------------- | ----------------------------------------------------------- | -------------------- | -------------------- |
| **Claude Code**     | 状態・承認・質問 | 利用枠・従量課金クレジット                                  | モデル・Effort・速度 | 再開・過去会話の検出 |
| **Codex**           | 状態・承認・質問 | 利用枠・クレジット・レート制限リセット                      | モデル・Effort・速度 | 再開・過去会話の検出 |
| **Pi**              | 状態             | —                                                           | モデル・Effort       | 再開・過去会話の検出 |
| **OpenCode**        | 状態・承認・質問 | OpenCode Go 利用枠（[ガイド](guides/opencode-usage.ja.md)） | モデル・Effort       | 再開・過去会話の検出 |
| **Cursor CLI**      | 状態             | —                                                           | モデル               | セッション再開       |
| **Antigravity CLI** | 状態・質問       | 利用枠・クレジット                                          | モデル・Effort       | セッション再開       |
| **Grok Build**      | 状態・承認       | 利用枠                                                      | モデル・Effort       | 再開・過去会話の検出 |

> **セキュリティ上の注意:** ほかの人が作った CLI 定義は、中身を確認してから追加してください。定義は Host の上でユーザーの権限でコマンドやスクリプトを実行し、CLI の設定に hooks を書き込みます。

## 仕組みとプライバシー

```text
PC Client（Windows / Linux）  ──┐
                                ├─ エンドツーエンド暗号化（iroh: LAN / VPN 直接接続、または自前 Relay）
Mobile Client（Android）      ──┘
                                │
                                ▼
iori Host（Windows / Linux）  ──► Terminal デーモン（実 PTY。Client 終了や Host 更新をまたいで継続）
                              ──► Files・Git worktree・ポート転送・Forge 連携・Automations
```

- **アカウント不要・テレメトリなし・iori サーバーなし:** 会話状態、設定、実績はすべて自分のマシンに保存されます。
- **エンドツーエンド暗号化の直接接続:** [iroh](https://github.com/n0-computer/iroh) を使い、LAN や VPN（Tailscale・WireGuard など）経由で直接接続します。直接届かない環境では、自分で立てた `iroh-relay` を指定できます。
- **1 回限りの招待と OS の秘密保護:** 新しいデバイスは期限付き・1 回限りの QR コードまたは招待コードで登録し、いつでも登録解除できます。鍵や認証情報は OS のキーリング（Linux の GNOME Keyring / KWallet、Windows の資格情報マネージャー）で保護します。
- **更新をまたぐ Terminal デーモン:** 独立した Terminal デーモンにより、Client を閉じてもデバイスを切り替えても、Host を更新しても稼働中の CLI とシェルが維持されます。

## インストール

### 1. iori Client をインストールする

| OS                                        | ダウンロードと補足                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Windows**                               | [インストーラー（`iori-setup-windows-x64.exe`）](https://github.com/ioriapp/iori/releases/latest/download/iori-setup-windows-x64.exe)を実行します。現在のユーザーのみにインストールされます。コード署名をしていないため、Microsoft Defender SmartScreen の警告が出た場合は「詳細情報」→「実行」で進めてください。                                              |
| **Linux**（Ubuntu 22.04・Debian 12 以降） | [`.deb` パッケージ](https://github.com/ioriapp/iori/releases/latest/download/iori-linux-x64.deb)を `sudo apt install ./iori-linux-x64.deb` でインストールするか、[AppImage](https://github.com/ioriapp/iori/releases/latest/download/iori-linux-x64.AppImage) に実行権限をつけて開きます。どちらも GNOME Keyring や KWallet などの OS のキーリングが必要です。 |
| **Android**                               | [APK（`iori-android-arm64.apk`）](https://github.com/ioriapp/iori/releases/latest/download/iori-android-arm64.apk)を開き、求められたらブラウザやファイルアプリに「この提供元を許可」を有効にしてください。[Obtainium](https://github.com/ImranR98/Obtainium) で Release を追うこともできます。                                                                 |

### 2. iori Host をインストールする

Windows・Linux では、**iori Client** で **iori Hostをセットアップする** を選び、**この PC** を指定すると、インストールから Client との登録まで自動で完了します。

別の Linux・Windows マシンへ SSH で導入する場合は **別のマシン（SSH）** を選びます（`~/.ssh/config` の設定を使用します）。Windows では SSH 接続するユーザーがその PC の管理者である必要があります。管理者でない場合は、その PC 自身で Host をインストールし、管理者に「ほかのデバイスからの接続を許可する」を有効にしてもらってから、招待コードで登録してください。

Terminal からコマンドでもインストールできます（通常のユーザーで実行でき、管理者権限は不要です）。

```sh
# Linux
curl -fsSL https://github.com/ioriapp/iori/releases/latest/download/install.sh | sh
```

```powershell
# Windows（PowerShell）
irm https://github.com/ioriapp/iori/releases/latest/download/install.ps1 | iex
```

コマンドでインストールすると、Host が招待を QR コードと招待コードで表示します。Client の **招待で接続する** で貼り付けるか QR コードを読み取って登録します。後から別デバイスを追加する場合は、Host で `iori-host invite` を実行します。

### 3. 接続と更新

- **LAN / VPN と Windows ファイアウォール:** LAN や VPN で直接接続します。Windows の Host へスマートフォンや別 PC から接続するには、Host 設定の **接続** で **ほかのデバイスからの接続を許可する** を押してください（Windows の「ユーザー アカウント制御」が表示されます）。
- **自前 Relay:** 直接接続できない環境では、自分で立てた `iroh-relay` の URL を Host 設定の **接続** へ入力すると、直接接続を試行して届かないときだけ Relay を経由します。
- **更新:** 新しいバージョンがあると設定にインジケーターが表示されます。Client は **設定 → この PC → 一般** から、Host は各 Host の **バージョン** から更新でき、Host は Client と同じバージョンに揃います。開発中のバージョン（pre-release）も受け取るには、同じ画面の **開発バージョンを受け取る** を ON にします。

## ガイド

- [外出先から iori に接続する](guides/remote-access.ja.md) — Tailscale・VPN・自前 `iroh-relay`・UnifiedPush 通知の設定手順
- [セルフホスト WebUI](guides/self-hosted-webui.ja.md) — `iori-web` を単体または Docker で起動し、ブラウザや PWA から iori を使う手順
- [WSL で iori Host を動かす](guides/wsl.ja.md) — Windows 上の WSL 内で Host を導入・接続する手順
- [CLI 定義追加手順](guides/cli-definitions.ja.md) — ほかの CLI 向けの定義ファイル・hooks・モデル一覧・利用枠スクリプトの書き方
- [OpenCode Go の利用枠](guides/opencode-usage.ja.md) — OpenCode Go の周期利用枠を iori に表示する設定

## ソースからビルドする

Node.js 24、pnpm 11、[rust-toolchain.toml](rust-toolchain.toml) の Rust と、OS ごとの [Tauri の準備](https://v2.tauri.app/start/prerequisites/)が必要です。

```sh
pnpm install --frozen-lockfile
pnpm --filter @iori/host build:native
pnpm --filter @iori/host dev     # Host を起動する
pnpm --filter @iori/host invite  # 別の Terminal で: 招待を作成する
pnpm tauri dev                   # Client を起動する
```

開発の詳しい手順は [DEVELOPMENT.md](DEVELOPMENT.md) にあります。

## このプロジェクトについて

iori は個人が空いた時間に開発しています。対応や返答は約束できません。不具合や要望は [GitHub の Issue](https://github.com/ioriapp/iori/issues) へお寄せください。Pull request は今は受け付けていません。脆弱性の報告は [SECURITY.md](SECURITY.md) を参照してください。

[MIT ライセンス](LICENSE)で公開しています。
