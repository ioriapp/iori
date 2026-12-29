# はじめてのセットアップガイド

[English](getting-started.md) · [README](../README.ja.md)

PCだけで使う場合は、最初のセクションでセットアップが完了します。開発用のマシンが別にある場合は、[別のマシンに Host をインストールする](#別のマシンに-host-をインストールする)へ進んでください。

## PC で使い始める

### 1. PC アプリをインストールして起動する

手元のPCにアプリ（iori Client）をインストールします。

- **Windows（x64）**　[インストーラー（.exe）](https://github.com/ioriapp/iori/releases/latest/download/iori-setup-windows-x64.exe)を実行します。インストーラーは未署名のため、SmartScreenの警告が表示される場合があります。ダウンロード元を確認してください。
- **macOS（Apple Silicon）**　[ディスクイメージ（.dmg）](https://github.com/ioriapp/iori/releases/latest/download/iori-macos-arm64.dmg)を開き、ioriを「アプリケーション」フォルダー（`/Applications`）にコピーして、そこから起動します。ioriはAppleのDeveloper IDによる署名と公証を受けていないため、初回起動時にmacOSが開発元を確認できないことがあります。公式リリースから入手し、改ざんされていないことを確認できた場合だけ、[「システム設定」→「プライバシーとセキュリティ」→「このまま開く」](https://support.apple.com/ja-jp/102445)を選びます。

  確認が済んでいれば、「このまま開く」の代わりにMacのTerminalで次のコマンドを実行し、ioriを開くこともできます。マルウェアの検出やアプリの破損を知らせる警告が表示された場合は、どちらの方法でも開かないでください。

  ```sh
  xattr -rd com.apple.quarantine /Applications/iori.app
  ```

  このコマンドはダウンロード時に付く隔離属性だけを削除します。アプリの署名や公証、安全性の確認は行いません。

- **Linux（x64、Ubuntu 22.04・Debian 12 以降）**　アプリが秘密鍵を保存するために、OSのキーリング（Secret Service）が必要です。次のどちらかを選び、ダウンロード先のフォルダーでコマンドを実行します。
  - [Deb パッケージ](https://github.com/ioriapp/iori/releases/latest/download/iori-linux-x64.deb)を使う場合は、`sudo apt install ./iori-linux-x64.deb` でインストールします。
  - [AppImage](https://github.com/ioriapp/iori/releases/latest/download/iori-linux-x64.AppImage) を使う場合は、`chmod +x iori-linux-x64.AppImage` で実行権限を付与し、`./iori-linux-x64.AppImage` で起動します。

### 2. 同じ PC に iori Host をセットアップする

1. PCアプリを起動し、「iori Hostをセットアップする」を選びます。iori Hostは、プロジェクトのファイルを扱い、Claude CodeやCodexなどのコマンドラインツール（CLI）を実行します。
2. 「このデバイスの名前」を確認し、「インストール先」で「この PC」（macOSでは「この Mac」）を選びます。WindowsでこのPCだけを使う場合は、「ほかのデバイスからの接続を許可する」のチェックを解除できます。
3. 「インストールする」を選びます。Windowsでほかのデバイスからの接続を許可する場合は、「ユーザー アカウント制御」の確認画面で許可します。

<picture>
  <source media="(prefers-color-scheme: light)" srcset="../docs/images/getting-started-setup-ja-light.png">
  <img src="../docs/images/getting-started-setup-ja-dark.png" alt="初回起動時の画面。「iori Hostをセットアップする」と「招待で接続する」が表示されている">
</picture>

インストールが完了すると、PCアプリが同じPCのHostに自動で接続します。招待コードの入力は不要です。すでにHostがある場合は、「このiori Hostに登録する」を選ぶと接続できます。

### 3. CLI にログインしてプロジェクトを開く

1. 同じPCに[使いたい CLI](../README.ja.md#対応-cli) をインストールします。普段使っているシェルでCLIを起動し、ログインして使えることを確認します。
2. ioriのサイドバーで「フォルダーを追加」を選びます。
3. 「最近使ったフォルダー」からプロジェクトを選びます。一覧にない場合は「参照」を開き、「フォルダーのパス」にプロジェクトのパスを入力して「追加」を選びます。

<picture>
  <source media="(prefers-color-scheme: light)" srcset="../docs/images/getting-started-folder-ja-light.png">
  <img src="../docs/images/getting-started-folder-ja-dark.png" alt="「フォルダーを追加」画面。「最近使ったフォルダー」と「参照」タブが表示されている">
</picture>

### 4. CLI を選んで最初の依頼を送る

開始画面で、ログインしたCLIを選びます。チームを設定している場合は、ここでチームも選べます。Teamsの「編集」からチームを作成できます。すでにファイルや会話が開いている場合は、タブの横の「＋」（新しいタブ）から開始画面を開きます。

<picture>
  <source media="(prefers-color-scheme: light)" srcset="../docs/images/getting-started-start-ja-light.png">
  <img src="../docs/images/getting-started-start-ja-dark.png" alt="開いたプロジェクトで CLI やチームを選ぶ開始画面">
</picture>

TerminalにCLIが表示されたら、「このプロジェクトの起動方法を教えてください」などと入力し、Enterキーで送信します。

### 5. プロジェクトの変更を確認する

「開始」やタブの「＋」からFilesを開きます。空のMarkdownファイルはそのまま書き始められます。AIエージェントと同じファイルを編集して保存が競合したら、「差分を表示」でHostの内容と未保存の変更を比べます。「再読み込み」は手元の編集を破棄し、「上書き」は手元の内容でHostのファイルを置き換えます。

Gitリポジトリでは次の操作もできます。

- Gitで差分を確認し、commitします。上流ブランチがないときは「ブランチを公開」、未送信のcommitがあるときは件数付きのpushを選びます。push後に「PRを作成」が表示されたら、そのままプルリクエストを作成できます。
- GitHub・Forgejo・Giteaと連携している場合は、Issuesで題名や番号（例 `#123`）を検索できます。続きがある場合は「続きを読み込む」で次のページも検索できます。「このIssueで開始」を選ぶと、Issue番号と題名を確認しながら新しいworktreeを作成できます。

## 設定を開く

PCの左下の歯車を押すと、更新のお知らせがあるときも、PCアプリでは「このデバイス」の「一般」、WebUIでは「このブラウザ」の「表示」が開きます。上部のタブで設定の対象を選びます。

- **このデバイス**（WebUIでは「このブラウザ」）で表示や通知を設定します。
- **Host** と **ワークスペース** では、左の一覧から選ぶと右に詳細が表示されます。設定で別のHostを選んでも作業画面は切り替わりません。長いページでは「目次」から各項目に移動できます。
- **モバイルとWebUI** でWebUIをセットアップします。WebUIではこの位置に「ブラウザ」があり、ブラウザの招待や登録解除ができます。

スマートフォンでは作業の一覧の下から設定を開くと「このブラウザ」の一覧が表示されます。各タブの一覧から詳細を開きます。「ブラウザ」だけは1画面で操作できます。

変更は項目ごとに保存できます。複数の項目を保存せずに画面を離れるときは「すべて保存」「保存しない」「キャンセル」から選びます。

## Android や iPhone から同じ Host に接続する

### 1. WebUI を起動してスマートフォンを登録する

WebUIへの接続は信頼できるLANやVPN内に限り、インターネットに直接公開しないでください。

Linux ARM64やDockerでWebUIを使う場合は、手順1の代わりに[HTTPSを設定](self-hosted-webui.ja.md#1-tailscale-serve-で-https-を設定する)し、[Docker Composeでの起動](self-hosted-webui.ja.md#docker-compose)と[ブラウザの招待](self-hosted-webui.ja.md#最初のブラウザを登録する)を手動で行います。

1. Windows・Linux・macOSのPCアプリで「設定」→「モバイルとWebUI」を開き、[WebUIをセットアップ](self-hosted-webui.ja.md#pc-アプリでセットアップする)します。
   - **このPCで使う場合**は「この PC」（macOSでは「この Mac」）を選びます。
   - **ノートPCを閉じたあとも使う場合**は、先に[常時起動のLinux x64サーバーにHostをインストール](#pc-アプリから-ssh-でインストールする)します。「リモートLinuxサーバー（SSH）」で同じサーバーを指定すると、ノートPCを閉じてもサーバー上のHostを操作できます。スリープ中のノートPC上のHostは操作できません。

   WebUIと同じマシンのHostを追加する項目にチェックを入れ、「インストールして招待」を選びます。**登録したすべてのブラウザから、このHostを操作できます。**

2. 招待用のQRコードをスマートフォンのカメラで1回読み取り、招待リンクを開きます。iPhoneではSafari、AndroidではChromeを使います。「デバイス名」を入力して「登録」をタップします。
3. アプリとして使う場合は、登録後に[ホーム画面に追加](self-hosted-webui.ja.md#スマートフォンのホーム画面に追加する)します。iPhoneでプッシュ通知を受け取るには、Safariの「共有」→「ホーム画面に追加」で「ウェブアプリとして開く」が表示されたらオンにし、「追加」をタップします。ホーム画面からioriを開いて[プッシュ通知](self-hosted-webui.ja.md#プッシュ通知)を有効にします。

**Hostを追加済みなら、以下の手順2〜4は不要です。** スマートフォンの一覧で、作業中のHostとプロジェクトを選び、同じ会話を開きます。

APKの配布は終了しました。Androidアプリをお使いの方は[移行手順](self-hosted-webui.ja.md#android-アプリから移行する)を参照してください。

### 2. PC で接続を許可する

ここからは、WebUIと別のマシンにあるHostなど、Hostを別途追加するときの手順です。

Hostと同じPCで `iori-web` の単体実行ファイルを使う場合は次へ進みます。別のマシンやDockerコンテナーから接続する場合は、PCアプリの「設定」→「Host」で対象のHostを選び、「接続」を開きます。

- **Windows**　許可済みの場合は次へ進みます。まだ許可していない場合は「ほかのデバイスからの接続を許可する」を選び、「ユーザー アカウント制御」（UAC）の確認画面で許可します。Windowsファイアウォールがすべてのネットワークでiori Hostへの受信接続を許可します。
- **Linux・macOS**　ファイアウォールを使っている場合は、表示されたポートへのUDP通信の受信を許可します。

### 3. PC で招待用の QRコードを表示する

PCアプリの「設定」→「Host」で同じHostを選び、「デバイス」で「新しいデバイスを招待する」を選びます。これはWebUIにHostを追加するための招待です。招待は1回限りで、有効期限があります。QRコードや招待コードをほかの人と共有しないでください。

<picture>
  <source media="(prefers-color-scheme: light)" srcset="../docs/images/getting-started-invite-ja-light.png">
  <img src="../docs/images/getting-started-invite-ja-dark.png" alt="PC の「デバイス」設定に表示された招待用の QRコードと招待コード">
</picture>

### 4. WebUI に Host を追加する

1. スマートフォンのWebUIで「QRコードを読み取る」を選び、PCに表示したHostのQRコードを読み取ります。カメラを使わない場合は、Hostの招待コードを貼り付けて「次へ」を選びます。
2. 接続先を確認し、「iori-webのデバイス名」を入力して「登録する」を選びます。**このWebUIに登録したすべてのブラウザで、追加したHostを操作できます。**
3. PCで開いたプロジェクトをスマートフォンの一覧から選び、同じ会話を開きます。

[外出先からの接続](remote-access.ja.md)や[プッシュ通知](self-hosted-webui.ja.md#プッシュ通知)も設定できます。

## 別のマシンに Host をインストールする

プロジェクトとCLIがあるマシンにHostをインストールします。手元のPCアプリからSSHでインストールするか、接続先のマシンでコマンドを実行します。

### PC アプリから SSH でインストールする

手元のPCからOpenSSHで接続できるWindows・Linux（いずれもx64）が対象です。接続先がWindowsの場合は、SSHでログインするユーザーに管理者権限が必要です。

1. PCアプリで「iori Hostをセットアップする」を選びます。すでに別のHostに接続している場合は、先に「設定」→「Host」から「iori Hostを追加する」を選びます。
2. 「インストール先」で「別のマシン（SSH）」を選びます。`~/.ssh/config` の一覧から接続先を選びます。手動で指定する場合は、`user@host` などを入力して「この接続先を使う」を選びます。
3. 初回接続時はホストキーのフィンガープリントが接続先のものと一致することを確認します。画面の案内に従って認証し、「インストールする」を選びます。
4. Windowsへのサインインを求められたら、SSHで使ったアカウントで接続先にサインインし、手元のPCで「このiori Hostに登録する」を選びます。

Windowsで管理者権限がない場合は、接続先のPCで直接セットアップし、管理者にほかのデバイスからの接続を許可してもらいます。そのPCで招待コードを表示し、手元のPCで「招待で接続する」を選びます。

### コマンドでインストールする

接続先のマシンで、CLIを使うユーザーとして次のコマンドを実行します。

**Linux・macOS（Apple Silicon）**

macOSでコマンドを使うにはOpenSSL 3が必要です。Macに直接インストールする場合は、PCアプリの「この Mac」からセットアップできます。SSHでのインストール先にMacは指定できません。

```sh
curl -fsSL https://github.com/ioriapp/iori/releases/latest/download/install.sh | sh
```

**Windows（PowerShell）**

```powershell
irm https://github.com/ioriapp/iori/releases/latest/download/install.ps1 | iex
```

Windowsでは、このコマンドでファイアウォールの設定は変わりません。別のデバイスから接続する前に、HostをインストールしたPCでアプリを開き、「このiori Hostに登録する」で接続してから[ほかのデバイスからの接続を許可します](#2-pc-で接続を許可する)。

初回インストール後にQRコードと招待コードが表示されます。後から招待を発行するには、接続先で `iori-host invite` を実行します。

1. 手元のPCアプリで「招待で接続する」を選びます。すでに別のHostを使っている場合は、「設定」→「Host」→「iori Hostを追加する」から選べます。
2. 招待コードを貼り付けて「次へ」を選びます。
3. 接続先を確認し、「登録する」を選びます。

接続後は、接続先のマシンでCLIにログインし、手元のアプリでそのHostの[プロジェクトを開きます](#3-cli-にログインしてプロジェクトを開く)。

## アプリと Host を更新する

- **アプリを更新する場合**は「設定」→「このデバイス」→「一般」を開きます。開発バージョンも使う場合は、先に「開発バージョンを受け取る」を有効にします。「接続中のiori Hostも更新する」を選ぶと、アプリの更新後に接続中のHostも新しいバージョンに更新します。
- **Hostだけを更新する場合**は、「設定」→「Host」の一覧上部にある「すべて更新」を選びます。対象のHostを確認し、「更新する」で今のアプリと同じバージョンにそろえます。1台だけ更新するには、対象のHostを選び、「バージョン」で「iori Hostを更新」を選びます。更新があるHostの行の歯車からは「バージョン」を直接開けます。

macOSでは、更新後にioriが[キーチェーンへのアクセス](https://support.apple.com/ja-jp/guide/keychain-access/kyca1331/mac)を再度求めることがあります。要求元が更新したioriであることを確認し、ログインキーチェーンのパスワードを入力して許可します。

CLIを実行するTerminalデーモンに互換性があれば、Hostの更新中も作業は続きます。停止が必要なHostでは、中断される作業を確認して「停止して更新する」を選びます。確認待ちが複数ある場合は「すべて停止して更新する」でまとめて進められます。ほかのHostの更新は確認を待たずに進みます。上記のインストールコマンドで更新する場合は、停止の案内だけが表示され、確認を待たずに更新が進みます。
