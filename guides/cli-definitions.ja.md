# CLI の定義を追加する

[English](cli-definitions.md)

CLIの定義は、ioriがCLIを検出して起動し、モデルの一覧や応答の状態を取得するためのJSONファイルです。ioriはClaude Code・Codex・Pi・OpenCode・Antigravity CLI・Grok Buildに正式対応しています。ほかのCLIの定義も同梱していますが、正式対応の対象外で、実際のCLIですべての機能を確認しているとは限りません。自分の定義を追加したり、同梱の定義を置き換えたりできます。CLI本体はHostにインストールしてください。

## 画面から CLI を追加する

PCではサイドバー、モバイルでは一覧で対象のHostを探し、「AI Agents/Teams」→「AI Agents」を開きます。「CLIを追加」で「追加方法」を選びます。

- **「名前とコマンド」** では、「名前」と「起動コマンド」を入力します。コマンドはそのHostのTerminalで起動するときと同じように書きます。「モデルの引数」は最初は空欄です。モデルを指定するには、CLIに合わせて `--model {model}` などと入力します。「モデルの候補」は、1行に1つのモデルを出力するコマンドなら「コマンドで取得」、固定の一覧なら「手動で入力」を選びます。モデルの項目は空のままでも保存できます。
- **「JSON」** では、「定義のJSON」に定義の全文を貼り付けます。
- **「ファイルをアップロード」** では、定義のJSONと、定義が参照するスクリプト・プラグイン・アイコンを選びます。複数回に分けて選ぶと、その都度一覧に追加されます。同じ名前のファイルを選ぶと、後から選んだファイルに置き換わります。選択を解除するには × を押します。JSONファイルが複数ある場合は、定義のファイル名を `definition.json` にします。

「追加」を押します。JSONやファイルで追加した定義にシェルの起動コマンド、追加のコマンド、設定の変更、プラグインの読み込みが含まれる場合は、確認画面が表示されます。同じ `id` がすでにある場合は、内容を確認して「上書き」を選ぶと既存の定義を置き換えられます。CLIのインストール前でも定義を保存できます。その場合は一覧にCLIが見つからないと表示されます。

JSONを貼り付けた定義に付属ファイルが必要なら、欄の下の「ファイルを選択」で選びます。すでにその定義と一緒に保存されているファイルは、選び直す必要はありません。同梱の定義を上書きするときは、差し替えなかった付属ファイルが同梱の定義からコピーされます。

変更するときはCLIの行を開き、「定義」の「定義を編集」から欄やJSONを直して「保存」を押します。同梱の定義を編集すると、ユーザー定義として上書きします。自分で追加した定義は「削除」、上書きした定義は「同梱の定義に戻す」で削除できます。定義を削除しても、実行中のTerminalとCLIの会話はそのまま残ります。

「アイコン」の「画像を選ぶ」ではSVGかPNGを選べます。この画像はライト・ダークの両方で使われます。ダークで別の画像を使うときは、JSONの `icon.dark` に書きます。「共通のアイコンに戻す」で自分のアイコンを削除できます。同梱の定義を上書きしているときは「同梱のアイコンに戻す」と表示されます。

行の「対応状況」には、応答の状態・Attention・会話の再開・Teamの子・Tokens・Usageのそれぞれが「利用可能」「利用不可」「未定義」のどれかで表示されます。「未定義」は、定義にもioriの組み込みの対応にも、その機能の書き方がないことを意味します。「利用不可」は、使えない機能として指定されているか、インストール済みのCLIのバージョンでは使えないことを意味します。

## Host へ直接ファイルを置く

Hostの保存先にファイルを直接置く方法でも追加できます。別のデバイスのClientを使っている場合も、次の場所はHost側のパスです。

| Host                                        | 定義のパス                                                      |
| ------------------------------------------- | --------------------------------------------------------------- |
| Linux                                       | `~/.local/share/iori-host/cli-definitions/<id>/definition.json` |
| Linux で `XDG_DATA_HOME` を設定している場合 | `$XDG_DATA_HOME/iori-host/cli-definitions/<id>/definition.json` |
| Windows                                     | `%LOCALAPPDATA%\iori-host\cli-definitions\<id>\definition.json` |

付属のファイルは同じ定義のフォルダーに置き、JSONに書いた相対的なファイル名と揃えます。ioriがCLIの一覧を読み込むと「AI Agents」に表示されます。`id` はフォルダー名と同じにし、英小文字・数字・`-` だけを使います。

