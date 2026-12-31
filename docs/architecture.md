# iori 技術設計

製品の目的・画面・ユーザーの操作は [製品仕様](product.md) が持つ。この文書は、実装を変えても守る技術上の責任の境界と、採用した方式を定める。

## 作りの原則

- **入力も出力もそのまま渡す。** ユーザーの入力はそのままCLIへ渡し、CLIの出力はそのまま画面へ届ける。本文に独自の前置き・隠れた指示を足さず、意味を組み替えない。
- **会話の正本はCLI自身の保存。** Hostは会話本文のコピーを持たない。過去の会話はCLI自身の再開機能で開き、HostはCLIの会話IDとiori自身の情報だけを持つ。
- **照合して拒否しない。** iori自身が保存したもの・自分が送るものを、revision・世代・byte位置・hashなどで照合して正常な読取や送信を拒否しない。検査は、外から受け取った値で保存や他の対象を壊さないための入口（形・範囲・権限）だけに置き、知らない項目は読み捨てる。
- **状態不明を失敗にしない。** 応答が遅い・状態が分からないだけで失敗と判定せず、画面へ「不明」等を出さない。固定の時間切れで「失敗した」「起きなかった」と決めない。上限は資源を守るためだけに置き、超えた時もページ送り等で内容を失わない。
- **結果不明の作用を自動で繰り返さない。** 送信・停止・回答がCLIへ届いたか分からない時は、同じ作用を自動で再送しない。再送はユーザーの操作にする。
- **CLI固有のことはCLIごとのアダプタが持つ。** 共通の処理と画面はCLIの名前・モデル名・設定IDで分岐しない。アダプタが能力と設定の説明を返し、共通側はそれを不透明な値として扱う。

上の原則のうち機械的に止められるもの（状態不明の表示、CLIの名前による分岐、固定の時間切れによる失敗判定、保存済みの値の照合による拒否）は、lintの規則で止める（[DEVELOPMENT](../DEVELOPMENT.md)）。

## 構成

```text
ブラウザ・PWA（PC・Android・iPhone）→ HTTPS → リバースプロキシ → iori-web → iroh → iori Host

iori Client（Windows・Linux・macOS。macOSはApple Silicon）
  React の共通の画面と操作
  └ Tauri の native 部分（Rust）
      ├ 通信: iroh、端末の鍵
      ├ 保存: 下書き・配置・読み位置（OSの鍵で暗号化）
      └ OS: ファイルの選択と保存、更新の導入
              │ LAN / VPN の直接接続。端末と Host の鍵で相手を確かめ、間を暗号化
iori Host（Windows・Linux・macOS。本人のユーザーで常駐）
  ├ 接続: 端末の登録・招待・失効、要求の受付
  ├ CLI: CLI自身の画面（PTY）
  │        └ CLI自身の会話の保存・設定・認証
  ├ Terminal: 別のデーモンへ入力・出力を中継
  ├ Webプレビュー（任意）: ブラウザの起動・接続先の制限・画面配信
  ├ Files・Git: OS のファイル操作（Root 内に限定）と本人の Git の読み取り・非破壊な日常操作
  └ 小さい SQLite: デバイスの登録、ワークスペース、チーム、CLIの会話ID、スニペット
Terminalのデーモン（Host本体と別のNodeプロセス）
  ├ node-pty、画面の保持、CLI hooks
  └ ioriコマンドの受け口（Host本体へ渡す）
```

