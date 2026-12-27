# Releaseと公開

Releaseの配布物・バージョンと公開方針を変える時に読む。コマンドでのHostの導入と更新は[Hostの導入と更新](host-install-update.md#コマンドでの導入と更新)、Clientの自己更新は[Clientの自己更新](client-update.md)が持つ。

## 配布物

GitHubのReleaseには `vX.Y.Z` のタグを付け、次のファイルを添付する。ファイル名にバージョンを含めず、`latest/download/<名前>` で最新の安定バージョンを取得できるようにする。

| 名前                                                                                      | 内容                                                                                               |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `iori-setup-windows-x64.exe`                                                              | Windows Client。TauriのNSISによる本人ユーザー向けのインストーラー                                  |
| `iori-linux-x64.deb`、`iori-linux-x64.AppImage`                                           | Linux Client。Ubuntu 22.04のDockerでbuildし、Ubuntu 22.04・Debian 12以降で動かす                   |
| `iori-macos-arm64.dmg`                                                                    | macOS Client（Apple Silicon）の初回インストール用                                                  |
| `iori-macos-arm64.app.tar.gz`、`iori-macos-arm64.app.tar.gz.sig`                          | macOS Clientの更新用アーカイブ（最上位は `iori.app`）とTauri updaterの署名                         |
| `iori-host-linux-x64.tar.gz`、`iori-host-windows-x64.zip`、`iori-host-macos-arm64.tar.gz` | Host。Nodeのruntimeとnative module（irohのaddon、node-pty）を含み、Nodeやpackage managerを求めない |
| `iori-web-linux-x64.tar.gz`、`iori-web-windows-x64.zip`                                   | セルフホストWebUIの単体実行ファイル（`iori-web`・`iori-web.exe`）。Hostとは別に導入する            |
| `install.sh`、`install.ps1`                                                               | Hostをコマンドで導入・更新するスクリプト                                                           |
| `release.json`、`release.json.sig`                                                        | バージョン、commit、各配布物の名前・サイズ・SHA-256と、`release.json`の元のbyte列へのEd25519署名   |
| `updater.json`とWindows・Linuxの更新ファイルの `.sig`                                     | Tauri updater用のバージョンと、Windows・Linux（形式別）・macOSの更新ファイルのURLと署名            |

[セルフホストWebUI](self-hosted-webui.md)の単体実行ファイルにはWeb画面を埋め込む。Linux向けの配布物は、公開前に `web-linux` で起動から終了までを確認する。

Dockerを使う場合は、GitHub Container Registry（GHCR）から `ghcr.io/ioriapp/iori-web:vX.Y.Z` を取得できる。Releaseの公開後にGitHub Actionsが `linux/amd64` と `linux/arm64` 向けのイメージを作成し、同じタグで公開する。開発バージョン（pre-release）では `latest` を更新しない。安定バージョンに昇格すると、同じイメージを `ghcr.io/ioriapp/iori-web:latest` でも取得できる。

Release情報、Tauri updater、Windowsのコード署名にはそれぞれ別の鍵を使う。保管中のAPK署名鍵とも区別する。updaterの公開鍵はClientの `tauri.conf.json` に埋め込む。Release情報の署名の公開鍵の正本は [release-public-key.txt](../../release-public-key.txt)。人がコマンドで実行する導入スクリプト（`install.sh`・`install.ps1`）もRelease情報のEd25519署名と配布物のサイズ・SHA-256を確かめてから展開する（LinuxはOpenSSL、macOSはOpenSSL 3を使う）。ClientからのSSH導入では、ClientがRelease情報の署名を確かめ、そのSHA-256を同梱の導入スクリプトへ渡して接続先の取得物を確かめる。Windowsのコード署名は[公開の準備](#公開の準備)に従う。

## バージョン

バージョンの正本はリポジトリのルートにある `release-version.json` の `version`（SemVer）だけである。Client、Host、`iori-web`、Release情報に同じバージョンを埋め込む。公開のたびにバージョンを上げるcommitをmainへマージする。

## 届けることと戻すこと

Windows ClientはReleaseから前のインストーラーを入れ直して戻せる。macOS Clientは前のDMGからアプリを入れ直せる。Hostはバージョンを指定して同じコマンドを実行すると前のバージョンへ戻せる。ClientからのHostの更新で新しいバージョンが起動できなかった時は、[ClientからのHostの更新](host-update.md#進行と結果)のとおり前のバージョンと保存データへ自動で戻す。導入スクリプト（`install.sh`・`install-bundle.ps1`）による手動更新でも、新しいHostの起動に失敗した時は前のバージョンへ戻して再起動を試みる。それ以外に戻すための専用の仕組みは作らない。

## 公開の準備

最低限のOSSとして一般公開する。ドメインは取らない。名前は iori とする。公開用リポジトリはGitHubのOrganization `ioriapp` の `ioriapp/iori` に置き、アプリのID（Windowsのidentifier・Androidのpackage）は `io.github.ioriapp.iori` にする。個人のアカウントで出すとIDに個人の名前が永久に残り、個人の活動とioriを切り離せないため、Organizationを使う。LICENSEの著作権者は `The iori Authors` と書く。IDは公開の後に変えると全てのユーザーが入れ直しとデバイスの登録のし直しになり、Google Playでは一度出すと変えられない。リポジトリを後で移してもIDは変わらない。Google Play・Apple・Microsoft StoreはIDのドメインの持ち主を確かめず、Flathubは `io.github.<持ち主>.<リポジトリ名>` に対応するGitHubのURLが実在することを求める。時期は準備ができ次第。

- **アイコン**: 藍の地に斜めの帯3本のアイコンへ、公開の前に替える。
- **ライセンス**: MIT。同梱するNodeのruntime・フォント（OFL）・caniuse-lite（CC-BY）などの第三者のライセンス表示を配布物とリポジトリに置く。
- **配布の経路と更新のチャンネル**　開発はForgejoで続け、Releaseは公開用のGitHubリポジトリだけに置く。開発バージョンは細かな修正ごとにpre-releaseとして公開する。確認済みの開発バージョンは、配布物を作り直さずにpre-releaseの指定を解除して安定バージョンに昇格する。ClientとHostの更新は、既定では安定バージョンだけを対象にし、Clientの設定「開発バージョンを受け取る」でpre-releaseも対象にする。Releaseの添付ファイルは作成機で作り、Release情報に署名する。署名鍵をGitHub Actionsに渡さない。
- **バージョンの間の互換**: 公開の後は、最後の安定バージョンの保存データ・設定・デバイスの登録を、後のバージョンがそのまま引き継ぐ。安定バージョンの間の開発バージョンだけで使った一時的な形は、引き継がなくてよい。
- **公開用のREADME**: 英語を主にし、日本語版（`README.ja.md`）を並べる。何ができるか、入れ方、接続方法（LAN・VPNか、自分で立てたRelay）、WindowsのSmartScreenの警告の進み方を書く。個人の開発で対応を約束しないことも書く。
- **報告の窓口**: 使う人からの報告はGitHubのIssueで受ける。脆弱性は `SECURITY.md` とGitHubの非公開の報告（private vulnerability reporting）で受ける。
- **LinuxのClient**: debとAppImage。自己更新はTauri updater（[Clientの自己更新](client-update.md#linux)）。WebKitGTK 4.1が要るので、Ubuntu 22.04・Debian 12以降を対象にする。Flatpak・Snapは隔離がPTYとHostの常駐とぶつかるので出さない。
- **AppImageのソース**: buildで同梱ライブラリとruntimeのソースを集め、公開時にGitHubの `appimage-sources` Releaseと、必要に応じて番号を付けた後続のReleaseへ自動で追加する。これらはpre-releaseとする。
- **Linuxの「このPC」**: Clientから既存の `install.sh` を呼んで導入する（SSH導入と同じく、ClientがRelease情報の署名を確かめる）。
- **macOS（Apple Silicon）**　HostとClientを配布する。Clientはアドホック署名を使い、AppleのDeveloper IDによる署名と公証は行わない。初回起動時の「このまま開く」と、更新後のキーチェーンへのアクセスの再許可を案内する。[自己更新](client-update.md#macos)では `darwin-aarch64` のアーカイブにTauri updaterの署名が必要である。
- **モバイル**　AndroidとiPhoneは[セルフホスト WebUI](self-hosted-webui.md)をブラウザ・PWAで使う。APKの配布は終了し、将来のストア公開に備えてAndroidのソース、ビルド・署名スクリプト、署名鍵を保持する。APKの作成と実機確認はReleaseと安定バージョンへの昇格の条件から外す。
- **Windowsのコード署名**: 初回の公開は署名なしで出し、READMEにSmartScreenの警告の進み方を書く。公開用リポジトリができたらSignPath Foundation（OSS向けの無償の署名）へ申し込む。