同じ `id` のユーザー定義があると、同梱の定義より優先され、一覧に「ユーザー定義」と表示されます。ioriを更新しても上書きは残り、同梱の定義に追加された `launch.options` や `usageMappings` などの項目は自動で追加されません。ただし、`launch.serviceTier` と `launch.interrupt` を省略した場合は、それぞれ同梱の値を引き継ぎます。更新された同梱の定義を使うには「同梱の定義に戻す」を選びます。正式対応のCLIでは、上書き後もCLI固有の組み込み機能を使えます。

## 主な項目

次は架空の `example` というCLIの例です。コマンドと引数は、使うCLIが実際に受け付けるものへ替えてください。`cli-definitions/example/definition.json` として保存します。

```json
{
  "schema": 1,
  "id": "example",
  "name": "Example CLI",
  "command": "example",
  "usageMappings": [
    {
      "kind": "provider",
      "name": "opencode-go",
      "target": { "cli": "opencode", "windowName": "OpenCode Go" }
    }
  ],
  "version": { "args": ["--version"] },
  "models": {
    "list": { "args": ["--list-models"], "format": "lines" }
  },
  "launch": {
    "interrupt": "ctrl-c",
    "model": ["--model", "{model}"],
    "initialPrompt": { "mode": "argument", "args": ["-i", "{prompt}"] }
  },
  "resume": { "args": ["--resume", "{sessionId}"] }
}
```