| 部分     | 採用                                                                                                                                                                                                                                                           |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host     | Node.js LTS・TypeScript。node-ptyを直接使える。ClientにNodeを要求しない                                                                                                                                                                                        |
| Client   | Tauri 2・React。ClientとWebUIで同じ画面を使う。Tailwind CSS v4とshadcn/uiのフラット・ヘアラインUIで構成する                                                                                                                                                    |
| WebUI    | Hostが直接管理する同居サービス、または外部で管理する単体実行ファイル／Docker（`iori-web`）。`crates/iori-client-core`でTauri ClientとRust通信コアを共有し、Hostとは通常の`iroh`クライアントとして接続する（[セルフホスト WebUI](design/self-hosted-webui.md)） |
| 通信     | iroh。HostもClientもRustの`iroh`を使い、Hostは自前の小さいNode addonで呼ぶ                                                                                                                                                                                     |
| 保存     | HostとClientはSQLiteを使う。Clientで暗号化する値は[保存](#保存)を参照                                                                                                                                                                                          |
| Terminal | 別のデーモンのnode-ptyとheadlessのterminal emulator、Clientのxterm.js                                                                                                                                                                                          |

モバイルはセルフホストWebUIに統一する。本書のAndroidアプリ固有の記述は、将来のストア公開に備えて保持するソースに適用する。APKは配布しない。

資源の使い方と性能の目標は[HostとClientの資源の使い方](design/resource-use.md)が定める。

`apps/web`（`iori-web`）はルート `Cargo.toml` の `exclude` に置き、独自の `apps/web/Cargo.lock` と `scripts/licenses/` の `web` プロファイルで管理する（HTTP / WebSocket 依存をルート `Cargo.lock` へ混ぜて Terminal デーモンの互換性検査へ影響させないため）。共通の `crates/iori-client-core` はルート・`apps/client/src-tauri`・`apps/web` の 3 つの workspace から共有する。

依存のバージョン、native ABI、lockfileは固定する。調査時のバージョンや一つの環境での成功を、将来のバージョンや全OSの保証にしない。開発環境のマシン・ユーザー・パス・port・モデルを製品の既定値にしない。

## 共通の処理とOSの境界

共通の画面と処理は実行中のOSを知らない。OSの分岐、native path、鍵のAPI、DBのdriverは持たず、必要な操作を小さい口として受け取る。Rust・Kotlin・Hostのadapterは入出力と観測した事実を返し、成功・失敗の判断を作らない。画面から任意のSQL・シェル・native呼び出しを使える機能を作らない。

画面を閉じる、Clientを終了する、スマホが休止する、のどれもHost上の作業を止めない。HostはClientがいない間もCLIとTerminalを動かし続け、Clientが戻ったら現在の状態を返す。

Windowsの通知は標準のWinRT通知にprotocol activationのURLを付け、Tauri公式のdeep-linkとsingle-instance pluginで起動中・終了後とも同じ入口へ渡す。単一起動pluginが通知の押下で起動したprocessから前面表示の権限を既存Clientへ渡す。通知センターの履歴からも開けるように、実行中process内だけの通知callbackには依存しない。URLにフォルダーのパスや起動コマンドは載せず、Host公開鍵とTerminal IDから登録済みHost上の既存の対象を探す。

Hostは応答を通知用の一時状態にだけ持ち、会話の保存はCLIが担う。通知に出す文字は共通の処理で秘密を伏せ、制御文字を除く。WindowsのTagとGroupはTerminal IDとHost公開鍵、AndroidのIDは同じ対象からの安定した整数を使い、出力の繰り返し通知（実験的）は承認待ち・完了通知と別のTag・別の整数IDで上書きしない。

Clientの自己更新はHostとの通信から独立する。Reactは確認・取得・導入の小さなnativeのAPIと取得の進捗を使う。Windows・Linux・macOSではTauri公式updaterが取得と署名検証を行い、WindowsのNSISインストーラー、LinuxのAppImage、macOSの `iori.app` を使って更新する。macOSの更新用アーカイブは `darwin-aarch64` の `iori-macos-arm64.app.tar.gz` で、更新後にClientを再起動する。Linuxのdebは確認済みのbytesだけを本人限定の一時フォルダーへ置き、nativeが `pkexec dpkg -i` を1回実行し、成否に関わらず一時ファイルを回収する。取得先の正本は `release-source.txt` とし、buildに固定したHTTPSだけを許可する。WebUIは `iori-web` の更新で配信内容を切り替える。

Clientは登録済みのHostに認証済みの `webUi.*` 要求を送る。Hostは自分と同じマシンの本人のサービスだけを管理する。`host.info` で導入・稼働状態とバージョン、URLを知らせ、詳細は `webUi.status` で返す。Linuxでは `systemd --user` のlingerを確認し、アンインストール時には変更しない。SSHによるHostの導入とWebUIの管理は分離する。

Hostは署名を検証した `iori-web` とマシン内だけで管理通信を行う。WebUIを同居Hostに登録するときは公開鍵を照合し、Hostの招待や `relay.token`、管理用トークンをマシンの外やログへ出さない。ブラウザ用の招待は発行を要求したデバイスで一時的に表示する。ブラウザの認証はWebUIが担い、HostはWebUIを通常の登録デバイスとして扱う。

サービスとして管理するWebUIでは、Hostのローカル管理とWebUIの認証済み更新APIから[同じ自己更新処理](design/self-hosted-webui.md#webuiの更新)を呼び出す。Dockerやサービス管理外の単体実行ファイルは外部で管理し、Hostも更新APIも置き換えない。

WebUIのURLの照合はHTTPSでリダイレクトを追わず、起動ごとのIDを比較する。Tailscaleの状態と転送設定は読み取り専用で、一時転送と常時転送を区別し、リモートの新規導入でServeを使う場合は常時転送を必須とする。Funnel公開の検出時は導入・招待を拒否する。`iori-web` 自身も認証前に `Tailscale-Funnel-Request` を含む要求を拒否する。手動指定のHTTPS URLを含むCookie共有の確認は[WebUIへのアクセス方法](design/self-hosted-webui.md#webuiへのアクセス方法)に従う。

ClientからのHostのSSH導入ではnativeがOpenSSHの子processとその終了待ちを持つ。取消は接続のIDを指定し、導入と撤去結果の読取りが互いの接続を止めない。確認入力はClient実行ファイルの補助モードからloopbackへ渡し、起動ごとに作る秘密値を示した接続だけを受ける。回答・鍵・招待をログへ残さず、接続先でClient同梱の補助をHost同梱Nodeで実行し、本人限定の手元接続からHostの情報と招待を受け取る。OpenSSH configの候補解析と応答行の解析はOSに依存しない部分としてdesktop共通に置き、LinuxのCIでも検査する。利用手順と対象は[Hostの導入と更新](design/host-install-update.md#別のマシンssh)に従う。

PCのClientでタブを別ウィンドウ（`WebviewWindow`）へ移動する時は、アプリ単一のnative状態でiroh接続とプロセス共有のアップロードセッションIDを共有し、二重接続とHost側のアップロード破棄を防ぐ。別ウィンドウはプロセス共有のHost接続を切断せず（接続の終了管理はメインウィンドウに一本化する）、終了時は自身の購読だけを止める。ウィンドウ生成はメインスレッドのデッドロックを避けるため非同期コマンドで行い、許可リスト（ラベル・イベント名）と専用capabilityで権限を絞る。`emit_to(EventTarget::webview_window(...))` で送るイベントはフロントエンドで `getCurrentWebviewWindow().listen()` により受信し、`native://foreground` や `native://window-chrome` も対象ウィンドウへ限定する。配置保存（`SavedLayout`）の書き手はメインウィンドウのみに固定し、別ウィンドウは専用キーへ状態を保存して復帰・起動時にマージする。Files・Gitタブはメイン↔別ウィンドウの移動・終了直前に最新状態（選択・表示位置・開閉・比率・下書き等）を同期フラッシュして引き渡し、復帰後に遅れて届いた通知で上書きしない。別ウィンドウからのAgent送信はメイン側での入力挿入の成否応答を待ち、キャンセル・上書き・失敗時は下書きを保持する。

## デバイスとHostの信頼

HostとClientはそれぞれEd25519の鍵を持ち、irohの接続で互いの公開鍵を確かめる。名前・パス・IPアドレスから相手の同一性や信頼を推測しない。到達先（IPアドレス）は接続の手がかりであり、変わっても登録は変わらない。

Hostは起動時に既定の表示名を決める。macOSでは `scutil --get ComputerName` でコンピュータ名を取得し、取得できないときはホスト名の末尾の `.local` を除いて使う。WindowsとLinuxではホスト名を使う。全OSで登録済みのClientから `host.name.set` で指定した名前をHostに保存し、既定の表示名より優先する。変更や解除は `host.name` イベントで接続中のClientに通知する。

- **最初のデバイス**: Hostを導入したデバイス（SSH・このマシンの経路でHostを用意したClient）が、その経路でHostに招待を発行させ、すぐ使って登録する。
- **招待**: HostのID（公開鍵）、到達先、一回限りの乱数secret、期限を持つ。登録済みのデバイスまたはHost側で発行し、QRまたは文字列で本人のデバイスへ渡す。Clientは招待が指すHostの鍵へ接続した上でsecretを示し、Hostはsecretの照合・消費・デバイスの登録を一つのtransactionで一度だけ確定する。発行した画面に追加されたデバイスを表示し、取り消せるようにする。招待した側での再承認や指紋の目視照合は求めない。
- **失効**: 登録を削除したら、そのデバイスの既存の接続も閉じ、新しい要求を受けない。失効はデバイスに残ったデータの遠隔消去ではない。
- **鍵が変わったHost**: 名前やIPが同じでも自動で受け入れない。新しいHostで発行した招待による明示的な登録し直しだけを受ける。登録し直しが確定するまで、前の登録・下書き・配置は残す。
- **鍵の保存**: Clientの秘密鍵はnative側に置き、画面（WebView）へ渡さない。ClientはWindows DPAPI・LinuxのSecret Service（GNOME Keyring・KWalletなど）・macOSのログインキーチェーン・Android Keystoreで保護し、使えない時に平文へ逃げない。HostはHost専用の保存先に置き、Windowsは本人のDPAPI、Linux・macOSはフォルダー0700・ファイル0600で保護する。壊れた鍵・読み込めない鍵を黙って作り直さない。Clientの鍵が失われた・壊れたと確定した場合だけ、確認つきの「登録をリセット」で、ClientのデータベースとWindowsのDPAPIの鍵ファイル、Linuxの該当するioriのキーリング項目、macOSのアプリ識別子で区別したioriのキーチェーン項目を削除して初期化し直せる。macOSではSecurity.frameworkのSecItem APIを使い、iCloudへの同期は行わない。一時的なキーリングやキーチェーンの失敗、ロック解除のキャンセルでは削除しない。Host側の登録やioriの保存先の外のファイル、他のアプリのキーリング・キーチェーン項目には触れない。
- **QRの読取**: Androidは同梱のdecoder、WebUI（HTTPS）はブラウザ内のカメラ読み取りを使い、いずれもデバイス内で処理して画像を保存・送信しない。読み取った内容は貼り付けと同じ招待の処理へ渡す。

登録前の相手には、Files・CLI・Terminalを一切開かない。認証前の入口は大きさ・接続数・招待の試行を制限する。未登録の接続とハンドシェイクの枠が埋まった時は古いものから閉じて新しい接続を受け、登録済みのデバイスは未登録の接続枠に含めず、未登録の要求は招待の登録に足りる1KiBまでとする。

## 通信

irohのQUIC接続を使い、用途名（ALPN）で接続の種類を分ける。既定はLAN・VPNの直接接続だけで、Hostで設定した時だけユーザーが用意したRelayを使う。公開のDNS・Pkarr・DHTによる探索と自動のポート開放は使わない。Hostは既定ではIPv4の`0.0.0.0:<port>`とIPv6の`[::]:<port>`で全interfaceに待ち受ける。portはHostの保存先に保存し、再起動後も同じ値を使う。保存が無い時は49171を試し、使えなければOSが選んだ空きportで起動して保存する。`IORI_HOST_PORT`の指定は保存値より優先し、保存しない。保存済みportでのbind失敗は別portへの変更では回避しない。Clientは保存した直接のアドレスと、設定があればRelayのURLを同じHostの公開鍵へ結び付けて接続する。Relayの有無でデバイスの登録・鍵の確認・Hostでの認可は変えない。

Windowsの「このPC」の新規導入では、ほかのデバイスからの接続を許可できたかをHostの保存先の`network.json`へ保存する（`scope`は`network`か`loopback`）。保存がないHostは既定の待ち受けを保つ。ファイルがある場合は、`scope`が`network`のときだけ全てのネットワークで待ち受け、それ以外の値や壊れたJSONでは`loopback`で起動する。`loopback`では`127.0.0.1:<port>`と`[::1]:<port>`だけで待ち受け、IPv6が使えないOSではIPv4だけを使う。Relayの設定は保持するが、HostとClientの通信には使わず、招待のURLにも含めない。Hostの情報・snapshot・アドレスの更新には、待ち受けているloopbackのアドレスだけを含める。`HostInfo.connectionScope`は省略可能で、省略時は`network`とする。このPCのClientから接続を許可すると、トークンで保護されたローカルAPIの`host.connections.allow`で設定を保存し、同じ鍵とportでendpointを作り直す。

- ClientとHostの間はALPN `iori` の接続1本を使う。要求ごとにClientが双方向streamを開き、要求1件と応答を流して閉じる。出来事は購読要求のstreamへ継続して流す。streamの最初のJSONで種類を区別し、Terminal・大きい転送は別のstreamとして足せる。枠は4 byte big endianの長さとUTF-8のJSONである。大量の出力が承認や停止を待たせないようにする。
- PC向けポート転送も同じALPN `iori` の接続上の双方向stream（最初のJSONが `kind: "port-forward"`・`port: 1..65535`）を使う。`HostInfo.portForwardingAvailable` を持つHostだけを対象とし、Hostは登録済みClientからの要求に限りループバック（`127.0.0.1`、失敗時は `::1`）の指定ポートへ接続し、`{ ok: true }` 応答後に生バイトを双方向中継する（同時上限はHost全体64・接続ごと32、背圧制御と片方向EOFの維持あり）。ClientはRust側（および開発用Web bridge）で `127.0.0.1` のみに待ち受け（同ポートが使用中ならOSの空きポートへ自動割当）、生バイトをWebViewへ流さない。明示切断・`not_registered`・Host削除時に停止し、一時切断中はリスナーを保持する。Androidは背面切断の制約があるため未対応とする。
- [Webプレビュー](design/web-preview.md)はHost本体の独立モジュールがブラウザの起動、接続先の制限、Agentとの共有の許可と失効を担当する。登録済みClientは同じALPN `iori` の接続に専用の双方向ストリーム（`kind: "browser-preview"`）を開く。Hostは開始応答後にJSON制御とJPEGを送り分ける。共通のRust通信コアからTauriへは `Channel`、`iori-web` からブラウザへは認証済み `/ws` のテキストとバイナリで配信する。
- 要求と通知の型は `packages/protocol` に置き、HostとClientで共有する。受け取った側は知らない項目を読み捨て、必要な項目の形・範囲・権限だけを検査する。開発バージョンでは古いHost・Clientとの互換の分岐は持たない。
- 送信が完了したことを、CLIが受け取ったこと・作用が終わったことと混同しない。作用の要求には操作IDを付け、同じIDの重複だけを抑える。接続が切れた時、結果の分からない要求を自動で送り直さない。
- 接続が切れても作業は失われない。Clientはユーザーの操作なしに再接続し、Hostから現在の状態を取り直す。CLIの画面とTerminalは保持した画面から戻る。生存確認の失敗は接続を閉じる理由であって、作業の消失とは扱わない。
- 起動・復帰時の接続待ちを抑えるため、`crates/iori-client-core` ではHostごとのDNS名前解決を共有上限のもとで並行実行し、利用可能な数値IPや許可済みRelayがあるときは名前解決待ちを250msで打ち切って接続を開始する。Relay設定変更時の旧エンドポイント終了をロック外へ逃がして他Hostの接続を止めず、Host再起動と重なった接続試行では並行ハンドシェイクと半開接続の切り替え（未確認書込みの自動再送なし）で復帰を早める。接続直後の初回 `events` 購読スナップショットではTerminalデーモンへの同期再確認を省き、接続完了と `instanceId`・メモリ上のワークスペース一覧・Terminal一覧を1回のやりとりにまとめる（512 KiBの上限はフォルダー一覧とTerminal一覧を独立判定し、Terminal一覧が上限を超える環境でもフォルダー一覧を優先同梱する）。Host側の `folders.history` も選択中フォルダーを履歴全体と独立して先に読めるようにする。セルフホストWebUI（`iori-web`）は静的JS・CSSをgzipで事前圧縮配信し、待受ソケットで `TCP_NODELAY` を有効にする。
- スマホが背面にある間は接続を保つことを前提にしない。前面へ戻った時に再接続して追いつく。モバイルのプッシュ通知は[WebUIのWeb Push](design/self-hosted-webui.md)を使う。旧AndroidアプリのOS通知では同一グループの複数通知をサイレントな親サマリー通知でまとめ、子通知の増減時はサマリーを削除せず `notify` の上書きだけで更新する（サマリー削除時に子通知まで消えるOS挙動を避けるため）。通知の消去時は非公開のブロードキャストレシーバー（`android:exported="false"`）でサマリーを再計算する。
- HostのローカルAPIはloopback TCPとトークンを使う。portとトークンはHost専用の保存先に本人だけが読めるファイルで置く。`iori invite`はこのAPIから招待を発行し、登録されたデバイス名を受け取る。

### endpointの設定

Hostは `apps/host/native/` の自前Node addon（napi-rs）からRustのirohを呼ぶ。設定は `crates/iori-iroh-config/` に置き、Clientも同じコードを使う。両側のirohは1.1.0、ALPNは `iori`。addonは汎用の接続・stream・鍵・切断通知と、WindowsのDPAPI・非対話シェル用の隠しコンソール起動だけを扱い、要求形式・デバイスの登録・認可はHost側が持つ。

自動のポート開放・公開の探索・GSO・MTU探索は両側で無効にする。Relay未設定時は `RelayMode::Disabled`、設定時は指定した1か所だけを含む `RelayMode::Custom` とし、n0の既定Relayは使わない。指定Relayに対するQUICのアドレス発見は `RelayConfig::from` の既定値を使い、直接経路への切替とholepunchはirohに任せる。初期MTU・keep-alive・idleとQUICの経路設定はirohの既定値を使い、アプリに固定の時間切れや独自の生存確認を持たない。Clientは同じデバイスの鍵を持つendpointを1つ共有し、登録済みHostのRelayをRelayMapへまとめる。同じRelayの同じデバイス鍵への重複接続を避け、別URLのトークンはRelayConfigごとに分ける。同じURLのトークンが異なる時は、最後に変更を受け取ったものを使い、この順序もOSで保護した領域へ保存する。旧AndroidアプリのJNIの初期化はTauri（tao）の起動処理に任せ、二重に行わない。

### Hostの通信診断

Hostはstderrへ `iori-host <event> key=value ...` の1行で起動、Endpointの喪失・再作成の失敗・復旧、接続上限・ハンドシェイク失敗、1秒を超えるイベントループの遅れを記録する。接続の開始と終了は公開鍵の先頭8文字・その時点の登録状態を付け、終了には理由と接続していた秒数も残す。Host停止中の終了は記録しない。同種の繰り返しは1分ごとに件数と最後の値をまとめ、接続の開始・終了はデバイスごとに分ける。Linuxでは10秒ごとに、自分のsocket inodeと待受portに一致するUDP受信キューを読み、0より大きい値が3回続いた時（`udp-receive-queue-stuck`）と、その後0に戻った時（`udp-receive-queue-drained`）を記録する。読めない環境では省略する。Rustのiroh/noqは標準のtracing形式でwarn以上をstderrへ出し、`RUST_LOG` があればその指定に従う。鍵・トークン・招待・環境変数は記録せず、ioriの記録ではエラー中の公開鍵を先頭8文字に短縮する。Rustのtracingは公開鍵を短縮しない（公開鍵は秘密ではない）。受信キューやイベントループの観測から接続を閉じたり再起動したりはしない。irohは大きなネットワークの変化（dockerのネットワークの作成・削除でも起きる）で待受ソケットを閉じて同じportへ作り直し、それがport使用中などで失敗すると、全transportの受信失敗として受信の担当（noqのEndpointDriver）が終わり、以後は戻らない（[iroh #4289](https://github.com/n0-computer/iroh/issues/4289)）。このためHost停止中でないのに `accept()` がnullまたは例外で終わった時は、古いEndpointを閉じ、同じ鍵・待受先で作り直して受付を再開する。bindに失敗した時や、作り直した後に1件も受付できないまま再び止まった時は、1秒から倍増、最大30秒の間隔でHost停止まで再試行し、1件受付できたら間隔を戻す。接続中のClientは一度切れて自動で再接続し、Host本体・Terminal・CLI・チームは続ける。addonは接続が閉じた時にConnectionとそのStreamのnative資源を明示的に解放し、JavaScriptのGCが走るまで古いsocketを保持しない。同じ理由で、Clientが取り消したstream（STOP_SENDING）にはHostがRESET_STREAMを返し、eventsの購読もその時点で解除する。返さないと、取り消したstreamがGCまでQUICの同時stream数の枠を持ち、取り消しを繰り返すと接続の全ての要求が止まる。閉じた後の操作はエラーを返し、終了通知と相手の公開鍵は引き続き読める。例外として、相手が正常に閉じる前に受信済みだったデータは、閉じた後も最後まで読める（応答を送ってすぐ閉じる相手の本文を失わないため）。読み終えた後と、明示的に受信を中断した後はエラーを返す。

Linuxで接続不能が再発したら、再起動の前に次を採る。`ss` はClientで再接続する前後にも採り、時刻と受信量の変化を比べる。同じユーザーの `iori-host invite` はHost手元のlocal経路を通るため、応答するかでJSが動いているかを確かめる。応答しなければこのコマンドだけCtrl+Cで中断し、以降の採取へ進む。招待コードは記録へ貼らない。journalに `diagnostic-report-unavailable` が出ていたら `kill -USR2` は送らない。診断用のsignal受付が設定されておらず、既定の動きでHostが終了する。

```sh
journalctl --user -u iori-host.service --since today --no-pager
iori-host invite
ss -uanmp '( sport = :49171 )'
host_pid=$(systemctl --user show iori-host.service -p MainPID --value)
# journalにdiagnostic-report-unavailableが出ていない場合だけ
kill -USR2 "$host_pid"
top -H -b -n 1 -p "$host_pid"
cat /proc/"$host_pid"/task/*/wchan
# gdbがある場合（採取中だけHostを一時停止する）
gdb -batch -p "$host_pid" -ex 'thread apply all bt'
```

SIGUSR2はNodeの診断レポートをHost保存先の `diagnostics/` へ出す。JSのメインスレッドで書くため、JSが止まっていると出ない。環境変数とnetwork interfaceの列挙を除外し、Nodeのスレッド・資源・stackの状況を残す。tokioのスレッドはレポートに含まれないため、`wchan` と、あればgdbでスレッドごとの状況を採る。レポートにはローカルpath等が含まれるため共有前に確認する。WindowsではSIGUSR2による取得は行わない。

## CLI

ioriが起動するCLI（単独・チーム親・チーム子）には、公式の非破壊の経路（SessionStart hook・プラグイン、または追加システムプロンプトの引数・設定）から `IORI_PORT` と割り当て範囲（`IORI_PORT` から `IORI_PORT+9`）、および確認用ページやモックアップは `file://` ではなく割り当てポートの `http://localhost:<port>/` で提示する旨を通知する。ユーザーの会話入力・`AGENTS.md`・`CLAUDE.md` およびユーザーの既存起動引数・設定は書き換えない。Codexはチーム役割配布に従来の `-c developer_instructions` を維持し、0.156以上のSessionStart hookはポート案内専用とする（0.156未満は既存設定の上書きを避け環境変数のみ）。Pi・ompは `--append-system-prompt` による上書きを避けて既存拡張の `before_agent_start` から追記し、Cursor・Muse Codeは既存のチーム役割配布を維持してポート案内のみhookで渡す。Grok Buildは `--rules` でポート案内とチームの指示を追加する。ユーザーが既に `--rules` を指定しているときは、起動引数を変更せずhookから指示を渡す。未対応のカスタムCLIには環境変数だけを渡し、会話を自動開始しない。

どのCLIも、CLI自身の画面（PTY）で使え、チームを含む主な機能を使える。

- **起動と認証**: Hostは本人のユーザー・環境・PATHで、本人が入れた未改造のCLIを起動する。CLIの認証・設定・Skill・hooks・MCP・sandboxをそのまま使い、認証情報をioriへコピーしない。独自のlogin、認証トークンの収集、APIへの暗黙の切替をしない。CLIの画面は、Hostの既定シェルを開いたTerminalでCLIの起動コマンドを実行する（Orcaと同じ）。シェルの設定・alias・PATHがそのまま適用され、CLIを抜けるとシェルに戻る。CLIの検出は本人のログインシェルの環境（PATHなど）で行う。WindowsのHostは、CLIの一覧を作るたびにレジストリの今のPATH（システム;ユーザー）を読み、Hostの環境のPATHに無い項目を末尾に足す（Hostの起動後に入れたCLIを、Hostを起動し直さずに見つけるため。Hostが起動した時の項目は消さない・並べ替えない）。解決したコマンドのファイルが変わった時はバージョンを取り直し、次の起動の引数とhooksの可否に反映する。

  `cursor-agent` が Grok Build 2.x 以降に移行済みの環境では、`--version` の結果から Grok Build として1件だけ検出し、Cursor CLI は重複表示しない。旧 Cursor CLI に戻すと再び Cursor CLI として検出する。

  Windows以外の対話シェルでは、bash・zsh・fishは初期化ファイルを読み込んだ後にioriコマンドの場所をPATHへ足し（bashはVS Codeと同じく非login シェルの初期化でlogin用ファイルの読み込みを代行するため、`.bash_logout`は実行せず、`shopt login_shell`はoffになり、`logout`ではなく`exit`で抜ける）、それ以外のシェルでは起動・再開の行にPATH設定の前置きが出る。

  Windowsでは、CLIの検出・バージョン取得・モデル一覧・利用枠・ログインシェルのスクリプト実行は、Host本体のnative addon（`HiddenProcess`）から `CREATE_NEW_CONSOLE` と `SW_HIDE` を指定して非表示の専用コンソールと標準入出力のパイプを与え、継承するハンドルを標準入出力の3本に限って起動する（`CREATE_NO_WINDOW` 下で `agy.exe` などの孫プロセスが可視のWindows Terminalを開くのを防ぐため）。実行中はJob Objectで子孫ごと中断でき、プロセスが終了した後はJobの終了時停止の制限を外して共有常駐プロセスを残す。

  Windowsでは、CLIの一覧等のコマンド解決でNodeも同じシェルから求め、同じ更新の契機で取り直す。起動・再開・バージョンの取得ではその結果を使い、Nodeを探すためのシェルを増やさない。起動ごとに標準のnpm・pnpmのNode用 `.cmd` shimを読み、その場所の `node.exe`（無ければ解決済みのNode）と本体のスクリプト・固定引数を直接呼ぶ。Nodeが実行ファイル（`.exe` / `.com`）でない場合や、本体のパスに `%` を含む場合は元のshimを呼ぶ。再開用には元のCLIコマンドを保存する。独自のバッチ・alias・functionは迂回しない。ioriが作る引数は共通の起動処理で、シェルの実行ファイルからPowerShellのバージョンを選び、PowerShell 7の外部実行ファイルへは呼出し内だけ `Standard` の渡し方、Windows PowerShell 5.1へはWindowsのCランタイムの引用規則と `--%`（シェルによる再解釈の停止）を使い、一時的な環境変数から渡して終了時に元へ戻す。5.1は引数の値を環境変数へ代入する式を外に置き、`--%` を含む短い呼出し本体だけを同じシェル内で復元する1行のスクリプトにし、表示中のシェルへ送る再開の入力に実改行を含めない。cmdへは同じ引用にcmdの特殊文字の保護を重ねる。PowerShell内のスクリプト・alias・functionにはシェルの文字列として渡す。バッチを呼ぶ時も、ユーザーの起動時の引数はPowerShell自身に評価させ、ioriが作る引数だけをcmd向けに保護して渡す。ユーザーが書いた起動時の引数はシェルの式のまま保つ。 `NODE_PATH` などの環境変数を設定するpnpm shimの派生形はバッチのまま呼び、JSONの値は保つが改行は保証しない。cmdの起動行に含めた実改行はコマンドの行の境界になるため、実行ファイルと解決したnpm shimにもそのまま渡せない。 cmdからnpm shim以外の独自バッチへ渡す引数は、先頭の `^` が失われる場合があり、この組合せは保証しない。PowerShellの文字列内では通常の単引用符と `‘`・`’`・`‚`・`‛` を二重にする（[PowerShellのコード生成](https://github.com/PowerShell/PowerShell/blob/master/src/System.Management.Automation/engine/lang/codegen.cs)）。引用の規則は [PowerShell](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_parsing?view=powershell-5.1#the-stop-parsing-token) と [WindowsのCランタイム](https://learn.microsoft.com/en-us/cpp/c-language/parsing-c-command-line-arguments?view=msvc-170) に従う。

- **一つの会話に書き込むのは一つ**: 同じ会話を複数のデバイスで開いても、CLIのプロセスはHostが一つだけ持ち、出力を全てのデバイスへ届ける。操作したデバイスへ操作権が移る。
- **CLI自身の画面（PTY）**: CLIをPTYで動かし、Terminalと同じ仕組みで画面を届ける。使い勝手と各CLIへの対応は、PTYでCLIを使う既存製品のOrca（[stablyai/orca](https://github.com/stablyai/orca)）を手本にする。
- **worktreeの準備と削除前コマンド**: Hostはmain worktreeの実パスをキーに作成後コマンドと削除前コマンドをSQLiteへ保存する。新しいworktreeを使う起動だけ、同じTerminalの既定シェルへ作成後コマンドを渡し、`IORI_PORT`・`IORI_ROOT_PATH`・`IORI_WORKTREE_PATH` はPTYの環境へ渡す。POSIX系は `-l -i -c`、PowerShellは `-Command`、cmdは `/s /c` を使い、PowerShellの外部コマンドの終了コードは `$LASTEXITCODE` で保つ。Host本体が終了を受け取り、成功した時だけ、そのTerminalの画面・購読を保ったまま通常のCLI起動へ進む。コマンドと保留中の起動・失敗の終了コードはHost本体が保存し、Terminalのデーモンに新しい処理を持たせない。削除前コマンドも同じくPOSIX系は `-l -i -c`、Windowsは `HiddenProcess` で対象worktreeを作業ディレクトリとして実行し、秘密の環境変数（`IORI_COMMAND_AUTH` 等）を空にして3つの環境変数を渡す。チーム子の `finish` エラー出力に含める失敗出力は末尾4KBまでに抑える。
- OpenCode V2 は Terminal ごとに `--standalone` で起動する（`--standalone` が無いと固定のポートの常駐サービスを使い、HOME を分けても本人や他の実行のサービスとぶつかる）。モデルとvariantの一覧は、コールドな一時サーバーだと初期プラグイン読み込み前の空スナップショットが返ることがあるため、常駐サービスへ `opencode api model.list` で問い合わせ、空の時は短く再試行し、なお空なら `opencode models` へフォールバックする。チームの候補でモデルとvariantを指定した新規起動時は、`opencode api session.create --standalone` で対象の作業ディレクトリにvariantを指定したセッションを事前作成し、`--session` で起動して `model.json` の保存値による上書きを防ぐ。作成に失敗した時も起動を続け、モデル名に `#variant` を付けた `OPENCODE_CONFIG_CONTENT` の設定にフォールバックする。V1は起動時のvariant指定に対応しない。止めた子へ `send` して再開する時は、手引き・未配送の依頼を1つの `--prompt` にまとめて `--session` と一緒に渡し、PTY へ貼らない（V2 は会話とモデルの準備が済んでから `--prompt` を自動で送る。貼ると準備の前の Enter が捨てられて送信されない。#329）。V1 は今までどおり貼り付けで渡す。
- Codex は iori のタブごとに状態を分けるため共有 server を使わずに起動する（iori で開いた Codex は `codex agents` に出ない）。バージョンを確認できない時や、共有 server を使わない起動に対応していないバージョンでは、状態のインジケーターを出さない。
- **外部 CLI のプロジェクト候補と会話一覧**

  Host は `folders.suggestions` と `cli.sessions.list` で各 CLI から最新の履歴を取得し、会話本文の複製は保存しない。AI Agents で非表示にした CLI からは履歴を取得しない。どちらも Host に存在するフォルダーだけを対象とし、チームの子会話を除外する。`cli.sessions.list` は再開設定のある CLI に限る。

  - Claude Code は `$CLAUDE_CONFIG_DIR/projects/` 配下の JSONL ファイルの先頭と末尾をそれぞれ最大 64 KiB 読み込む。
  - Codex は `codex app-server` の `thread/list` で取得し、一時スレッド（`ephemeral`）と子スレッドを除外する。
  - Pi は JSONL v3 ファイルの先頭と末尾をそれぞれ最大 64 KiB 読み込む。保存先は `$PI_CODING_AGENT_SESSION_DIR`、`$PI_CODING_AGENT_DIR/settings.json` の `sessionDir`、`$PI_CODING_AGENT_DIR/sessions/` の順に優先する。`$PI_CODING_AGENT_DIR` の既定値は `~/.pi/agent`。空の会話と会話 ID が重複するものは除外する。
  - OpenCode は SQLite データベース `$XDG_DATA_HOME/opencode/opencode.db`（`OPENCODE_DB` で変更可能）を読み取り専用で開く。V1 は `session`、V2 は `session_v2` テーブルを参照し、子会話、アーカイブ済みの会話、リモートのワークスペースの会話を除外する。
  - Grok Build は `grok agent --no-leader stdio` で公式の ACP v1 を使う。初期化時に CLI が `session/list` への対応を宣言した場合だけ、このメソッドで一覧を取得する。

  `cli.launch` に `sessionId` を指定したときは、同じ CLI・会話 ID のタブが開いている場合も再開待ちの場合も、そのタブを再利用する。新たに CLI を起動する直前に、Host は対象フォルダーの履歴を再取得し、指定された ID の会話を一意に特定できる場合だけ再開する。Pi では Host 内で保存ファイルを特定し、パスを `--session <file>` で Pi に渡す。保存ファイルのパスは Client に送信しない。

- **承認待ちと状態**: Claude Code・Codex・Pi・OpenCodeはCLIのhooks・extensionから、Antigravity CLIはhooks（`SessionStart`・`PreInvocation`・`PostInvocation`・`PostToolUse`・`Stop`）と `AGY_CLI_OSC7501=on` による OSC 7501 通知（承認待ち・質問待ち）から状態を受け取り、Attentionと通知へ出す。Antigravity CLIで未レビューの artifact があるときに届く `Approve plan`（`kind=permission`）は通常の入力待ちのため、Attentionには表示しない。Antigravity CLIの `PreToolUse` には中立な判定値がなく、`"ask"` が `Step_Generic` 系ツールへ確認ゲートを強制して `ask_question` を阻害するため `PreToolUse` hook は登録しない（Host更新前から稼働中の旧セッションからの受信のみ互換維持する）。Host内部の待ちの判定と入力の保留は即時に行い、全CLI共通の公開経路で承認・質問待ちの表示だけを1秒遅らせる。見せる前に待ちが解消して直前に公開していた状態へ戻った場合は、内部・公開の開始時刻を引き継ぐ。Cursor CLIは承認待ちを外へ知らせる仕組みを持たないため、hooksから応答中と完了だけを受け取り、承認はCLIの画面で答える。Grok Buildはhooksから応答中・完了・失敗・中断と承認待ち（`Notification` の `permission_prompt`）を受け取り、Attentionと通知へ出す。hookから承認に回答する公式の手段がないため、回答はCLIの画面で行う。Antigravity CLI・Grok Build などのサブエージェントのイベントは、主会話の状態と会話 ID に反映しない。CLIが自動の審査に回した承認は、ユーザーの判断待ちにしない。その他のCLIは、CLIがTerminalへ出す題名（OSC 0/2）と注意音（BEL）だけを補助に使い、承認待ちは推測しない。Claude Codeは中断時に通知が来ないことがあるため、判断待ちの間にそのCLIの画面へ送ったEsc・Ctrl+Cでも判断待ちを解く。この規則はClaude Codeの定義が持つ。画面の文字の規則や出力の静止から承認待ち・完了を決めない。CLIが応答をエラーで終えた合図は、アダプタが失敗と短い理由へ変換する。Codexではエラー時にStopが来ないため、UserPromptSubmitの会話ファイルを変更通知と応答中だけの定期的な補助読取で読み、rolloutの`task_complete.error`を使う。Stop・中断・次の入力・CLI終了で監視を終え、Host再接続時は保存済みの会話ファイルから最新の応答の監視を再開する。未対応の記録は状態の根拠にしない。理由はエラー専用の文字列から選び、通知と同じ秘密値の除去を通して一行に短くし、生のpayloadや会話本文を理由として転送しない。
- **hooksの取り付け**: ioriはCLIの設定（`~/.claude/settings.json`、`~/.codex/hooks.json` など）にioriのhookの項目を足す。Grok Buildは `$GROK_HOME/hooks/iori.json`（既定は `~/.grok/hooks/iori.json`）を使う。未信頼のフォルダーでは、ユーザーがフォルダーを信頼するまでhooksが実行されない。ioriは `--trust` による自動の信頼付与を行わない。一覧ではioriで開いたことがあるCLIだけを先に準備する。初めての起動から状態のインジケーターを出すため、どのCLIもhookの取り付けを終えてから起動する（チームの起動、部品を起動の引数で読ませる定義（`plugin-file` の `args`）の部品のコピーも同じ）。OpenCodeでは、セッションの通信フォルダーの許可を足すconfig hookの配置も含む。配置に失敗しても起動を続け、CLI自身の許可確認に任せる。同じCLIの取り付けはシェルをまたいで共有し、失敗した時は次の起動で再試行する。開いたCLIは最後に使ったCLIと同じHostの保存先に記録する。hookの送信は応答の正常終了・失敗・切断で待ちを解き、後の状態の送信を止めない。hookはioriが起動したPTYに渡す環境変数がある時だけHostへ知らせ、iori の外で直接起動したCLIでは、CLIが必要とする中立の応答だけを返して終わる。ユーザーの項目は変えず、取り付け・片付け・撤去ではHOME共通の `~/.iori/hooks/hosts/` にHostの保存先と使用する項目を記録し、ほかのHostが使う出来事と共有の部品を残す。保存先が既に無いHostの記録は次の操作で削除する。hookのコマンドはそのCLIの定義の `id` を持ち、Terminalは他のCLIの `id` の知らせを捨てる。`id` の無い知らせ（更新の前から動いているCLIの旧いコマンド）はそのTerminalのCLIの知らせとして受けるので、Hostの更新をまたいで続くCLIの状態は途切れない（[CLIの定義ファイル](design/cli-definitions.md#hooks)）。CLIが新しいhookに信頼の確認を求める場合（Codex）は、CLI自身の形で信頼を記録し、直接起動した時に確認の画面を出さない。
- **CLIごとの違い**: hooks・使用量・モデル候補・起動定義はCLIごとに違う。アダプタがその違いを持ち、CLIが返す候補と値をそのまま使う。CLIが返さない値をHostが推測して補わない。アダプタは、値で書いた定義ファイルと、定義で表せない処理だけを持つコードからなり、Hostは他の人が書いたコードを自分のプロセスへ読み込まない（[CLIの定義ファイル](design/cli-definitions.md)）。
- **定義のアイコン**: 正式対応と同梱の定義のアイコンはClientに同梱した素材を名前で引き、最初の表示から出す。ユーザーが定義のフォルダーへ置いたアイコンは、Hostが画像の中身の要約（hash）をCLIの一覧に載せ、Clientが認証済みの要求で中身を受け取って `<img>` で描く。Clientは外のURLを読まない。
- **定義ファイルの部品とスクリプト**: プラグインだけを持つCLIの部品は、CLIのフォルダーへ置く（`to`）か、ioriのフォルダーへコピーして起動の引数で読ませる（`args`。CLIの設定の場所の切り替えに左右されない）。部品は、hookと同じ受け口（`IORI_CLI_HOOK_URL`）へ `"iori": 1` の共通の形を送り、Hostは型・列挙・数値だけを確かめて同じ状態へ合流させる。トークン量・利用枠のスクリプトは、Hostが同梱するNode.jsでHostとは別のプロセスとして、本人のログインシェルで起動する。環境はログインに要る変数を土台とし、WindowsではWindowsのログオンと同じ順（システムのレジストリ → 土台 → ユーザーのレジストリ。`PATH`はシステム;ユーザーを連結し、`REG_EXPAND_SZ`は組み立て中の値で展開する）で組み立てる。レジストリはWindows PowerShell 5.1からUTF-8で読み（`reg.exe`は日本語版で非ASCIIが化ける）、読めない時は土台だけで続けて `iori-host windows-login-environment-unreadable` を記録する。Hostの環境変数は引き継がず、ioriの秘密（`IORI_*`・Forgeのトークン・チームの秘密値）を渡さない。シェルの初期化の表示と分けるため、実行の前に区切りを出させて区切りの後の出力だけを読み取る。同じ定義のスクリプトは順に動かし、固定の時間切れで失敗にしない。Boardの表示は、スクリプトで測る子は前回の値を使い、測り直しを待たない（止まったスクリプトが画面を止めないため）。
- **Hostの再起動**: CLIのプロセスが失われた応答は中断として閉じ、同じ会話を続けられる。止まった応答を自動で続行・再送しない。
- **CLIの更新**: 検証と日常の環境は公開されている最新バージョンを使い、古いバージョンへの互換は作らない。バージョンを上げたらリリースノートを読み、アダプタを合わせる。

## Terminal

Host本体は[worktree別の環境変数](design/worktrees.md#worktree別の環境変数)のポート割り当てと保存・解放を一元管理し、PTYやライフサイクルコマンドの起動時に共通の環境変数を渡す。使い捨てフォルダーや外部削除の蓄積でポート枠（5,000枠）が枯渇した場合は、どのワークスペース・Terminalからも参照されておらず実ディレクトリも存在しない（`ENOENT` 確認済み）削除済みフォルダーの未使用ポート枠だけを安全に回収して再利用する。Terminalデーモンに割り当ての責任を持たせない。

TerminalのデーモンがPTYを持ち、入力・サイズ変更・出力をTerminalごとに順序付ける。Terminalの所属するworktreeは作成時に保存し、シェルが知らせる現在のcwdと分ける。デーモンはheadlessのterminal emulatorで画面と一定量の履歴を保持し、Clientは再表示・再接続の時に保持した画面から復元してから後続の出力を受ける。Clientが離れてもPTYは続く。PTYの大きさは、その画面を最後に開いた・操作したデバイスに合わせる。他のデバイスの入力は止めず、そのデバイスで開くか操作すると大きさがそちらへ移る。PTYと画面の保持はHost本体と別のデーモンが持ち、Host本体の再起動・更新をまたいで続ける（[Hostの再起動・更新をまたいでTerminalを続ける](design/terminal-daemon.md)）。デーモンごと失われたPTYを、同じPTYが続いているように見せない。Terminalの出力に含まれる制御文字からclipboard・URL・OSの操作を自動で起こさない。

Terminalごとに専用の双方向streamを使い、snapshotと後続出力の境界をデーモンが確定し、Host本体が中継する。Clientのnative側は画面が一つのframeを適用してから次を読み、受け手が遅い時は通信へ待ちを伝える。Hostは出力を短い間隔でまとめて1つのframeにして送る（PTYの細かい読み取りごとにframeを作ると、受け手のframeごとのラウンドトリップが上限になり、止めた後の出力が長く続く）。接続している全ての受け手に送信待ちが溜まっている間だけPTYの読み取りを止め、どれか一つでも追いついたら読み続ける（スマホを置いてPCで見ている時に、スマホの受信が止まってもPCの出力を止めない）。入力はこの待ちを通らず先にPTYへ届く。追いつけない受け手は更新の出力が1つのまとまり分を超えて待つ時にそのstreamだけを閉じ、保存画面から開き直す。更新の出力と復元用の保存画面のbytesは別に数え、大きな保存画面そのものを理由に開き直しを繰り返さない。Hostは現在のPTY寸法とは別に直近のPCの寸法を保存し、スマホの縮小表示へ渡す。受け付けた入力はstreamの付け替え（幅の変更・全履歴の再読み込み・開き直し・タブを閉じる）をまたいでも捨てない。Clientは開通を待つ間の入力も列に受け付けてそのstreamの開通後に順に送り、列を送り終えてから古いstreamを解除する。送信はRESETでなくFINで閉じる。Hostは出力を打ち切った受け手からもFINまで入力を読み、置き換えられた古いstreamの入力では寸法を変えない。PTYへ渡した入力は結果が不明でも自動で再送しない。

Terminalデーモンの `screenState`（v22）は、受信済みの出力を画面に反映してから、表示中の行とカーソルの位置・表示状態をHost本体へ返す。Host本体は桁数が同じままの行数変化（保留通知バーの出現など）では入力前の基準を保ち、Enter送信後も直近の空欄基準を残すことで、削除操作や `/model` などのメニューをEscで閉じた直後の空欄復帰を判定する。複数行・折り返し・貼り付けの下書きでは最終行だけを消しても上の行に文字が残るため入力中保護を保ち、一方で1行入力の全消去や候補メニューで入力行が移動する操作、スピナー・フッター更新中でもカーソル行の入力列が空に戻れば保留通知を再開する。比較用に画面の文字列は保存せず、ハッシュだけをメモリーに持つ。

Clientは入力と同じstreamの `terminal.composition` でIMEの変換中かどうかだけを知らせる（変換確定の文字を先に送ってから変換終了を通知する）。Host本体はkitty形式のキー離し信号を除外し、CLIの承認待ち・質問待ちの状態と「承認画面がキーを受け取っている区間」を分けて扱う（承認への1キー回答後のツール実行中も次の下書きを保護し、質問待ちは終了まで連続回答を許す）。空欄からの非文字キー（履歴呼出しや補完など）は前後の画面差分で入力有無を判定する。これらと各画面の変換状態から自動送信の可否を判断し、保留中の通知一覧と手動送信の可否をClientへ返す。「今すぐ送信」のRPC `terminal.notifications.send` でも、変換中・承認待ち・質問待ち・CLI準備未完了など入力中保護以外の条件で送信できないときは入力中保護を解除せずに終了し、Client側で送信失敗を表示する。Antigravity CLIのように既存会話の再開時に `SessionStart` hookを発火しないCLIでは、再開時の入力準備判定に対象CLIの非ブロックなOSC 7501状態（`idle`/`done`、`blocked`で取り消し）を併用してサインイン画面や確認画面への誤送信を防ぎ、開始フックで準備完了を判定するCLI全般では終了イベント以外の主会話hookでも準備完了を回復する（Claude Codeなど再開時に `SessionStart` を発火するCLIでは貼り付けモードだけで起動時確認画面へ誤送信しないよう `SessionStart` を待ち続ける）。

チームの親（Pi・OpenCode V2・Claude Code 2.1.83以降）への通知には、Terminalデーモンを変更せずHost本体に承認用とは別のループバック限定ローカル窓口（管理ポートとしてWebプレビュープロキシから遮断）を置く。起動ごとに256ビット乱数のURLを本人限定権限の接続ファイル（`cli-notifications/<terminalId>.json`）へ書き、秘密はSQLite・ログ・Clientへ出さない。公式経路では既存の保留キューを唯一の配送元とし、子の任意文やエラー文字列を混ぜず固定の確認案内と件数だけを渡し、止まりの理由・定期確認・CLIエラーは `iori tasks` の構造化応答で返す。Piは拡張の `pi.sendMessage` と一致する `message_end` で受理を確認し、OpenCode V2はプラグインの動的ルート会話発見と `ctx.session.synthetic`（同一IDの冪等投入・チームファイル許可の共有）を使い、Claude Code 2.1.83以降は親専用の `--settings` に統合した `FileChanged`（`asyncRewake`）と `SessionStart` の `watchPaths`・監視ファイル更新で起動する（入れ子の `claude -p` / `sdk-cli` やPiの入れ子実行による環境変数継承と会話ID上書きを防ぎ、`asyncRewake` 後の `Stop` も完了へ遷移させる）。Host再起動時は恒久失効（410）を返さず・監視ファイルを残したまま再登録して再接続を受け、引き継ぎ・終了時は即時失効する。投入結果が不明になった通知は自動でPTYへ再送せず、後続の新着通知を妨げない。

デーモンとHost本体は保存先ごとに分かれたローカル接続を使う。Linuxは本人だけが読めるUnix socket、Windowsは実行ユーザーのSIDだけを許すnamed pipeを使う。接続の最初にデーモンが生成したトークンとやり取りのバージョンを確かめる。要求・応答・PTYの生出力を同じ接続で中継する。Hostが出力を処理した応答と受け手の送信待ちをデーモンへ返し、PTYの読み取りを制御する。画面を開く時はデーモンの出力を順序どおりに一時保留してsnapshotを取り、後続出力へ戻す。デーモンはSQLiteを開かず、Host本体が現在のTerminalと画面の保存を担う。同じバージョンのデーモンへ再接続した時はデーモンの現在の状態を取り込み、バージョンが違う時は画面を受け取ってデーモンを止め、既存の再開経路へ戻す。Windowsのnode-ptyはPTYの終了を出力のsocketの`close`で知らせるので、出力の読み取りを止めたまま止めると終了が届かない。LinuxのTerminalデーモン（v24）はPTY起動時に直接の子プロセスの開始時刻を記録し、停止時は送信直前に `/proc` で親PID・開始時刻・プロセスグループ・セッションを同期照合して所有を確認できた場合のみ、`SIGHUP`（1.5秒待機）→プロセスグループへの `SIGTERM`（3.5秒待機）→ `SIGKILL`（1秒待機）の順に段階停止する（終了通知が届いた時点で即時完了し、未終了時は未検証の `SIGHUP` を送らずにマスターFDを解放する）。ワークスペースコマンドの直列化はworktreeとコマンドIDの組ごとに分離し、停止中の別コマンドを妨げない。デーモンは同じsessionの停止を1回だけ始めて後の要求に共有し、停止中は読み取りの一時停止を解いて出力を捨てる。デーモンの異常終了も同じ再開経路を使う。

Host本体は、チームの子が終了した時はその子の、親を引き継いだ時は直前の親の最後の画面をSQLiteの `team_final_screens` に保存する。画面の寸法、題名、CLIの情報も残す。画面の保存と実行用のTerminalの削除を同じトランザクションで確定してから、デーモンの既存の `remove`（v21）で対象の資源を回収する。Clientは `terminal.finalScreen` で保存画面を読み取り専用で開く。PTYやworktreeは必要ない。

Host本体は起動時にデーモンから取得したセッションの稼働状態とSQLiteの記録を照合する。自動移行の対象は、判定済みの子、親を閉じた後に残った停止・報告済み・失敗の子、直前の親の保存画面とする。所属を一意に特定できないTerminalや、稼働中・再開待ちのTerminalは移行しない。移行前にSQLiteのバックアップを作成し、整合性を確認できない場合は元のTerminalを残す。移行対象を再確認し、画面の保存、実行用のTerminalの削除、保存結果の検証を一つのトランザクションで行う。デーモンの資源は確定後に回収する。

デーモンのバージョンをまたぐ停止用の約束は変更しない。`<保存先>/terminal-daemon/connection.json` の場所と、`endpoint`・`token` の名前・型・意味は変えない。ローカル接続のframeは4 byteのbig-endian長さとUTF-8 JSONで、要求は `{kind:"request", id, method, args}`、応答は `{kind:"response", id, value}`（失敗時は `error`）とする。最初の `hello` は `args:[token]`、応答は `{version:number, pid:number}`。認証後の `shutdown` は `args:[]` でPTYを止め、応答を送って接続を閉じる。

停止応答の画面配列と各画面のフィールドは任意とする。HostはTerminalの `id` で保存済みの記録を探し、読み取れた `snapshot` を保存する。`state.osc` にあるタイトルと作業ディレクトリの情報も取り込む。画面がない時や形式を読み取れない時はSQLiteの保存画面で再開する。connection.jsonが読み込めない時もデーモンなしとして起動する。Unix socketのdirectoryとWindows named pipe名は起動ごとの乱数を含み、古い口と衝突させない。connection.jsonは書込みをfsyncしてからrenameする。

デーモンが持つのはPTY・emulator・出力の順序と流量制御・生のhooksとioriコマンドの受け口である。CLIの起動引数・環境変数・cwd、hooksの解釈、題名・OSC/BELの意味づけ、入力待ちとkittyキー入力の判定、チームと使用量はHost本体が持つ。デーモンはHost不在中もTerminalへの問い合わせに答えるため、emulatorのmode・色・Terminal属性の応答を持つ。Host本体は稼働中のPTYのemulatorを持たず、デーモンが出力と同じ順序で送るOSC・CSIと、変化したモードを読み込む。読む構文は起動と再接続でHostが登録する。再接続ではデーモンの現在のsnapshot、モード、寸法、出力の連番、登録済みOSCの最新の生の値を取り込み、Hostがタイトルと作業ディレクトリを復元する。出来事の種類と順序は[Terminalデーモン](design/terminal-daemon.md#状態と通信の責任)に従う。

Terminalデーモン（v23）は、`iori` コマンドの秘密値を照合した経路のセッションIDを、呼び出し元と引数に添えてHost本体へ中継する。Host本体はこのIDを起動中のCLIのTerminalとworktreeに対応付ける。Webプレビューを共有するときは、選択したCLIの現在の経路にだけ権限を付与し、`iori preview` の実行時にもその経路が有効かを確認する。CLIの終了・再開やチームの子の報告で共有を失効させる。デーモンへの再接続でTerminalの復元が終わった時点でも経路を照合し、無効な経路の共有を終了する。

CLI hooksとioriコマンドの受け口はデーモンの寿命に合わせる。Host本体が不在の間は生のhook payload、iori要求、PTY終了をデーモンが保持し、hooksとPTY終了は本体が処理を終え、配送完了を返してから削除する。Hostの停止中・終了処理中や接続切断では保持し、再接続で配送する。全Terminalの合計が1,024件またはUTF-8のJSONで8 MiBを超えた場合は、古いhookから破棄する。終了通知だけで上限を超えた場合は古い終了通知から破棄する。Terminalごとの配送順序を保ち、他のTerminalの処理完了は待たない。稼働中の本体の処理失敗は記録して配送完了を返し、後の出来事の配送を妨げない。チーム処理は本体内で順序付けて進める。iori要求は本体の処理結果を返す。生出力の履歴やHost内部状態はデーモンへ保存しない。不在中の途中の題名やBELは再送せず、現在の画面から再開する。HostはCLIの観測済み状態・起動の記録・保留入力と、コマンド経路のセッションIDをSQLiteへ保存する。認証用の秘密値は保存しない。再接続時は稼働中のCLIとPTYにだけ経路を対応付け直し、シェルへ戻ったかは実プロセスの前面状態も観測する。

CLIの起動・再開ごとに `iori` コマンドの認証経路とPTYを新しく作る。復旧用のシェルにはCLIの認証情報やフックを渡さず、そのシェルで変更した環境変数や作業ディレクトリもCLIへ引き継がない。再開時は既存シェルで別コマンドが実行中でないこと（WindowsではGit Bashランチャー直下の実体シェル1件のみ待機中とみなし、観測不能時は再開を拒否）を確認し、新しいPTYの環境変数でCLIに認証情報を渡す。ioriコマンドは本体のチーム処理の準備を待って渡す。渡した後に接続が切れた要求は結果が不明なので自動再実行しない。チーム・CLIの探索と起動定義・デバイス認証・Files・GitはHost本体が持つ。画像の一時ファイルはHost再接続では残し、Terminalを閉じた時と新しいデーモンの起動時に回収する。

配布物のNode・native・デーモンが読み込むコードと依存パッケージだけを、保存先の `terminal-daemon/runtime/<版>/<起動ごとのID>` へ複写する。読み込み範囲はbuild時に生成し、CLI定義・チーム・Hostの全コードは複写しない。Windowsの権限を扱う小さなnative addonを通信のiroh addonから分け、デーモンには前者だけを含める。稼働中のデーモンは入れ替える配布フォルダーを参照しない。新しいデーモンの起動時に以前の複写を回収し、Windowsで終了直後のファイルがまだ開かれている時は次の起動で回収する。Linuxではsystemd userが使える場合に別の一時unitで動かすため、Host本体のunitを再起動してもデーモンは残る。固定unitの導入を増やさず、保存先ごとの検証Hostにも同じ分離を使える。systemd userの無い開発環境とWindowsでは短いbootstrapから切り離して起動し、bootstrapは起動完了後に終了する。Host本体の通常終了はデーモンを止めない。撤去・検証の後片付けは `iori-host stop-terminals` で明示的に止める。

WindowsのPTYのbackendとOSのbuildはHostが知らせ、ClientのOSから推測しない。ClientとHostのTerminalデーモンはこの情報を同じ共有のWindows互換設定（`windowsPty` とConPTY時の `reflowCursorLine`）としてxtermへ渡す。狭めた時にプロンプトの末尾が欠けるのを防ぐためで、広げた後に入力がプロンプトに重なるのはPSReadLineの不具合（PowerShell/PSReadLine#3637）なので扱わない。Hostは新しいTerminalを、PCの画面が最後に取った寸法で始める（Host起動の直後でまだ無い時は80×24）。チームの子のように誰も開かないまま動くCLIは、その幅で行を描き、終了後は描き直されないため。Clientは操作していない画面の自動fitで共有PTYの大きさを奪わない。streamのopenには大きさを取るかを渡し、自動の開き直しでは現在の持ち主のviewが離れていても大きさの持ち主を変えない。ユーザーが開く・操作する時だけ大きさを取る。Clientは画面の寸法の変化が落ち着いてから一度だけ測り（初回・再表示・サイドバーの開閉・ウィンドウの幅の変更を同じ経路で集約し、ペインの境界のドラッグは離した時）、実寸法が0の間は測らない。最初のstreamは測った寸法で開き、途中の寸法をCLIへ送らない。途中の寸法の変更のやりとりでCLI自身が落ちることがある。旧Androidアプリの背面移行ではstreamを閉じ、前面復帰では保持した画面から大きさを取らずに開き直す。

## Orcaから流用する部品

CLIの画面とTerminalは、Orca（[stablyai/orca](https://github.com/stablyai/orca)、MIT）の次の部品を持ってくる。コピーしたファイルには元の著作権表示と許諾文を残す。

| 部品             | 持ってくるもの                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 題名とBEL        | OSC 0/1/2の題名とBELの解析（`osc-title-extraction.ts`ほか）                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 既知のCLIの題名  | CLIの見分けと「動いている」表示だけ。題名から承認待ちを出さない                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| CLIの起動と探索  | 起動定義の一覧とPATHの探索（`command-path-resolver.ts`の探索部分、GUI用のinstall dirの探索）。`claude-agent-teams`と`--trust`系の引数は削除する                                                                                                                                                                                                                                                                                                                                                                     |
| 会話の再開       | CLIごとの会話IDの取り出しと再開の引数（Piはsession fileが要る）。IDの無いCLIは同じコマンドで起動し直す                                                                                                                                                                                                                                                                                                                                                                                                              |
| hooks            | 5つのCLIの設定への取り付け・script・状態の対応表（Cursor・Antigravityは許可を返す `PreToolUse` 等のhookを登録しない）。受け口はTerminalデーモンのローカルAPI。Codexの信頼はCodex自身のhash（app-serverの`hooks/list`）で記録し、自動reviewの担当がいる時の承認は判断待ちにしない                                                                                                                                                                                                                                    |
| スマホのキー     | キーの定義・送るbyte・並べ替えの計算（`terminal-key-definitions.ts`、`terminal-accessory-keys.ts`、`terminal-accessory-layout.ts`の純粋な部分）。画面はioriで作る                                                                                                                                                                                                                                                                                                                                                   |
| 画面の保持と復元 | headlessのemulatorと復元の補助（`headless-emulator.ts`と関係するhelper）。xterm系のバージョンとpatchはOrcaにそろえる。復元した画面へのTerminalの問い合わせに答えない。新しいプロセスと再接続でmodeのリセットを分ける                                                                                                                                                                                                                                                                                                |
| node-pty         | 1.1.0に、OrcaのpatchのうちLinux・Windowsに適用されるもの（FDの継承、閉じたFDへの書き込み、EAGAIN、Windowsの子プロセスの後始末とpipe）を当てる。Windowsは作者のprebuildを使わず、Windowsの全てのbuildの入口が共通helperでpatchから作り直し、配布物の静的検査でpatchのexportsと、動いているTerminalの判定に使うコンソールのプロセス一覧の部品（`conpty_console_list.node`）を読めることを確かめる（prebuildのままだと二重のConPTYの停止でデーモンが落ちる。一覧の部品が無いと動いているTerminalを閉じる確認が出ない） |
| 日本語IME        | Orcaのxtermのpatch（確定の取り合い、未確定文字の表示、変換窓の位置）とPCのIMEの補正                                                                                                                                                                                                                                                                                                                                                                                                                                 |

持ってこないもの: PCの入力のlock・取り戻す操作・自動復帰の時間、hookのeventのspool、完了の通知の保留・題名の時間による解除・画面の静止の判定、`--trust`系の引数、Codexの設定フォルダーの分離。

## FilesとGit

worktreeの削除はHostが確認用の対象を保持し、CLI・Terminalの終了を待ってから子、親の順にGitへ削除を依頼する。lockの解除や削除の自動再送は行わない。削除直後にパスの有無を確かめる。取り込み判定は作成時の起点と `git merge-tree` のtreeで行う。ioriが作成したworktreeの起点はそのGit管理ディレクトリに保存し、worktreeと一緒に削除する。外部で作られたworktreeはブランチの作成reflogを使う。

Filesは開いたRoot（worktree・フォルダー）内に限ってファイルの読み取り・作成・名前の変更・複製・削除・移動・テキスト保存・アップロード・ダウンロードを行う。フォルダー選択からの新規作成（`folders.create`）は既存の親ディレクトリ直下に 1 階層だけ作成し、Host と Client で共有する名前検証（区切り文字・`.`・`..`・制御文字・Windows 予約名を拒否）を通して既存項目があれば上書きせず `already_exists` を返す。すべての書き込み・削除・移動の入口で`realpath`によりRoot内であることを検証し、`..`・Root外を指すsymlink・Root自身の削除や名前の変更・Windowsの予約名を拒否する。symlinkの削除は`lstat`で判定し、リンク先ではなくsymlink自体を削除する。テキスト保存は一時ファイルへ書いて`rename`する原子的な置換で元の権限と改行コードを保ち、保存時にファイルが読み込み時点から変わっていたときは上書きを拒否してClientへ競合を返す（ユーザーの明示的な「上書き」でのみ強制保存する）。Clientは通常サイズのUTF-8テキストをCodeMirror 6で編集し、巨大ファイル・不正UTF-8バイトを含むファイルは既存のストリーミング閲覧へフォールバックする。Gitは本人のGitで状態・差分・ベースブランチ比較・履歴の読み取りに加え、日常的な書き込み操作（stage・unstage・hunk単位のstage/unstage・変更の破棄・commit・fetch・`pull --ff-only`・通常push）を行う。`push --force`・`--tags`・`rebase`・`merge`・`reset --hard`・ブランチ削除等の履歴改変・破壊的操作は提供せず、書き込み操作はリポジトリ単位で直列化して`index.lock`等の競合を防ぐ。push・pull・fetchは本人のGit認証をそのまま使い、Forgeのトークンをgitへ渡さない。Gitの読取でexternal diff・textconv・pagerを起動しない。開いたフォルダーの外へsymlinkやパスで逃げる読取はしない。「ファイル」のタブは、そのファイルのフォルダーを開いたフォルダーとして読み書きする。ワークスペース外のフォルダーリンクから開いた一時的なFilesタブも、そのフォルダーを開いたフォルダーとして読み書きする（登録したデバイスはHostのどのフォルダーも開けるので、操作範囲は広がらない）。Agentが編集できる範囲はCLI自身の許可に任せ、Hostは許可フォルダーを持たない。

FilesとGitのOS監視はHost内の共通Workerで動かす。変更の通知は短い間まとめてから一度だけgitを読む（通知1件ごとにgitを起動しない。Hostはメモリが大きくforkが重い）。.gitの中はHEAD・refs・config・worktreesなど一覧とpush先に影響する変化だけで再取得する。再帰監視の開始・変更時の同期走査が、本文・一覧・ほかの要求の処理を止めないようにする。同じdirectoryの監視は共有し、最後の購読が終わると回収する。監視の準備中にも読み取りを進め、準備完了時に再取得を知らせて、その間の変更を反映する。

Filesのsyntax highlightは、HostがShiki（TextMateの文法。Onigurumaのwasm）でファイル全体を先頭から色分けし、行ごとの色の種類（コメント・文字列などの固定の分類）を行の範囲の要求に応じて返す。色分けはHostのworker threadで行い、本文の読取・Terminal・ほかの要求の処理を止めない。結果はfileのrevisionに結び、変わったら捨てて色分けし直す。ただし同じfileが大きくなっただけ（追記）の時は、前の色分けを引き継いで増えた所から続ける。取り消された要求と古いrevisionの色分けは途中でやめる。1行の色分けはVS Codeと同じく500msで打ち切り、その行は色を付けずに次へ進む。色そのものはClientのテーマのトークンが決める。

ForgejoやGitHubなどのForgeのAPIへのアクセスはHostが行う。Forgeの認証情報はHostで管理して対象のForgeへの通信にだけ使い、Client・会話・Agentの入力や道具の結果・診断へ渡さない。GitHubはHostの `gh` CLIのログインを使う。`gh auth status` のJSONからアカウント名と有効状態だけを取り、リポジトリで選んだ名前と、自動選択で実際にアイコンを取得できた名前を別々にHostのSQLiteに保存する。別のアカウントで読む時は `gh auth token --user` でトークンを一時的に受け取り、APIを読み込む `gh` 子processの `GH_TOKEN` だけへ渡す。APIの権限不足・不存在と通信障害はghの終了結果とHTTPエラーの出力で区別し、通信障害ではアカウントを替えず最後のアイコンを保つ。トークンは保存せず、ghのstderrも外へ出さない（[Git View](design/git-view.md#画面の構成)）。

Forgejo・Giteaのトークンは、サイト（Webのorigin）ごとにHostのOSの資格情報マネージャー（Windows、Credential Manager）・キーリング（Linux、Secret Service）へ置き、それらが無い・使えないHostでは、Hostの保存先の本人だけが読めるファイル（Linuxは0600、Windowsは本人だけのACL）へ置く（`gh` と同じ）。HostのSQLiteには、サイト、保管先の種類、トークンの持ち主のアカウント名だけを持つ。トークンはそのサイトのoriginへの要求の `Authorization` にだけ付け、別のoriginへのredirectには付けない。外から受け取ったサイトのURLとトークンは設定の入口で形を確かめ、記録・エラー・Clientへの応答に含めない（[Forgeとの連携](design/forge.md#連携の設定)）。資格情報マネージャー・キーリングは `@napi-rs/keyring`（keyring-rsのNode binding）を使う時に読み込み、読めない環境ではファイルへ置いてHostを動かし続ける。LinuxではSecret Serviceを指定する（指定しないと、再起動で消えるkernelのキーリングへ黙って移るため）。資格情報マネージャー・キーリングが書き込みを拒んだ時もファイルへ置き、ファイルはWindowsではDPAPIでも暗号化する。資格情報マネージャー・キーリングの項目はHostの公開鍵で分け、同じOSユーザーの別のHostと混ざらないようにする。redirectは追わずに失敗にし、トークンを送り返すForgejoの401の本文は読み込まない。サイトの判定（登録・連携の一覧・アイコン）は、トークンを付けずに `/api/v1/version` を読み込み、バージョンか、サインイン必須のサイトが匿名の要求に返す403（`Only signed in user is allowed to call APIs.`）が返った時にForgejo・Giteaとする。トークンはそう分かったサイトにだけ送り、打ち間違えたURLへは送らない。登録はClientの取り消しでHostの問い合わせも止め、後で保存しない。Hostの撤去で保存データも削除する時は、Hostが止まる前に資格情報マネージャー・キーリングの項目を削除する。

Forgeを読み込めない理由は、画面とコマンドが共有する形（protocolの `ForgeReadFailure`）で返す。Forgejo・GiteaはHTTPの状態で決め、トークンの無いサイトの401・403・404は「トークンが無い」とする（非公開と不存在を区別できないため）。403は本文から足りない権限（`read:issue` など）を取る。GitHubは `gh api` の終了コード（4はログインなし）とstderrのHTTPの状態で決める。連携の行の状態は最後に読み込んだ結果とその時刻で、接続できないはサイトが答えた時、トークンが無効はトークンを付けた読み取りが通った時、権限不足はトークンを付けた同じ種類の読み取りが通った時に戻す。

Forgeの判定・CI（実行・ジョブ・ログ・再実行・キャンセル）・PR（概要・変更ファイル・レビューコメント・作成）・Issue・開くURLは共通のインターフェースを通し、GitHub（gh）とForgejo/Gitea（`/api/v1`）のadapterがそれぞれ持つ。adapterはそのForgeで使える機能（CIのジョブとログを読み込めるか、CIの再実行・キャンセルに対応するか等）を返し、画面とコマンドは使えない操作を出さない。GitHubのIssueの一覧に混ざるPull requestはadapterが除く。CIのログは範囲で読み、全体を一度に転送・保持しない。Forgejoは `Range` で範囲を読み取る。GitHubは `gh api` がログの転送先へ `Range` を渡さないため、Hostが一度ログを全部受け取り、頼まれた範囲だけをClientへ送る。Hostはアイコンを取得する時の判定をoriginごとに持ち、リポジトリのGit設定も同じ事実とGitのリモートを使う。リモートのホスト名とWebのoriginの対応はHostで共有し、作成後のコマンドとGitHubのアカウント名はmain worktreeのパスでリポジトリに結び付ける。

大きいファイル・差分・履歴は範囲で読み、一度に転送・保持・描画する量は有限にするが、それを読める総量の上限にしない。末尾まで読み進められる。確認済み状態の再照合に使う `git.changeFingerprints`（1要求最大64件）と `git.diffOpen` の内容識別子は、Gitの `--full-index` と `status --porcelain=v2` のOID・モード、作業ツリー実ファイルの安全な内容ハッシュ（`O_NOFOLLOW` と前後 `fstat`/`lstat` 照合）、シンボリックリンクのリンク文字列（`readlink` のみでリンク先本文を辿らない）、およびサブモジュール（`160000`）のHEAD/index OIDで算出する。ブランチ全体一覧（`git.branchChanges`）は作業ツリー一覧と同条件の短時間・有限キャッシュを持ち、監視通知と書き込みで失効させる。Filesの表示除外（[ファイルを探す](design/files-view.md#ファイルを探す)）は、ワークスペースの主パス単位でHostのSQLiteに保存し、一覧、ファイル名の絞り込み、ワークスペース内の全文検索、フォルダーのZIP作成で項目を列挙するときに適用する（直接パス指定の読み書き・`realpath`とsymlinkのRoot境界検査とは独立させる）。HostはZIP作成時にシンボリックリンクを除外し、再接続後も同じアーカイブを範囲指定で取得できるようにする。glob照合は外部依存や正規表現バックトラックに依らないセグメント単位のDPで実装し、パターン数・文字数・ブレース展開数に上限を設ける。

### 外部エディターの起動

ClientのメインウィンドウとFiles・Gitの別ウィンドウから、エディターのIDと対象のHost・パス・種類・位置を指定する。WebUIとモバイルは対象外。Clientのネイティブ側は、起動のたびにOSごとに対応エディターを再検出し、IDに一致する実行ファイルと登録済みのHostを確認する。画面から任意の起動コマンドや実行ファイルの指定は受け付けない。

- 同じPCで直接開くときは、登録先の公開鍵がこのPCのHostの公開鍵と一致することを確認する。対象の絶対パスが存在し、ファイルとフォルダーの区別が指定どおりであることを確認する。
- SSHで開くときは、このPCの暗号化した画面設定（`view:external-editor-ssh:<Hostの公開鍵>`）から接続先を取得する。接続先の形式とリモートの絶対パスを検証し、パスをエンコードして対応エディター用のURIを組み立てる。SSH接続と認証はエディターに任せる。

実行ファイルに引数を個別に渡し、シェルやWindowsのバッチファイルを介さずに起動する。LinuxのAppImageでは、起動するエディターの環境からAppImage固有の変数と、ライブラリなどの検索パスに含まれるAppImage内のパスを取り除く。

## 保存

**Host**: SQLite一つに、デバイスの登録・招待・失効、ワークスペースとフォルダーの履歴・軽量worktreeメタデータ（起動時の一覧・初回スナップショットをGitやマージ判定待ちなしで即応答するための構成情報。削除確認・削除実行・作成・Git書込み・コマンド実行は常にディスク上の現物を確認する）、チーム、CLIの会話IDとワークスペースの対応、Terminalの保持した画面、スニペットを保存する。CLI自身の会話の本文、本文のコピー、照合用の番号は持たない。[チーム](#チーム)のタスクのメッセージと添付ファイルはHostが別に管理する。フォルダー履歴の取得（`folders.history`）はサイドバー登録済みのフォルダーを優先しつつ 4 MiB 上限を超えない範囲で分割取得する。単体ファイルのダウンロードはチャンクごとに revision とサイズの一貫性を検証し、転送中に元ファイルが変わった場合は破損したファイルを保存せず中断する。保存形式は現行の形だけを読み書きし、一般公開までは[チームの最後の画面の移行](#terminal)を除き、古い形式の変換を持たない。

[スニペット](design/snippets.md)はHost本体が保存する。保存の際はバージョンを照合し、ほかのデバイスでの変更や削除との競合を検出する。Clientへの変更通知と操作記録に本文を含めない。Clientはプレースホルダーを置換し、通常の貼り付けか下書きへの挿入を行う。Terminalデーモンの処理や通信は変更しない。

チームは現在の定義、バージョンごとの定義・変更点・メモ、Hostのチーム設定を別の表へ保存する。定義・履歴・操作結果は一つのtransactionで保存し、メモの保存ではバージョンを上げない。Hostのチーム設定（`teams.settings`）は変更項目だけの部分更新（RFC 7396 準拠・旧Clientの全量置換とも互換維持）で行い、複数デバイスから同時に AI Agents 設定を編集しても他項目の上書き消失を防ぐ。同時実行の上限はCLI・プロバイダ・モデルに加えて利用枠（名前付きグループまたはCLI全体の名前なし枠）も同じ `limits` に明示して保存し（旧Clientの読み書き・Hostロールバックとの互換を保つため別トップレベル項目には分けず、新ClientはHostが `usagePools` を返す時だけ利用枠行を表示する）、モデル一覧の取得に失敗しても対象を推測し直さない。待機中の上限詳細（`capacityReasons`）は旧Clientの `waiting` / `waitingReasons` 解釈を壊さないよう別フィールドで返す。CLI登録では、通常のタブを起動するコマンドを保ち、モデル・Effortの埋込用コマンドを別の項目に保存する。

Automationsの定義と次の予定は`automations`、実行の記録は`automation_runs`へ保存する。同じ自動化と予定時刻の実行は一つだけにし、起動前に記録を確保する。起動の結果が分からない回を自動でやり直さない。チームの会話・委譲の表は実行の記録に流用しない。予定の計算はHostのタイムゾーンで行い、起動には通常のCLI・チームの経路を使う。タイマーは最大60秒で掛け直して現時刻から予定を見直し、予定時刻まで60秒以内ならその時刻に合わせる。同じ分での発火は通常の実行、後の分での発火とHost起動時の過去の予定は停止中の予定として扱う。実行履歴（`automation.history`）はカーソル方式で 4 MiB 上限内に収まるページ単位で返す。

AutomationのWebhookはHost本体のHTTPのエンドポイントで受け、Terminalのデーモンには置かない。Webhookで実行する自動化がある間だけ、irohの待受と同じ番号のTCPで待ち受ける（全てが「このマシンだけ」ならloopbackだけ）。送り元のアドレスとBearerのトークンを本文を読み込む前に確かめ、本文は1MiBまでだけ読み取る。トークンは`automations`とは別の表に保存して定義のJSONに混ぜず、比較は時間が一定の比較で行う。受けた内容は実行を開始した回だけHostの非公開領域へファイルで残し、指示ファイルのコピーにも付ける（無効・実行中などでスキップした回は新規保存しない。既存の保存済みファイルは引き続き参照できる）。

AutomationのIssueの契機は、Hostが自動化ごとに1分ごとにForgeを読み込む（Issueの一覧、更新時刻が変わったIssueだけ出来事の記録、読むアカウント）。Forgeの読み取りはAutomationsの直列の処理の外で行い、作業中の判定・回の確保・worktreeの作成・起動だけを直列の処理の中で行う。拾ったラベル（Issueとラベルを付けた時刻）は回の記録で一度だけにする。`iori pr create` はHostが呼んだCLIのworktreeでGitの普段の認証を使ってpushし（明示した1本のrefspec、forceとtagを送らない）、PRの作成だけをForgeの認証（`gh` のアカウント、登録済みのトークン）で行う。Forgeのトークンをgitへ渡さない。

**Client**: 下書き・入力先・読み位置・配置はデバイスと入力先ごとに保存し、切替・再起動・切断で削除しない。これらの画面状態や設定、Relayのトークン、およびHostごとの前回ワークスペース軽量一覧キャッシュ（名前・パス・階層・順序のみで、会話・承認待ち・作業中件数・マージ済み状態を含まない。Host削除・登録解除・認証失敗時に即時破棄し、`localStorage` や Service Worker には置かない）は、WindowsではDPAPI、LinuxではSecret Service、macOSではログインキーチェーンで保護した鍵とAES-256-GCM、AndroidではKeystoreの鍵とAES-GCMで暗号化し、SQLiteの `client_views.ciphertext` に保存する。Hostの公開鍵・名前・アドレス・インストールに使ったSSHの接続先などの登録情報は、同じSQLiteの `hosts`・`host_setup` などに平文で保存する。ファイルへのアクセスはOSの権限で保護する（Linux・macOSでは保存先が0700、DBファイルが0600）。

旧Androidアプリの鍵の暗号文とデバイス登録DBは、cloud backupとデバイス間の移行から除外する。鍵を復元できない状態で自動的に作り直さない。

**CLIの保存**: CLIの会話・設定・認証はCLI自身のもので、ioriは書き換えない。例外は、状態を知るためにCLIの設定へ足すioriのhookの項目だけである（[CLI](#cli)）。

## 表示と失敗

ClientはFiles・個別ファイル・PR / CIの各パネルをPCとモバイルのレイアウトの外で保持し、ReactのPortalで表示先を切り替える。画面幅が変わっても、非表示のペインを含めてパネルを作り直さず、ファイルの編集・保存状態とPR作成の下書きを保つ。

失敗が確定し、ユーザーが回復の操作をできる時だけ、対象のそば一か所に起きたことと回復の操作を表示する（[表示と失敗の案内](product.md#表示と失敗の案内)）。値の無い項目は項目ごと出さない。診断のための記録には本文・認証情報を常に複製しない。Windows ClientはWebView2の `ProcessFailed` を監視し、レンダラーやGPUプロセスの異常終了時は60秒以内最大3回まで自動リロードで復帰し、アプリデータ直下の `webview2-process-failed.log`（最大64KiB）へ時刻・種別・理由・終了コード・処理だけを記録する。

Filesやチームの記録のMarkdownは生のHTML・scriptを実行しない。リンクを開く・保存するなどのOSの作用は、ユーザーの明示操作でだけ行う。

## 配布と更新

ClientはWindows向けのNSISインストーラー、Linux向けのdebとAppImage、macOS（Apple Silicon）向けのDMGで配布する。macOSはアドホック署名を使い、AppleのDeveloper IDによる署名と公証は行わない。Androidアプリのソース、パッケージ名 `io.github.ioriapp.iori` と署名鍵は保持する。HostはNodeのruntimeとnative moduleを含む自己完結の配布物として配り、ユーザーにNodeやpackage managerを求めない。HostはLinuxではsystemdのuser service、macOSではlaunchdのLaunchAgent、Windowsでは本人ユーザーで常駐し、導入にユーザーのアカウントのパスワードを求めない。

macOS Hostは `~/.local/lib/iori-host` に本体を配置し、`~/Library/LaunchAgents/io.github.ioriapp.iori.host.plist` で本人のログインセッションに登録する。保存先は `~/Library/Application Support/iori-host` とし、初回導入時に絶対パスの `XDG_DATA_HOME` が指定されていればそちらを優先してLaunchAgentへ記録し、更新でも引き継ぐ。LaunchAgentの `AbandonProcessGroup` によりHostの再起動や更新でも同じバージョンのTerminalデーモンを継続する。

配布物はRelease情報にバージョンと各配布物のSHA-256を載せ、Ed25519で署名する。公開鍵の正本は [release-public-key.txt](../release-public-key.txt) で、秘密鍵はリポジトリに入れない。Release情報の署名鍵、Tauri updaterの署名鍵、保管中のAPKの署名鍵、Windowsのコード署名、通信の鍵は別の鍵として扱う。

各リリースの `release.json`・`release.json.sig`・`updater.json` とは別に、公開時に `channels.json` とそのバイト列に対する `channels.json.sig` を添付する。Release情報と同じEd25519鍵を使う。公開処理は署名済みのRelease情報からバージョンとSHA-256を確かめ、安定バージョンへの昇格時には対象と最新の公開リリースの一覧を同じ世代に更新する。

- 安定チャネルでは `release-source.txt` の配布元の `latest/download/`、開発チャネルではGitHub APIで探した最新の公開リリースから一覧と署名を取得する。公開リリースは下書きを除きバージョン順で選ぶ。APIの応答だけで更新先を決めない。
- 署名を検証した上で、`schemaVersion: 1`、単調増加する整数の `generation`、公開日時 `publishedAt`、安定の `stable` と任意の開発の `prerelease` を読む。既に確認した世代より古い一覧で更新先を上書きしない。各項目は `version` と任意の `notesUrl`、`manifestSha256`、`dockerVersion` を持つ。SHA-256があれば対象の `release.json` と照合する。互換性のために必要な場合だけ `minClientVersion`・`minHostVersion` を使って順序や警告を決める。
- Clientはこのデバイス、Hostは各Hostにチャネルを保存する。`host.update.channel.set` で変更する。チャネル機能より前の旧Host（`host.info` に `updateChannel` と `coLocatedWebUi` がない）では、安定バージョンより新しいバージョンなら開発チャネルとみなし、手動切替はClient内に一時保持して更新後にHostへ保存する。同居WebUIはHostと共有する。操作元は[一括更新](design/host-update.md#すべて更新)の前に停止対象をまとめ、各Hostで確認した範囲だけを許可する。`host.update.prepare` と `host.update` の `includeCoLocatedWebUi` は省略時にはHostだけを対象とする。計画の `coLocatedWebUi` に現在と更新先のバージョン、稼働状態を含める。

Hostの更新と再起動は、登録済みClientから通常の認証済み要求で受け付ける。Hostは接続時に現在のバージョン・起動ごとの識別子・Terminalデーモンの継続可否を伝える。配布物の場所はserviceの有無とは独立して受け取り、バージョンの取得に使う。Linuxのservice名は自身のcgroupから得て、得られない時も通常のHostとして起動する。Hostは自身のチャネルの署名済み一覧で指定の更新先を確かめ、配布物に固定したHTTPS配布元からそのtagのファイルを取得する。署名済みRelease情報のバージョン・デーモンのprotocol・配布物の大きさとSHA-256を確かめ、公開鍵と更新処理をHostの配布物に含める。

更新処理は導入先の隣に作る専用フォルダーへruntimeと一緒に置き、Hostの外で実行する。Windowsでは置換対象のフォルダーを作業ディレクトリとして保持しないよう、bootstrapとworkerの両方を専用フォルダーで起動する。手動インストーラーも置換中は専用フォルダーへ移る。Windowsのフォルダー移動は、使用中の一時的な拒否をgraceful-fsの慣例（最大60秒、間隔は10msずつ増やして最大100ms）で再試行し、復元と手動導入でも同じ処理を使う。Host停止後に前のフォルダーとSQLite一式を控え、新しいHostのreadyを成功とする。ready前の終了では両方を戻して起動する。ready後の結果保存の失敗では、起動したHostを戻さない。停止済み・対象が無い時の停止は成功とし、Windowsの停止は更新と手動導入で同じ処理を使う。復元は停止・フォルダー・保存データ・起動をそれぞれ試み、一段の失敗で残りを飛ばさず、最初の失敗を結果へ残す。ただし停止を確かめられない時のSQLite上書きだけは、動作中のデータを壊さないため行わない。今回の控えは次の更新まで保持し、次の取得を始める時に前回の作業フォルダーごと回収する。回収できないフォルダーは記録して次回に再試行し、今回の更新を進める。Linuxではsystemdのnotifyを使い、更新中だけ自動再起動を解除し、更新処理が終了した時にも元へ戻す。WindowsのZIP展開はOSの.NETを使い、launcherのreadyと終了の通知を待つ。再起動はLinuxのsystemd、macOSのlaunchd、Windowsのlauncherが担当し、継続できるTerminalデーモンを止めない。Hostのバージョン・起動IDはready後に返す。操作IDごとの進行・結果はHostの保存先へ置き、再接続後に取得する。動作中のHostはLinuxの更新unit、Windowsの更新用の子の終了を検知し、結果が無ければ失敗を記録して次の明示操作を受け付ける。Clientは新しい起動IDの成功を古い起動からの応答で上書きしない。残った進行記録だけを理由に次の明示操作を拒否しない。

撤去は同じ認証済み要求と操作記録を使う。iori hooksと自動起動の登録を先に解除し、失敗したら変更した設定を復元して通常要求の受付へ戻す。復元できなかった段も結果に残す。その後、Terminalデーモンを止めて最後の画面を保存する。macOSではLaunchAgentの登録とplist、CLIへのリンク、配布フォルダーを削除する。保存データと更新前のDBの控えは明示的に削除を選択したときだけ削除する。Hostの停止とファイル削除はOSのshell/PowerShellを使う別処理が担い、削除するbundleに実行中のruntimeを残さない。停止に失敗した場合は結果票と操作記録の両方へ失敗を書き、動いているHostは通常要求の受付へ戻って既存の監視からClientへ知らせる。結果票はHost保存先の隣の本人限定領域 `iori-host-uninstall` に置き、Host公開鍵と操作IDのJSON配列をSHA-256にしたファイル名で区別する。中身はHost公開鍵と操作のstatus（操作ID・段ごとの結果）で、鍵・登録・作業本文を含めない。Hostは実際の保存先から決めた結果票の絶対パスを、停止前の認証済み応答でClientへ渡す。このPCのClientは直接、SSH導入のClientは撤去の前につないだOpenSSHの接続を保ち、渡されたパスをシェルの引数として引用して読む。結果をClientへ保存してから結果票を削除する。招待だけのHostでは結果票が残り、回収の常駐処理や時間切れは持たない。Clientの撤去記録は既存の暗号化保存を使う。Hostが停止した後は、そのHostを一覧から削除する。

## Relay

利用の流れと表示は[Relay](design/relay.md)が持つ。Relayは暗号化したままの通信を運ぶだけで、復号の鍵・Hostの認可を持たない。Relayを通すかどうかで、Hostでの認可・失効・再接続の扱いを変えない。

HostはRelayのURLとトークンをHost設定へ保存し、WindowsではDPAPI、Linuxでは本人限定のSQLiteファイルで守る。認可済みの接続の応答・snapshotと設定変更のイベントでClientへ渡す。Clientは登録情報に結び付け、既存のOSで保護した保存領域へ保存する。招待はURLだけを持ち、トークンを含めない。外から受け取るURLとトークンはプロトコルの入口で形を検査し、トークンは `RelayConfig::with_auth_token` へ渡す。記録・エラー・招待へトークンを含めない。

保存済みのRelayの設定を読み取れない・復号できない時は、登録情報を保ち、Relay無しで起動する。Hostは秘密を含めず、そのことを1行だけ記録する。

設定変更の応答がデバイスへ届いたら、Hostは同じ鍵・portでendpointを作り直し、既存の自動再接続へ戻す。作業を持つHost本体・Terminal・CLIは止めない。Clientは次の接続で共有endpointへ最新のRelayMapを適用する。RelayMapが変わった時は共有endpointを作り直すため、ほかのHostも短く切れて自動で再接続する。接続の経路はirohの `Connection::paths_stream` の選択中の経路から取り、設定のHostの「接続」だけに表示する。

## チーム

チームの設定、計画、委譲とその記録はHostが持つ。子は通常のCLIの会話で、CLI自身の画面（PTY）で動き、Hostが渡すコマンド（`iori delegate` など）で委譲・報告・質問できる。子の状態はCLIの構造化された出来事やhooksから得て、子が書く文の書式に頼らない。親と子は同じHostで動く。時刻・外部の通知・別の作業の完了などで仕事を起こす機能を足す時は、その起動の記録をチームの記録と分ける。詳しい振る舞いは [Linked Agent](design/linked-agents.md) が定める。

Clientはチームの一覧を `teams.list` の `includeHistory: false` で要求し、Hostは編集履歴を読み込まずに現在の定義を返す。旧Clientがこの指定を省略した場合は履歴も返す。[編集履歴](design/team-editor.md#保存と履歴)の一覧は `teams.versions.list` でページごとに、選択したバージョンの詳細は `teams.version.read` で取得する。

ioriが起動するCLIのPTY（チームの親・子、チームでない会話、Automationの会話）にはRustのコマンド `iori` をPATHへ足し、呼び出し元のIDと秘密値を環境変数で渡す。ログインシェルのprofileはPATHを置き換えることがある（Debianの `/etc/profile` など）ので、POSIX系のシェルではCLIの起動コマンドの前でコマンドの場所をPATHへ置き直す。チームのコマンドはチームの親と子だけが使え、Forgeを読み込むコマンド（[Forgeとの連携](design/forge.md#aiエージェント向けのコマンド)）は全てのCLIが使える。CLIが書ける一時領域に、セッションごとの本人限定のフォルダーを作り、依頼と応答をファイルで渡す。完成したファイルへrenameし、変更の通知で読み、依頼は読み込んだ時に削除する。Linuxはdirectory 0700・file 0600、WindowsはHost本人のユーザー識別子を指定したACLを使い、sandboxの別ユーザーが作る通信ファイルにもHost本人の読み書きの権限を継承させる。OS共通のRustクライアントが引数と標準入力を依頼に変え、応答を標準出力と終了コードへ返す。Linuxの実行ファイルはsandboxから書けないTerminalデーモンのruntimeに置く。Windowsは実行ファイル1つだけを各セッションの通信フォルダーへ複製する。依頼・回答・固定の手引きなどCLIへ渡すファイルの配送用のコピーは、LinuxではHost保存先の `team-deliveries/` のセッション別フォルダーへ、Windowsではそのセッションの通信フォルダーへ置き、別セッションのsandboxから書き換えられないようにする。保存する正本と記録の参照はHostの非公開領域に残し、CLIへの一文と起動オプションはコピーの場所を渡す。再開時は新しいセッションの場所へコピーし直し、手引きのコマンドの絶対パスもそのセッションへ揃える。Automationの単独CLIも同じ一時領域の作成・配送・回収を使うが、チームのコマンドは受け付けない。コピーのフォルダーはチームと同じCLI定義の起動引数・環境変数で渡し、そのフォルダーを読めるようにする。それ以外の許可・sandbox・ネットワークは変えない。

CLIの終了・停止、再開による経路の切り替え、Terminalを閉じたときに古いコマンド経路を失効させる。デーモンは新しい要求の受け付けを止め、処理中の要求が終わってから通信フォルダーと配送用のコピー、Windowsの実行ファイルのコピーを回収する。チームの子が `iori report` で報告したときは、追加の依頼を受け取れるようにコマンド経路とコピーは残し、Webプレビューの共有を終了する。通信フォルダーの場所をHostの本人限定の一覧へ作成前に記録し、Terminalデーモンを新しく起動する時には前のデーモンが残したコピーを片付ける。削除できなかった場所は記録に残して次の起動で再試行し、回収の失敗や記録の破損でデーモンの起動を止めない。継続中のデーモンのコピーは残す。CodexはOSの一時領域、Claude CodeはCLIが定める書き込み可能な一時領域を選び、ネットワークの許可を広げない。CLIのチーム起動時の許可は[Linked Agent](design/linked-agents.md#子の起動と作業場所)に従う。Terminalデーモンはコマンドの依頼ファイルを一つずつ固定量で走査して認証情報だけを保持し、秘密値が合うものだけ本文を読み込む。Host本体は認証済みの経路から親と子・所属会話を決め、他会話の子の操作と孫への委譲を拒否する。秘密値はメモリー・PTYの環境・処理中の依頼ファイルだけに持ち、画面・SQLite・起動引数へ出さない。この境界が防ぐのはAIの誤用であり、同じOSユーザーの悪意あるプロセスは防げない。

コマンドの受付は子ごとに進め、別の子の起動やworktree作成を待たせない。委譲・再開の割り当てはHost内で直列に進め、再開した子にも役割の同時実行上限を適用し、PTYの実際の終了まで同時実行の枠を数える。Host再起動後も待機中の子を自動で再評価し、停止・完了処理と子の報告・質問の競合を防ぐ。CLI固有のモデル・Effort・速度・オプション・許可・指示の引数と、その引数の別名・値の取り方は各CLIの起動定義が持つ。保存する再開用コマンドにはセッションのパスを含めず、親と子の再開のたびに現在のチームの起動設定から引数を作り直す。チームの起動・再開では、保存した起動時の引数をシェルの規則で分け、その起動で役割から付ける項目と、その項目と同じ意味の別のフラグ（承認・sandboxを省くフラグなど）をユーザーの引数から値ごと削除する。重ねると足し合わされることをCLIが明記する引数は残す。語に分けられない場合はユーザーの引数を付けずに起動を続ける。Codexの再開時の回答は、公式の `resume SESSION_ID PROMPT` の引数で渡し、開始hookを受けるまで未配送の参照を残す。承認待ち・質問待ちのPTYへの自動入力や自動Enterは保留し、PTYへ書き込んだ時にだけ配送済みにする。親への子の知らせにも永続的な配送IDを持たせてHost再起動をまたぐ配送完了を対応付け、親の停止中・送信前終了・デーモン停止時に未書き込みだった未確認分だけを、親の再開後にCLIの入力準備完了の合図（`SessionStart` やブラケットペースト有効化）を受けた時点で1行まとめて通知する。親が `iori tasks` で確認した時点で、親のPTYにまだ書き込んでいない通知をすべて待機列から取り除く。フックやプラグインなど非対話的な手段でチーム指示を渡せるCLIでは、再開時にも起動ごとに一意な配信記録を用いて指示を渡し直す（初回の会話依頼は再実行しない）。

### タスクのメッセージと添付ファイル

Rustの `iori` が呼び出し元の権限で作業ディレクトリ内の通常ファイルを開く。`--attach` では途中のディレクトリを含めてリンク・ジャンクションを拒否し、開いたファイルの種類を確認する。送信ID・添付順・連番を付けて分割転送し、最後に受け取った転送IDをコマンドに添える。Hostは認証したセッションに属する転送だけを受け付け、CLI指定のパスを直接開かない。

Hostは原本を非公開の `team-files/` にHost生成名で保存する。書き込み中のファイルは `team_pending_files` に記録し、失敗や中断後に回収する。SQLiteの会話・タスク・担当に結びつけて、`team_task_events` にタスク内の連番、送信者、宛先、種類、回答先、引き継ぎ元、配送状態などを、`team_event_files` に本文・引用・添付ファイルへの参照と表示用の情報を記録する。原本を確定し、イベントと参照、担当の状態・集計・未配送の記録を1つのトランザクションで公開する。旧記録の移行では同じ差し戻しへの参照を重複させず、時刻や回答先を推測で補わない。

`iori read` の範囲は認証したセッションから決める。親は同じ会話の指定した子、子は自分と同じタスクの引き継ぎ元に限定し、交代後の別の担当のやりとりや親のメモを含めない。[後任への引き継ぎ](design/linked-agents.md#後任への引き継ぎ)・再起動・セッションを再利用しない場合の配送では、過去の合成文を次の原本にしない。今回の入力と未配送分が一定なら、自動で配送する量は過去の交代回数に依存しない。配送済みと既読は区別する。

BoardとRecordsは `teams.task.events` で一覧をページごとに取得し、選択したメッセージや添付ファイルを `teams.task.content` で読み、`teams.task.search` で検索する。Hostはタスク・イベント・ファイルの所属を照合する。一覧APIに未対応のHostでは `teams.task.history` を使う。Clientの別ウィンドウはTauriの `popout-task-history` を使い、対象Hostとタスクなどを渡して履歴を取得する。メインウィンドウへ戻す操作とTerminalへの移動は表示ごとのIDを照合する。WebUIでは全画面表示を使う。

### タスクの保存と削除

Orchestratorの会話を明示的に閉じる処理が成功したときに `closedAt` を記録する。移行時の猶予がある場合は閉じた時刻と猶予の開始時刻の遅い方から[保持期間](design/settings.md#ストレージ)を数える。worktreeの削除やTerminalの不在から閉じた時刻を推定しない。

`teams.storage.info` の集計、期間変更と手動削除の事前確認、自動削除に同じ判定を使う。共有ファイルは一度だけ数え、すべての参照が削除可能な場合だけ消す。確認時と実行時の対象を照合し、`team_storage_jobs` にファイル単位で記録する。削除直前にも実行・再開・未配送・読み取り中の状態とファイルの同一性を再確認する。削除中の状態を先に保存して中断後の再開に備え、削除後は抜粋を消し、削除日時と理由を保持する。削除済みと元からの欠落を区別する。

### 利用枠の残量

周期利用枠の残量、クレジット、保存済みレート制限リセットは、CLIの起動定義が持つ監視アダプタで取得する。既存のログインシェル・CLIの認証と設定を使い、モデルを呼ばない。CLIの応答終了、利用枠のリセット、AIエージェントの画面を開いた時、Clientからの再取得の依頼（画面を表示している間の5分ごとと、ポップオーバーの「利用枠を更新」。[利用枠の表示](design/usage-display.md#再取得する契機)）で再取得し、まだ値の無いCLIは一覧の取得でも読む。CLIの応答が終わった時は、そのCLIの利用枠に加えて、そのCLIのモデルが参照先としているCLIの利用枠も再取得する。同じCLIの再取得は60秒に1回までにまとめ、画面の移動ごとには再取得しない。値には読んだ時刻を付けて送る。取得できない値は表示・割り当ての根拠にせず、契約から返った値だけを扱う。CLIが枠をモデルやグループごとに返す時は、その名前と対象のモデル（パターン・表示名）を枠に持たせ、周期枠が返った時の名前付き枠の所属情報だけを `terminal_settings`（`cliUsageGroups:<cliId>`）へ保存する（残量やリセット時刻は保存しない）。Host再起動後や一時取得失敗・クレジットのみの応答でもこの所属情報を維持し、`cli.list` の `usageSources` と `cli.usage` イベントの `usagePools` でClientへ伝える。モデルが使う利用枠は、CLIの定義の既定の対応（`usageMappings`）とHostごとの設定（`terminal_settings`）によるプロバイダー・モデル・全モデルごとの参照先から決める（[チーム](design/teams.md#利用枠の参照先)）。参照先は別のCLIか、そのCLIの名前付きの枠群とする。共通の処理はCLI名で分岐せず、定義と各CLIの監視アダプタが返す値だけを使う。非表示にしたCLIも参照先にできるため、利用枠の監視と取得は続け、ステータスバーには表示しない（[利用枠の表示](design/usage-display.md#ステータスバー)）。監視はHostの終了と一緒に閉じる。

- Codex: [公式app-server](https://learn.chatgpt.com/docs/app-server#6-rate-limits-chatgpt)の `account/rateLimits/read` と `account/rateLimits/updated`。周期利用枠に加えて、`rateLimits.credits`（残高・無制限・利用可能）とトップレベルの `rateLimitResetCredits`（利用可能回数・最も近い期限切れ時刻）を取得する。`account/rateLimits/updated` は部分更新なので、未送信の周期利用枠・クレジット・レート制限リセットは既知の値を保持して統合する。`account/updated` でアカウントが変わったときは古い値を引き継がず再取得する。
- Claude Code: CLI自身の `claude -p "/usage" --output-format stream-json --verbose --no-session-persistence --safe-mode --strict-mcp-config`。モデルを呼ばず利用枠も使わない。構造化データ `usage_report.rate_limits` から周期利用枠と `extra_usage` の使用額・上限額・通貨・無制限を読み取る。`usage_report` がない旧バージョンでは従来の `result` のテキストを読み取り、読み取れない形なら値を表示しない。Claude.aiの資格情報をioriが読んで使用量の非公開APIを呼ぶ方法は、[Anthropicの規約](https://code.claude.com/docs/en/legal-and-compliance)が資格情報の収集・仲介を禁じるため採らない。 従来のテキスト形式では、Windowsの Claude Code は `TZ=UTC` を無視してOSのタイムゾーンでリセットの時刻を出すので、時刻の後の括弧のIANAのタイムゾーンの名前で UTC に換算する。
- Antigravity CLI: 公式の `agy usage --json`（会話を作らず、利用枠を使わない）。未ログインならログインを始めずに終了コード 1 で終わるため、事前の `agy models` の呼び出しは要らない。グループごとに `remaining_fraction`・`reset_time`・`window`（`weekly`・`daily`・`hourly`・`5h` など）を読み、グループの `description` のモデル一覧から、そのグループの枠が適用されるモデルを決める。グループ名は CLI が返した名前をそのまま表示する。ログイン済みの利用枠を取得できたときだけ、公式の `agy -p "/credits" --output-format json`（会話を作らず、モデルを呼ばない）を追加で呼び、`command.data.remaining_credits` が正の値ならクレジット残数として取得する。この呼び出しが失敗しても周期利用枠は保持する。Windows ではモデル一覧・利用枠・クレジットの取得時に、自動更新の子孫プロセスが非表示コンソールから切り離されてウィンドウを一瞬表示するのを防ぐため、`AGY_CLI_DISABLE_AUTO_UPDATE=true` を付与する。[Antigravityの案内](https://antigravity.google/docs/faq/)は、未改変の CLI を公式のインターフェースから呼ぶ利用を認めている。
- OpenCode: 公式の `opencode api experimental.usage.limits --standalone`（会話を作らず、モデルを呼ばない）。`data.go` の `rolling`（5h）・`weekly`（7d）・`monthly`（1か月）の `percent`（使用量の割合）と `resetsAt` を読み、残量は `100 - percent` とする。`monthly` の長さは、リセットの時刻からUTCで1暦月前（前月の末日でクランプ）までの日数とし、リセットの時刻が無い時は30日とする。枠の名前は `OpenCode Go`、対象は `opencode-go/*` のモデルに限る（サインインで追加される `opencode/*` のモデルへ適用しないため）。`data.budgets` の月間支出上限は購入済みクレジット残高とは別なので対象外とする。
- Grok Build: 公式の `grok usage --json`（会話を作らず、モデルを呼ばない。未ログインなら終了コード 1 で終わるため表示しない）から `status === "ok"` の `usedPercent` と `resetsAt` を読み、残量は `100 - usedPercent` とする。`period` が文字列または開始・終了時刻のときはその長さを、`null` のときは現行プランの公式仕様に従い週次（7日。ただし `resetsAt` が7日超先のときはレガシー月次）を使う。`payAsYouGo` は `mode: "disabled"` 以外の従量課金スキーマが未確認のため対象外とする。モデル一覧は `grok models` に加え、`$GROK_HOME/agent-host/models_cache.json` の `parameterDefinitions`（`id: "reasoning_effort"`）が存在するときだけモデル別の Effort 候補を補完し、`identity` 等のアカウント情報は読まない。
- Cursor CLI: 取得しない。公式の手段が無く、保存されたトークンで非公開のAPIを読み込む方法は[Cursorの利用規約](https://cursor.com/terms-of-service)の1.5（サービスからのデータの抜き出しの禁止）に近いため。ioriが同梱するのは各CLIの公式の手段だけで、それ以外はユーザーが自分の判断で[定義ファイルの利用枠のスクリプト](design/cli-definitions.md#利用枠usage)に書く。