| 項目                          | 書く内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 省略時                                                                                                                        |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `schema`                      | 定義の形式のバージョン。`1` を書きます。未知のバージョンでも iori が対応する項目は読み込みます。                                                                                                                                                                                                                                                                                                                                                                                                                                    | 対応する項目を読み込みます。                                                                                                  |
| `id`                          | 英小文字・数字・`-` で書く固有の名前。フォルダー名と揃えます。                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 必須です。                                                                                                                    |
| `name`                        | CLI の一覧に表示する名前。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 必須です。                                                                                                                    |
| `command`                     | コマンド名、または `{ "shell": "example chat" }` のようなシェルのコマンドの行。そのユーザーのログインシェルの PATH で探します。                                                                                                                                                                                                                                                                                                                                                                                                     | 必須です。                                                                                                                    |
| `aliases`                     | `command` が見つからないときに探す別のコマンド名の一覧。                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 別名では探しません。                                                                                                          |
| `icon`                        | `{ "light": "icon.svg", "dark": "icon-dark.svg" }`。定義のフォルダー内の SVG か PNG を指定し、`dark` は省略できます。                                                                                                                                                                                                                                                                                                                                                                                                               | 共通の CLI アイコン。`dark` がなければ両テーマで `light` を使います。画像がない・読み込めないときも共通のアイコンになります。 |
| `version`                     | バージョンを取得する引数。例: `{ "args": ["--version"] }`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | バージョンを読み込みません。                                                                                                  |
| `models`                      | `list` に `args` か `shell` のコマンドと、`format: "lines"`（1行1つ）か `"json"` を書きます。固定の候補は `candidates` にモデル名かオブジェクトを並べます。JSON の一覧では `items`（例: `$.models[*]`）と項目名の `name`、必要なら `label`・`efforts`・`serviceTiers` を指定します。固定の候補のオブジェクトは `name`、任意の `label`、文字列の配列の `efforts`、速度の候補（文字列または `{ "id", "name", "description" }` の配列）の `serviceTiers` です。モデル固有の `serviceTiers` は空配列でも CLI 全体の候補より優先します。 | 定義からモデルの候補を表示しません。                                                                                          |
| `launch.model`                | Team の役割で選んだモデルを渡す引数。例: `["--model", "{model}"]`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | モデルの引数を追加しません。                                                                                                  |
| `launch.effort`               | 選んだ Effort を渡す引数。例: `["--effort", "{effort}"]`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Effort の引数を追加しません。                                                                                                 |
| `launch.serviceTier`          | 選んだ速度を渡すテンプレート引数。`{serviceTier}` は生文字列、`{serviceTier:json}` は JSON 文字列リテラルになります（例: `["-c", "service_tier={serviceTier:json}"]`）。同梱の定義が `launch.serviceTier` を持つ場合、上書き定義で省略すると同梱の値を継承し、`[]` を書くと無効にします。                                                                                                                                                                                                                                           | 同梱の設定がなければ速度のテンプレートを使いません。                                                                          |
| `launch.serviceTiers`         | 速度の選択肢と引数の対応。値は文字列の配列（例: `{ "priority": ["--service-tier", "priority"] }`）、または `{ "args": ["--fast"], "name": "Fast", "description": "…" }` の形で書きます。`launch.serviceTier` と両方あるときは、`launch.serviceTiers` に一致する ID の引数を優先します。Claude Code は組み込みの `--settings` 統合を使うため、定義ファイルの速度項目は使われません。                                                                                                                                                 | 定義から CLI 全体の速度候補を表示しません。                                                                                   |
| `launch.serviceTierProviders` | `launch.serviceTiers` を適用するプロバイダー名（モデル名の最初の `/` の前の部分）の配列。例: `["openai", "openai-codex"]`。                                                                                                                                                                                                                                                                                                                                                                                                         | モデル一覧の有無や「既定」を問わず CLI 全体の速度候補として使います。                                                         |
| `launch.options`              | CLI 固有の動作設定（Web検索・MCP・サブエージェント等）の項目と値の対応。各項目は `{ "label": "…", "values": { "<id>": ["--flag"] \| { "args": ["--flag"], "label": "…", "description": "…" } } }` で書きます（`label` 省略時はキーを使います）。ユーザーの起動引数と重複して上書きするフラグは `launch.managedArguments` にも書きます。                                                                                                                                                                                             | 定義から CLI 固有のオプションを表示しません。                                                                                 |
| `launch.interrupt`            | `iori interrupt` で子 Agent に送るキー。`esc` は Esc を 1 回、`ctrl-c` は Ctrl+C、`double-esc` は Esc を 2 回まとめて、`separate-esc` は Esc を 100 ミリ秒の間隔で 2 回送ります。                                                                                                                                                                                                                                                                                                                                                   | 同梱の設定があればその値、それ以外は `esc`。                                                                                  |
| `launch.permissions`          | CLI 自身の許可モードの名前と引数の対応。例: `{ "plan": ["--permission-mode", "plan"] }`。                                                                                                                                                                                                                                                                                                                                                                                                                                           | 定義から許可の選択肢を表示しません。                                                                                          |
| `launch.initialPrompt`        | 最初の指示を渡す方法。CLI の対話画面を開いたまま引数で渡す `{ "mode": "argument", "args": ["-i", "{prompt}"] }` か、起動後に貼る `{ "mode": "paste" }`。`paste` は入力欄で bracketed paste を有効にする CLI だと確認できたときだけ使います。                                                                                                                                                                                                                                                                                        | CLI が bracketed paste を有効にしたときに最初の指示を貼ります。                                                               |
| `launch.instructionFile`      | Team の指示のファイルを渡す引数。例: `["--append-system-prompt-file", "{instructionFile}"]`。                                                                                                                                                                                                                                                                                                                                                                                                                                       | `hooks.instruction` や組み込みの対応もないときだけ、ファイルを読み込んで従う指示を最初の入力として渡します。                  |
| `launch.directories`          | Team の通信や配送に使うフォルダーを CLI に許す引数。例: `["--add-dir", "{directory}"]`。別々のフォルダーには繰り返し付けます。                                                                                                                                                                                                                                                                                                                                                                                                      | CLI 自身のフォルダーの許可に任せます。                                                                                        |
| `launch.managedArguments`     | Team の役割から指定する設定と重なる、ユーザーの起動引数を削除する指定。各項目の `names` に引数名を書きます。既定では後ろの値を1つ取り、`arity: "none"` なら値なし、`"many"` なら続く値をすべて取ります。`keys` は `-c` などの設定名（`.*` はその名前で始まる設定）、`alsoRemove` は一緒に削除する関連引数です。                                                                                                                                                                                                                     | 定義による重複引数の除去をしません。                                                                                          |
| `resume`                      | 再開の引数。例: `{ "args": ["--resume", "{sessionId}"] }`。会話 ID は hook かプラグインの知らせから受け取ります。                                                                                                                                                                                                                                                                                                                                                                                                                   | 定義から再開の引数を追加しません。                                                                                            |
| `hooks`                       | 下の4つの形のいずれかで、応答の状態や、取得できる場合は Attention を知らせます。                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 定義から応答の状態を知らせません。                                                                                            |
| `tokens`                      | `{ "script": "tokens.mjs" }`、または `{ "command": { "args": ["example", "tokens", "--json"] } }`。入出力は下で説明します。                                                                                                                                                                                                                                                                                                                                                                                                         | 定義から Tokens を読みません。プラグインから送る方法も使えます。                                                              |
| `usage`                       | `{ "script": "usage.mjs" }`、または `tokens` と同じ形の `command`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 定義から Usage を読みません。                                                                                                 |
| `usageMappings`               | モデルが使う利用枠の既定の対応を指定する配列。各項目の `kind` が `model` なら `name` はモデル名、`provider` なら最初の `/` より前のプロバイダー名、`all` なら空文字列 `""` です。`target` に別の CLI の ID を `{ "cli": "codex" }` のように指定します。名前付きの利用枠には `windowName` を追加します。`target: null` で参照先を「なし」にできます。                                                                                                                                                                                | ほかの CLI の利用枠を参照する既定の設定はありません。                                                                         |
| `usageGroups`                 | この CLI が提供する利用枠のグループ名の配列。例は `["OpenCode Go"]`。使用量の取得前でも名前を選択できます。                                                                                                                                                                                                                                                                                                                                                                                                                         | グループ名を事前に指定しません。                                                                                              |
| `usageNamedGroupsOnly`        | 名前付きの利用枠だけを提供する CLI では `true` を指定します。                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `false`。                                                                                                                     |
| 各機能の `unavailable`        | `hooks`・`resume`・`tokens`・`usage` で `unavailable` を `true` に設定し、「利用不可」にします。例: `"usage": { "unavailable": true }`。                                                                                                                                                                                                                                                                                                                                                                                            | 機能がなければ「未定義」。組み込みの対応やプラグインがその機能を持つときは使われます。                                        |

`{model}`・`{effort}`・`{serviceTier}`・`{serviceTier:json}`・`{prompt}`・`{sessionId}`・`{instructionFile}`・`{directory}` は、ioriが起動時に埋めます。値を選んでいない項目の引数は追加しません。Teamの起動の引数は `launch` に書いた項目の順に付けます（`serviceTier` と `serviceTiers` の両方を書いても、速度の引数は先に書いた位置に1回だけ付けます）。引数の配列は1語ずつ書きます。各要素は個別に引用して渡され、シェルによる展開は行われません。`shell` のコマンドの行と、ユーザーが入力する起動時の引数は、シェルの規則で扱います。

AI Agentsの「起動時の引数」では、Hostの既定のシェルに合わせて引用符を使います。「CLI設定を保存」を選んだときに引用符の閉じ忘れが表示されたら、引数を修正してもう一度保存してください。

設定ファイルのパスやプラグインの配置先は、`~`・絶対パス、または `{ "env": "EXAMPLE_HOME", "default": "~/.example", "path": "settings.json" }` のように書けます。環境変数があれば既定のフォルダーより優先します。Windowsでも同じ書き方です。付属するスクリプト・プラグイン・アイコンの参照元は定義のフォルダー内に限り、絶対パスや `..` は使えません。

### 同梱の定義での設定例

- **利用枠** — Piとompは `openai-codex` で `codex`、`opencode-go` で `opencode` の [OpenCode Go](opencode-usage.ja.md) を参照します。ompはさらに `xai-oauth` で `grok`、`muse-code` で `muse-code` を参照します。参照先はHostごとにAI Agentsの「モデルが使う利用枠」で変更できます。
- **速度** — ompでは `launch.serviceTierProviders` で `openai` と `openai-codex` を指定しています。選べる速度は `none`、`auto`、`default`、`flex`、`scale`、`priority`、`ultrafast` です。選んだ値を `--service-tier` で渡します。
- **オプション** — Teamの役割の候補、Orchestrator、単独のCLIを起動するAutomationごとに `launch.options` の項目を設定できます。

| CLI         | 項目        | 値と起動時の引数                                                                  |
| ----------- | ----------- | --------------------------------------------------------------------------------- |
| Codex       | `webSearch` | `disabled`、`cached`、`indexed`、`live` のいずれか。例は `-c web_search="live"`。 |
| Claude Code | `webSearch` | `disabled` で `--disallowedTools WebSearch`。                                     |
| Pi          | `mcp`       | `disabled` で `--no-mcp`。                                                        |
| Grok Build  | `webSearch` | `disabled` で `--disable-web-search`。ページ取得も無効になります。                |
| Grok Build  | `subagents` | `disabled` で `--no-subagents`。                                                  |

### iori の組み込み機能

OpenCode V2でWeb検索を無効にすると、ioriが起動時にOpenCodeの設定に反映します。同梱の `launch.options` には含まれません。

Pi、OpenCode V2、Claude Code 2.1.83以降では、CLIの公式機能を使ってOrchestratorに通知できます。Terminalの入出力を扱う仕組み（PTY）を経由せずに通知するため、書きかけの下書きを保てます。定義に `hooks.instruction` を指定するだけでは、この通知機能は追加されません。同様に、`resume` は会話を再開する引数を指定する項目です。ioriの外で開始した会話の自動検出には、CLIごとの組み込み機能が必要です。

## hooks で応答の状態を知らせる

hookは、入力の送信や応答の終了などのイベントが起きたときに、CLIが呼ぶコマンドです。イベントの名前と、CLIが渡すデータの項目名は、そのCLIが決めたものを使います。次は同梱の定義を元に、4つの形を紹介した小さい定義です。それぞれ全文を読めますが、ここに書いた機能だけを持ちます。ほかの設定も使うときは同梱の定義の全文を使ってください。

### `claude-settings`: Claude 形式の hooks

Qoderのように、`hooks` の下でイベントごとにコマンドのhooksを配列で持つCLIに使います。コマンドの項目はioriが作り、ツールのイベントと `PermissionRequest` には `matcher: "*"` を付けます。

```json
{
  "schema": 1,
  "id": "qoder",
  "name": "Qoder CLI",
  "command": "qoder",
  "hooks": {
    "format": "claude-settings",
    "file": {
      "env": "QODER_CONFIG_DIR",
      "default": "~/.qoder",
      "path": "settings.json"
    },
    "sessionId": "session_id",
    "rules": [
      { "event": "UserPromptSubmit", "state": "active" },
      {
        "event": "PermissionRequest",
        "state": "waiting",
        "attention": "approval"
      },
      { "event": "Stop", "state": "done" }
    ]
  }
}
```

### 設定から iori 専用の hooks ファイルを参照する

別のJSON設定ファイルからiori専用のhooksファイルを参照するCLIでは、`own: true` と `link` を指定します。`file` の書き方は `hooks.file` と同じです。設定ファイルがなければ `base`（既定は空のオブジェクト）を使って作成します。`set` には最上位のキーとJSONの値を書きます。キーにピリオドは使えません。値の中の `{file}` は `hooks.file` の絶対パスに置き換わります。既存の値は保持し、不足しているキーだけを追加します。既存の値が1つでも異なると、どちらのファイルも変更せず、応答の状態も表示しません。確認画面の「変更する設定ファイル」には両方のパスが表示されます。次はMuse Codeの例です。

```json
{
  "schema": 1,
  "id": "muse-code",
  "name": "Muse Code",
  "command": "muse",
  "hooks": {
    "format": "claude-settings",
    "file": {
      "env": "XDG_CONFIG_HOME",
      "default": "~/.config",
      "path": "muse/iori-hooks.json"
    },
    "own": true,
    "link": {
      "file": {
        "env": "XDG_CONFIG_HOME",
        "default": "~/.config",
        "path": "muse/settings.json"
      },
      "base": {
        "schema_version": 1
      },
      "set": {
        "managed_hooks_path": "{file}",
        "managed_hooks_env_vars": [
          "IORI_CLI_HOOK_URL",
          "IORI_CLI_HOOK_ADAPTER",
          "IORI_CLI_HOOK_ENV_CONTEXT",
          "IORI_CLI_HOOK_ENV_CLI",
          "IORI_CLI_HOOK_ENV_EVENT",
          "IORI_CLI_HOOK_ENV_FORMAT"
        ]
      }
    },
    "sessionId": "session_id",
    "transcript": "transcript_path",
    "toolId": "tool_use_id",
    "rules": [
      {
        "event": "UserPromptSubmit",
        "state": "active"
      },
      {
        "event": "Stop",
        "when": {
          "stop_hook_active": true
        },
        "ignore": true
      },
      {
        "event": "Stop",
        "state": "done",
        "response": "last_assistant_message"
      }
    ]
  }
}
```

### `events`: イベントごとの配列

イベントごとに配列があり、置き場所やコマンドの項目の形がClaude形式と違うCLIに使います。このVT Codeの例では、TOMLの `hooks.lifecycle.<イベント名>` の下に項目を追加します。

```json
{
  "schema": 1,
  "id": "vtcode",
  "name": "VT Code",
  "command": "vtcode",
  "hooks": {
    "format": "events",
    "file": {
      "env": "VTCODE_HOME",
      "default": "~/.vtcode",
      "path": "vtcode.toml"
    },
    "at": "hooks.lifecycle",
    "entry": { "hooks": [{ "command": "{command}" }] },
    "sessionId": "session_id",
    "rules": [
      { "event": "user_prompt_submit", "state": "active" },
      { "event": "stop", "state": "done" }
    ]
  }
}
```

### `list`: イベント名を持つ項目を1つの配列へ

すべてのhooksを同じ配列に並べ、各項目にイベント名を書くCLIに使います。Kiroではioriのhooksだけのファイルを作れます。`own: true` で専用のファイルだと指定し、ほかに必要な項目を `base` に書きます。

```json
{
  "schema": 1,
  "id": "kiro",
  "name": "Kiro CLI",
  "command": { "shell": "kiro-cli chat" },
  "hooks": {
    "format": "list",
    "file": "~/.kiro/hooks/iori.json",
    "own": true,
    "base": { "version": "v1" },
    "at": "hooks",
    "entry": {
      "name": "iori {event}",
      "trigger": "{event}",
      "action": { "type": "command", "command": "{command}" }
    },
    "sessionId": "session_id",
    "rules": [
      { "event": "UserPromptSubmit", "state": "active" },
      { "event": "Stop", "state": "done" }
    ]
  }
}
```

この3つの形では、`file` にプロジェクトの設定ではなくユーザー全体の設定を指定します。拡張子でJSON・TOML・YAML（`.json`・`.toml`・`.yaml`・`.yml`）を選びます。`at` は点で区切った置き場所です。`entry` には `{command}` と、必要なら `{event}` を書きます。ioriがhookのコマンドとイベント名で埋めます。知らない形式・対応していない拡張子・`{command}` のない項目では、その定義から応答の状態を知らせられません。

`rules` は上から順に読み、最初に合った規則を使います。`when` は受け取ったデータの項目の値との一致で、`"when": { "source": { "not": "compact" } }` のような否定も書けます。`ignore: true` はそのイベントを無視します。合う規則のないイベントも無視します。状態は `active`（応答中）・`waiting`（入力待ち）・`done`（応答の完了）・`stopped`（CLIの終了）・`idle`（待機中）です。`attention: "approval"` なら承認待ち、`"question"` なら質問待ちを意味します。CLIが承認を知らせない場合、ioriは推測しません。

会話ID・会話ファイルのパス・ツールの呼び出しIDが入る項目名は、`hooks` の `sessionId`・`transcript`・`toolId` に書きます。規則の `tool`・`response` にはツールの名前・応答の本文が入る項目名を書きます。`toolFinished: true` はツールの実行の終了です。失敗を知らせるときは `outcome: "failure"` と、理由が入る項目名か項目名の配列の `failure` を書きます。配列では、先に値がある項目を使います。

Teamの起動時にhookから指示ファイルの内容を渡すには、`hooks` に `instruction` を追加します。`event` には `rules` に含めたイベント名を指定します。`format` は `stdout`、`additional-context`、`inject-steps`、`message`、`context`、`additional-context-snake-case` から選びます。ターンごとに呼ばれるhookには `once: true` を指定します。`once: true` のhookでは、`PostCompact` または `post_compaction` を `rules` に含めておくと、圧縮後の次の呼び出しで指示を再配信します。`SessionStart` で渡す場合は、CLIが `source` を `compact` とした `SessionStart` を送るときに再配信します。

### `plugin-file`: CLI で動くプラグイン

コマンドを呼ぶhooksの代わりに、プラグインAPIを持つCLIに使います。CLIのイベントをioriに通知するプラグインが必要です。このompの例は、同梱の [iori-bridge.js](../apps/host/src/cli/omp/iori-bridge.js) を定義と一緒に置いて使います。

```json
{
  "schema": 1,
  "id": "omp",
  "name": "omp",
  "command": "omp",
  "hooks": {
    "format": "plugin-file",
    "install": { "copy": "iori-bridge.js", "args": ["--hook", "{plugin}"] },
    "sends": ["attention", "tokens"]
  }
}
```

`copy` は定義のフォルダー内のファイル名です。CLIが起動引数でプラグインを読み込める場合は `install.args` を使います。`{plugin}` を必ず含め、ioriが `~/.iori/hooks/<id>/` へコピーしたプラグインの場所で埋めます。それ以外では `install.args` の代わりに `install.to` を使います。たとえばAmpなら `"to": "~/.config/amp/plugins/"` とすると、そのフォルダーへコピーします。読み込み方はどちらか1つだけ選び、プラグインは各CLIのプラグインAPIに合わせて書きます。ompのプラグインをAmpでそのまま使うことはできません。

プラグインは応答の状態を送ります。`sends` には、さらに送る機能だけを書きます。`attention` は質問待ち・承認待ち、`tokens` は会話の累計のTokensです。プラグインが送らない機能の名前は書きません。Teamの指示をプラグインから渡すときは、`hooks` に `"instruction": true` を書き、プラグイン内で環境変数 `IORI_CLI_HOOK_INSTRUCTION_FILE` のパスを読み込みます。

### iori に知らせる共通の形

プラグインは、環境変数 `IORI_CLI_HOOK_URL` のURLへ、HTTPのPOSTでJSONを送ります。この環境変数がないときは何もしないようにすると、ioriの外でCLIを起動したときも使えます。たとえばompの応答が完了したときは、次の形で送れます。

```json
{
  "iori": 1,
  "iori_cli": "omp",
  "state": "done",
  "sessionId": "example-session",
  "response": "Finished the requested work.",
  "tokens": { "input": 1200, "output": 300 },
  "model": "example-model"
}
```

`iori_cli` には定義の `id` を書きます。別のCLIを指す通知は無視されます。状態の意味は `rules` と同じです。次の項目は任意です。CLIから取得した値だけを書きます。ioriが認識できない項目は無視されます。

- `sessionId`、`transcript`（会話ファイルのパス）、`response`、`model`。
- `attention` の例は `{ "kind": "approval", "tool": "shell", "input": { "command": "…" } }` です。`input` は省略できます。ioriはコマンド、パス、質問文だけを要約として表示します。
- 失敗した場合は、`outcome: "failure"` と理由の `failure`。
- `tokens` は会話全体の累計です。`tokens` のスクリプトがある場合は、その値を優先します。

## スクリプトで Tokens と Usage を取得する

Tokensのスクリプトは会話に記録されたトークン数、Usageのスクリプトはアカウントやモデルの利用枠の残量を読みます。**正式対応でない CLI の値は参考値で、iori は正確さを保証しません。**

JavaScriptの `.mjs` で書き、できればNode.jsの標準機能だけを使います。Hostに同梱のNode.jsで動きます。標準入力からJSONを1つ読み、標準出力へJSONを1つ返します。値を読めなかったときは何も出力せず、ioriにも値を表示しません。診断用の文を標準出力へ混ぜないでください。

スクリプトは `definition.json` と一緒に置きます。たとえば次の定義には、`tokens.mjs` と `usage.mjs` が必要です。

```json
{
  "schema": 1,
  "id": "example",
  "name": "Example CLI",
  "command": "example",
  "tokens": { "script": "tokens.mjs" },
  "usage": { "script": "usage.mjs" }
}
```

### Tokens のスクリプト

入力には、取得できた会話ID・会話ファイルのパス・作業ディレクトリが入ります。ない値は省略されます。

```json
{
  "sessionId": "example-session",
  "transcript": "/path/to/conversation.json",
  "cwd": "/path/to/project"
}
```

CLIが記録した数値を読み込むか、CLI自身が持つ使用量のコマンドを呼びます。出力は会話の累計で、`input`・`output` は必須です。

```json
{
  "input": 1200,
  "output": 300,
  "cacheRead": 800,
  "cacheWrite": 100,
  "reasoning": 40
}
```

任意の項目はCLIが記録しているときだけ返します。ない値を0で埋めたり、文字数からTokensを推定したりしません。会話ファイルのパスがなければ、`sessionId` から会話を探せます。

会話ファイルがJSONで、`usage` に累計を記録するCLIなら、`tokens.mjs` を次のように書けます。読み取る部分は、使うCLIの実際の記録形式へ合わせてください。

```js
import { readFile } from "node:fs/promises";

let text = "";
for await (const chunk of process.stdin) text += chunk;
const { transcript } = JSON.parse(text);
if (transcript) {
  const { usage } = JSON.parse(await readFile(transcript, "utf8"));
  if (typeof usage?.input === "number" && typeof usage?.output === "number") {
    const counts = { input: usage.input, output: usage.output };
    for (const key of ["cacheRead", "cacheWrite", "reasoning"]) {
      if (typeof usage[key] === "number") counts[key] = usage[key];
    }
    process.stdout.write(JSON.stringify(counts));
  }
}
```

ioriはTeamの子の委譲の節目や、Boardの集計時にTokensを読みます。

### Usage のスクリプト

入力は空のJSONオブジェクト `{}` です。CLIの利用枠を読み込むコマンドを呼び、その結果を読み取って、取得できた周期利用枠、クレジット、保存済みレート制限リセットを返します。

```json
{
  "windows": [
    {
      "remaining": 75,
      "minutes": 300,
      "resetsAt": 1893456000000,
      "name": "5 hours",
      "modelPatterns": ["example-provider/*"],
      "modelLabels": ["Example Model"]
    }
  ]
}
```

`remaining` は残量の割合（0〜100）、`minutes` は枠の長さ（分）です。`resetsAt` はUnix epochからのミリ秒で書く回復時刻で、省略できます。`name`・`modelPatterns` は名前付きの枠やモデルのグループを分けるときに使い、省略できます。`modelLabels` も省略でき、名前付きの枠に属するモデルの表示名一覧を返すとAI Agentsの同時実行の上限の副表示に使われます。取得できた値だけを返します。`credits` または `bankedResets` がある場合、`windows` は省略するか空配列にできます。追加できる2つのオブジェクトの項目は次のとおりです（`?` の付いた項目は省略できます）。

- `credits` には `unit`（`"currency"` または `"credits"`）を指定します。金額やクレジット数は `remaining?`、`used?`、`limit?` に数値で指定します。ほかに `currency?`（`"USD"`）、`unlimited?` と `available?`（真偽値）、`resetsAt?`（Unix epochからのミリ秒）を指定できます。
- `bankedResets`: `{ availableCount: number, nextExpiresAt?: number }`。利用可能なレート制限リセットの回数と、判明している最も近い期限切れ時刻をUnix epochからのミリ秒で返します。

ここで呼ぶコマンドは、ログインを始めたり、モデルへ要求を送ったりしないものにします。ioriは応答の終了・回復時刻・該当の画面を開いたときにUsageを再読み込みします。

どちらの機能も、`script` の代わりに `command` の `args` を使えます。配列の先頭に実行するコマンド、その後に引数を1つずつ書きます。JSONの入出力は同じで、シェルによる展開は行いません。追加のツールが必要ならHostにインストールしてください。スクリプトとコマンドはそのユーザーのログイン環境で動きます。Windowsではシステムとユーザーの環境変数を使います。別のプロセスとして動き、ioriが保存しているデバイスの鍵・Forgeのトークン・Teamの秘密値は渡されません。

## 定義と付属ファイルを削除する

「AI Agents」で定義を削除すると、ioriがその定義用に配置したhooksとプラグインも削除されます。定義の編集や「同梱の定義に戻す」で配置先が変わると、以前の場所からも削除されます。Hostをアンインストールするときも、ioriは配置を記録した項目を削除します。

ほかのhooks・CLI本体の設定・会話・実行中のTerminalはそのまま残ります。iori専用の設定ファイルにほかの設定があれば、ioriの項目だけを削除します。ほかに設定がなければファイルごと削除します。ioriが配置していない同名のプラグインファイルは上書きしません。定義のフォルダーと設定の両方を削除するには、画面で「削除」または「同梱の定義に戻す」を選びます。

`link` のキーは、記録した値と同じときだけ削除します。設定ファイルごと削除するのは、ioriが作ったファイルに `base` だけが残るときです。ユーザーが追加した設定は残ります。

## ほかの人が作った定義を追加する前に

JSONだけでなく、付属のスクリプトやプラグインの中身も読んでください。起動コマンド・モデル一覧のコマンド・TokensとUsageのスクリプトやコマンド・hookのコマンド・プラグインは、Hostのユーザーの権限で動き、そのユーザーのファイルやネットワークへアクセスできます。定義はCLIの設定を書き換えたり、プラグインを配置したりできます。保存前に表示される内容を確認し、信頼できる定義と付属ファイルを使ってください。
