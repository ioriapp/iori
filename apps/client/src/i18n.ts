const japanese: Record<string, string> = {
  "Host updated.": "Hostを更新しました。",
  "WebUI updated.": "WebUIを更新しました。",
  "Could not update the WebUI.": "WebUIを更新できませんでした。",
  "Updating the WebUI": "WebUIを更新中",
  "The previous WebUI version was restored.":
    "WebUIを以前のバージョンに戻しました。",
  "The previous Host version was restored.":
    "Hostを以前のバージョンに戻しました。",

  "Could not reach the WebUI update source. Check your connection and try again.":
    "WebUIの配布元に接続できませんでした。接続を確認してもう一度お試しください。",
  "Could not restore the previous WebUI. Check the service on the server.":
    "以前のWebUIを復元できませんでした。サーバーでサービスを確認してください。",
  "Check that Tailscale is running and that Serve forwards to the WebUI.":
    "Tailscaleの起動とServeの転送先を確認してください。",
  "The available version changed. Check the latest version and try again.":
    "配布バージョンが変わりました。最新バージョンを確認してもう一度お試しください。",
  "Update the Host and WebUI to use this operation.":
    "この操作を使うにはHostとWebUIを更新してください。",
  "Start the WebUI and try again.": "WebUIを起動してもう一度お試しください。",
  "Could not find the requested item. Check the WebUI status.":
    "対象が見つかりません。WebUIの状態を確認してください。",
  "Check the WebUI URL, port and installation settings.":
    "WebUIのURL、ポート、インストール設定を確認してください。",
  "The Host identity changed. Check the Host registration.":
    "Hostの識別情報が変わりました。Hostの登録を確認してください。",
  "Could not communicate with the WebUI. Check the service and try again.":
    "WebUIと通信できませんでした。サービスを確認してもう一度お試しください。",
  "A WebUI update is in progress. Try again after it finishes.":
    "WebUIを更新中です。完了後にもう一度お試しください。",
  "Update this WebUI using its original installation method.":
    "インストール時と同じ方法でWebUIを更新してください。",
  "Check available disk space and write permissions for the WebUI.":
    "WebUIの保存先の空き容量と書き込み権限を確認してください。",
  "Check the WebUI service and its permissions on the server.":
    "サーバーでWebUIのサービスと権限を確認してください。",
  "The WebUI is already installed. Check its settings.":
    "WebUIはインストール済みです。設定を確認してください。",

  "Update the Host to manage the WebUI here.":
    "Hostを更新するとここからWebUIを管理できます。",
  "Check the connection in Host settings.":
    "Hostの設定で接続を確認してください。",
  "Run this command in a terminal on {hostName}.":
    "{hostName}のターミナルで次のコマンドを実行してください。",
  "Run these commands in the folder containing compose.yaml. If you pinned the image tag, change it first.":
    "compose.yamlのあるフォルダーで実行してください。イメージのタグを固定している場合は先に変更してください。",
  "1 Host": "1台",
  "1 Terminal": "Terminal 1件",
  "Running work on 1 Host will stop. AI conversations can resume after the update.":
    "1台のHostの実行中の作業が停止します。AIの会話は更新後に再開できます。",
  "Running work on {n} Hosts will stop. AI conversations can resume after the update.":
    "{n}台のHostの実行中の作業が停止します。AIの会話は更新後に再開できます。",

  "WebUI updated to {version}.": "WebUIを{version}に更新しました",
  "Restart is taking longer than expected. Reload the page or check the server status.":
    "再起動に時間がかかっています。ページを再読み込みするか、サーバーの状態を確認してください。",
  "Reload now": "今すぐ再読み込み",
  "Reload without saving": "保存せずに再読み込み",
  "Reloading will discard unsaved edits. Copy any changes you need to keep.":
    "再読み込みすると未保存の編集が失われます。必要に応じて内容をコピーしてください。",
  "Save your edits in Files before updating the WebUI?":
    "WebUIの更新前にFilesの変更を保存しますか？",
  "Save your edits in Files before reloading?":
    "再読み込みの前にFilesの変更を保存しますか？",

  "Default Agent share permission": "Agent共有時の既定の権限",
  "View only": "表示のみ",
  "View and control": "表示と操作",
  "Share with Agent…": "Agentと共有…",
  Share: "共有",
  Sharing: "共有中",
  "Stop sharing": "共有を停止",
  Stopping: "停止中",
  "Copy prompt": "指示をコピー",
  "Inspect the shared Web Preview with iori preview snapshot.":
    "共有したWebプレビューを iori preview snapshot で確認してください。",
  "Share this tab with an Agent?": "このタブをAgentと共有しますか？",
  Agent: "Agent",
  Permission: "権限",
  "Start an agent in this worktree.": "このworktreeでAgentを起動してください。",
  "Include recent errors before sharing ({count})":
    "共有前の直近エラー（{count}件）を含める",
  "Ends automatically after 15 minutes. Interacting with the page stops sharing.":
    "15分後に自動終了します。ページを操作すると共有を停止します。",
  "The agent can act on this site using your signed-in account. Page contents (including off-screen and embedded content) and shared errors may be sent to the AI service. Share only pages you trust.":
    "Agentはログイン中のアカウントでこのサイトを操作できます。ページの内容（表示範囲外や埋め込み内容を含む）や共有したエラーがAIサービスに送信される場合があります。信頼できるページだけを共有してください。",
  "The agent can inspect this site using your signed-in account. Page contents (including off-screen and embedded content) and shared errors may be sent to the AI service. Share only pages you trust.":
    "Agentはログイン中のアカウントでこのサイトを参照できます。ページの内容（表示範囲外や埋め込み内容を含む）や共有したエラーがAIサービスに送信される場合があります。信頼できるページだけを共有してください。",
  "The page is not ready.": "ページの準備ができていません。",
  "You can’t share this site.": "このサイトは共有できません。",
  "This tab is already shared.": "このタブは既に共有中です。",
  "Another tab in this worktree is already shared.":
    "このworktreeでは別のタブを共有中です。",
  "Error pages can’t be shared.": "エラーページは共有できません。",
  "Could not start sharing.": "共有を開始できませんでした。",
  "Could not confirm that sharing stopped.":
    "共有の停止を確認できませんでした。",
  "Sharing stopped. Check the page.":
    "共有を停止しました。ページを確認してください。",
  "Sharing stopped": "共有を停止しました",
  "{minutes}m left": "残り{minutes}分",
  Interacting: "操作中",
  "Page inspection": "画面確認",
  "Key input": "キー入力",
  Scroll: "スクロール",
  "Viewport width": "表示幅",
  Errors: "エラー",
  Screenshot: "スクリーンショット",
  "External editor": "外部エディター",
  "Default editor": "既定のエディター",
  "Automatic ({editor})": "自動（{editor}）",
  "Automatic (ask every time)": "自動（毎回確認）",
  "Open in External Editor…": "外部エディターで開く…",
  "Open in External Editor": "外部エディターで開く",
  "Open in {editor}": "{editor}で開く",
  "Open in {editor}…": "{editor}で開く…",
  "Open in Another Editor…": "別のエディターで開く…",
  "Set as Default": "既定値として設定",
  "Open Settings": "設定を開く",
  "No supported editors were found.": "対応するエディターが見つかりません。",
  "Could not load the list of editors.":
    "エディターの一覧を読み込めませんでした。",
  "{editor} was not found.": "{editor}が見つかりません。",
  "Could not start {editor}.": "{editor}を起動できませんでした。",
  "Could not open in {editor}.": "{editor}で開けませんでした。",
  "Unsaved changes in Files won’t appear in {editor}.":
    "Filesの未保存の変更は{editor}に反映されません。",
  "SSH destination (this device only)": "SSHの接続先（このデバイスのみ）",
  "This destination was used to install iori Host.":
    "iori Hostのインストールに使った接続先です。",
  "Save destination and open": "接続先を保存して開く",
  "{editor} requires the {extension} extension.":
    "{editor}には拡張機能「{extension}」が必要です。",
  "No editor with SSH support was found on this device. Install one of the following editors: {editors}.":
    "このデバイスでSSH接続に対応するエディターが見つかりませんでした。{editors}のいずれかをインストールしてください。",
  "Enter an alias from ~/.ssh/config, user@host, or user@host:port.":
    "~/.ssh/configの別名、user@host、user@host:portのいずれかを入力してください。",
  "Enter the destination without a password.":
    "パスワードを含めずに入力してください。",
  "For IPv6 or a nonstandard port, we recommend an alias from ~/.ssh/config.":
    "IPv6や標準以外のポートを使う場合は、~/.ssh/configの別名をおすすめします。",
  "Could not load the SSH destination.": "SSHの接続先を読み込めませんでした。",
  "Could not save the SSH destination. Try again.":
    "SSHの接続先を保存できませんでした。もう一度お試しください。",
  "The SSH destination was saved, but {editor} could not be started.":
    "SSHの接続先は保存しましたが、{editor}を起動できませんでした。",
  "Change SSH destination": "SSHの接続先を変更",
  "Change SSH destination…": "SSHの接続先を変更…",
  "The SSH destination for external editors will be removed. Other connection information and the Host’s device registrations, data, and programs will remain.":
    "外部エディター用のSSHの接続先を削除します。ほかの接続情報と、Host側のデバイス登録・データ・プログラムは残ります。",
  SSH: "SSH",
  Editor: "エディター",
  "files.Rename": "名前の変更",
  "Open files": "開いているファイル一覧",
  "Move…": "移動…",
  Move: "移動",
  "Move here": "ここに移動",
  "New name": "新しい名前",
  "File name": "ファイル名",
  "Folder name": "フォルダー名",
  "This deletes only this link. Its target is unaffected.":
    "このリンクのみを削除します。リンク先には影響しません。",
  "The file or folder was not found.":
    "ファイルまたはフォルダーが見つかりません。",
  "You do not have permission to complete this operation.":
    "この操作を行う権限がありません。",
  "This path cannot be used as an exclude pattern.":
    "このパスは除外パターンとして使用できません。",
  "Could not update the exclude patterns.":
    "除外パターンを更新できませんでした。",
  "You do not have permission to save this file.":
    "ファイルを保存する権限がありません。",
  "File not found.": "ファイルが見つかりません。",
  "Could not save.": "保存できませんでした。",
  "Reloading discards your unsaved changes. Overwriting discards the external changes.":
    "再読み込みすると未保存の変更が失われます。上書きすると外部の変更が失われます。",
  "This file is too large to edit.": "ファイルが大きすぎるため編集できません。",
  "This file contains invalid UTF-8.":
    "UTF-8として無効な文字が含まれています。",
  "This file contains a line too long to edit.":
    "長すぎる行があるため編集できません。",
  "Files opened through symbolic links cannot be edited.":
    "シンボリックリンクから開いたファイルは編集できません。",
  "Could not copy.": "コピーできませんでした。",
  "{count} line": "{count} 行",
  "{bytes} byte": "{bytes} バイト",
  "{total} item": "{total} 項目",
  "{total} items": "{total} 項目",
  "{directories} folder": "フォルダー {directories}",
  "{directories} folders": "フォルダー {directories}",
  "{files} file": "ファイル {files}",
  "{files} files": "ファイル {files}",
  "{total} ({directories}, {files})": "{total}（{directories}・{files}）",
  "{value1} unchanged line": "変更のない{value1}行",
  "{label} ({shortcut})": "{label}（{shortcut}）",
  "Could not search.": "検索できませんでした。",
  "Clear folder filter": "フォルダー指定を解除",
  "Type to search files": "検索語を入力してください。",
  "{count} result in {files} file": "{files}ファイルで{count}件一致",
  "{count} results in {files} file": "{files}ファイルで{count}件一致",
  "{count} results in {files} files": "{files}ファイルで{count}件一致",
  "Some content was skipped. Refine your search.":
    "検索されなかった内容があります。検索語を絞り込んでください。",
  "No files to display": "表示するファイルはありません",
  "No items to display": "表示する項目はありません",
  "Destination on {host}": "保存先（{host}）",
  "Canceling stops the entire upload, including files with different names.":
    "キャンセルすると、同名でないファイルを含め、今回のアップロードはすべて中止されます。",
  "Nothing was uploaded because the selection included a folder. Select files only.":
    "フォルダーが含まれていたため、アップロードしませんでした。ファイルだけを選んでください。",
  "Download started": "ダウンロードを開始しました",
  "Could not start the ZIP file download.":
    "ZIPファイルのダウンロードを開始できませんでした。",
  "Could not download the file.": "ダウンロードできませんでした。",
  "Saving the ZIP file": "ZIPファイルを保存中",
  "Saving cannot be canceled. Wait for the ZIP file to finish saving, then close this window.":
    "保存をキャンセルできません。ZIPファイルの保存が完了してから、このウィンドウを閉じてください。",
  "Could not restore this tab. Open Files again in iori.":
    "このタブを復元できませんでした。ioriでFilesを開き直してください。",
  "This Host is no longer in the Host list. Open iori to check your Hosts.":
    "このHostは一覧にありません。ioriでHostの一覧を確認してください。",
  "This workspace is no longer available on the Host. Reopen the folder in iori.":
    "このHostでワークスペースを利用できません。ioriでフォルダーを開き直してください。",
  "No upstream branch": "上流ブランチなし",
  "Push branch and set upstream": "リモートへpushして上流ブランチを設定",
  "Commit message…": "commitメッセージを入力…",
  "Commit message": "commitメッセージ",
  "Amend last commit": "直前のcommitを修正",
  "Amending a commit changes history.": "amendすると履歴が変わります。",
  "The last commit may already have been pushed.":
    "直前のcommitはpush済みの可能性があります。",
  "No staged changes": "ステージ済みの変更がありません",
  "Discard this hunk in {path}?": "{path}のこの変更箇所を破棄しますか？",
  "Delete untracked file {path}?": "未追跡ファイル「{path}」を削除しますか？",
  "Discard changes in {path}?": "{path}の変更を破棄しますか？",
  "This permanently deletes the untracked file and cannot be undone.":
    "未追跡ファイルは完全に削除され、元に戻せません。",
  "Discarded changes cannot be undone. Staged changes will be kept.":
    "破棄した変更は元に戻せません。ステージ済みの変更は残ります。",
  "Stage all changes in the repository": "リポジトリ全体の変更をステージ",
  "Unstage all changes in the repository":
    "リポジトリ全体の変更のステージを解除",
  "Staged {staged} · Unstaged {unstaged}":
    "ステージ済み {staged} · 未ステージ {unstaged}",
  "Commit details height": "commit詳細の高さ",
  "Could not stage changes.": "変更をステージできませんでした。",
  "Could not unstage changes.": "変更のステージを解除できませんでした。",
  "Could not discard changes.": "変更を破棄できませんでした。",
  "Could not delete the untracked file.":
    "未追跡ファイルを削除できませんでした。",
  "Could not commit.": "commitできませんでした。",
  "Could not fetch.": "fetchできませんでした。",
  "Could not pull.": "pullできませんでした。",
  "Could not push.": "pushできませんでした。",
  "Git operation failed.": "Gitの操作に失敗しました。",
  "Expected an untracked file.": "未追跡ファイルを選択してください。",
  "File is no longer untracked.":
    "このファイルはすでに未追跡ファイルではありません。",
  "Hunk is no longer available.": "この変更箇所はすでにありません。",
  "Diff has changed. Reload and try again.":
    "差分が変わりました。再読み込みして、もう一度お試しください。",
  "Switch to a branch before pushing.":
    "ブランチに切り替えてからpushしてください。",
  "The Git push destination must be a branch.":
    "Gitのpush先にはブランチを指定してください。",
  "Configure a push remote for this branch.":
    "このブランチのpush先のリモートを設定してください。",
  "No staged changes to commit.": "commitするステージ済みの変更がありません。",
  "Split diff width": "左右の差分の幅",
  "Write a comment…": "コメントを入力…",
  Comment: "コメント",
  Clear: "クリア",
  "{value1} comment": "{value1}件のコメント",
  Modified: "変更",
  Deleted: "削除",
  Renamed: "名前の変更",
  "git.Copied": "コピー",
  "Type changed": "種類の変更",
  Conflict: "競合",
  "Cancel {name}?": "{name}をキャンセルしますか？",
  "Cancel this workflow?": "このワークフローをキャンセルしますか？",
  "This requests cancellation of the workflow. Some jobs may continue running.":
    "ワークフローのキャンセルを要求します。一部のジョブは続行する場合があります。",
  "Keep running": "実行を続ける",
  "Could not read the CI.": "CIを読み込めませんでした。",
  "Could not read the log.": "ログを読み込めませんでした。",
  "Could not read the earlier log.": "前のログを読み込めませんでした。",
  "Could not rerun the workflow.": "ワークフローを再実行できませんでした。",
  "Could not rerun the failed jobs.":
    "失敗したジョブを再実行できませんでした。",
  "Could not request cancellation of the workflow.":
    "ワークフローのキャンセルを要求できませんでした。",
  "The token does not have write permission.":
    "トークンに書き込み権限がありません。",
  "{site} has reached its API rate limit. Try again after {time}.":
    "{site}のAPIの利用回数が上限に達しました。{time}以降にもう一度お試しください。",
  "Open PR": "PRを開く",
  "CI failed ({count}/{total})": "CI失敗（{count}/{total}）",
  "CI running ({count}/{total})": "CI実行中（{count}/{total}）",
  "CI passed ({count}/{total})": "CI成功（{count}/{total}）",
  "CI ({total})": "CI（{total}件）",
  "Steps height": "Stepsの高さ",
  "No matches in the loaded log": "読み込んだログに一致なし",
  "No target CLI or Terminal is available.":
    "送信先のCLIまたはTerminalがありません。",
  "Select destination": "送信先を選択",
  "Could not read the Issues.": "Issueを読み込めませんでした。",
  "Could not read this Issue.": "このIssueを読み込めませんでした。",
  "No open Issues match the selected labels.":
    "選択したラベルに一致するOpenのIssueはありません。",
  "No closed Issues match the selected labels.":
    "選択したラベルに一致するClosedのIssueはありません。",
  "Clear label filters": "ラベルの絞り込みを解除",
  "This image cannot be displayed.": "この画像は表示できません。",
  "Could not load the image.": "画像を読み込めませんでした。",
  "List width": "一覧の幅",
  "Create new PR": "新しいPRを作成",
  Reviewers: "レビュアー",
  Overview: "概要",
  "pr.Files": "変更ファイル",
  Comments: "コメント",
  "View CI": "CIを表示",
  "No description provided.": "説明はありません。",
  "No changed files.": "変更ファイルはありません。",
  "No comments yet.": "コメントはありません。",
  "Send all comments to Agent": "すべてのコメントをAgentへ送信",
  "Send to Agent": "Agentへ送信",
  "{count} reply": "{count}件の返信",
  "{count} replies": "{count}件の返信",
  "Send thread to Agent": "スレッドをAgentへ送信",
  "Enter a title.": "題名を入力してください。",
  "Enter a positive integer for the Issue number.":
    "閉じるIssue番号には正の整数を入力してください。",
  "Could not create the PR.": "PRを作成できませんでした。",
  "Create PR": "PRを作成",
  Title: "題名",
  "Enter PR title": "PRの題名を入力",
  "Select base branch": "ベースブランチを選択",
  "Describe your changes (optional)": "変更内容の説明を入力（任意）",
  "Issue number to close (optional)": "閉じるIssue番号（任意）",
  "Appends Closes #{number} to the description. Merging the PR may close the Issue.":
    "本文の末尾に Closes #{number} を追加します。マージ時にIssueが閉じる場合があります。",
  "Create as Draft": "Draftとして作成",
  "Push and create PR": "pushしてPRを作成",
  "Branch pushed. An existing PR was found.":
    "ブランチをpushしました。既存のPRが見つかりました。",
  "PR created.": "PRを作成しました。",
  "Back to PR": "PR詳細へ戻る",
  "Cannot create a PR from the default branch.":
    "既定のブランチからはPRを作成できません。",
  "Switch to another branch to create a PR.":
    "別のブランチへ切り替えてから作成してください。",
  "This branch has no valid push destination.":
    "このブランチに有効なpush先がありません。",
  "Check the remote and branch configured for push.":
    "push先のリモートとブランチの設定を確認してください。",
  "Cannot create a PR from a detached HEAD.":
    "detached HEADの状態ではPRを作成できません。",
  "Check out a branch first.": "ブランチをチェックアウトしてください。",
  "PR creation is not supported for this repository's Forge.":
    "このリポジトリのForgeではPRを作成できません。",
  "Cannot create a PR for this branch.": "このブランチではPRを作成できません。",
  "Could not read the PR.": "PRを読み込めませんでした。",
  "No PR information.": "PRの情報はありません。",
  "This branch has no push remote. Configure its Git push remote, then try again.":
    "このブランチのpush先のリモートを設定して、もう一度お試しください。",
  "The Git push destination must be a valid branch. Check this branch's push mapping, then try again.":
    "Gitのpush先には有効なブランチを指定してください。このブランチのpush先の設定を確認して、もう一度お試しください。",
  "This worktree has a detached HEAD. Switch to a branch before creating a Pull request.":
    "このworktreeはdetached HEADの状態です。ブランチに切り替えてからPRを作成してください。",
  "The base branch must be a valid branch name.":
    "有効なベースブランチ名を指定してください。",
  "Choose a base branch different from the work branch.":
    "作業中のブランチと異なるベースブランチを選択してください。",
  "Cannot create a Pull request from the default branch ({branch}). Switch to a work branch, then try again.":
    "既定のブランチ（{branch}）からはPRを作成できません。作業用のブランチに切り替えて、もう一度お試しください。",
  "Git push failed.": "Gitのpushに失敗しました。",
  "Git push failed. Check this Host's Git authentication and push remote, then try again.":
    "Gitのpushに失敗しました。このHostのGit認証とpush先のリモートを確認して、もう一度お試しください。",
  // eslint-disable-next-line iori/no-unknown-display -- The Host reports this exact error when a Forge operation fails.
  "Forge unavailable": "Forgeを利用できません。",
  "Could not create the Pull request. Check the push remote and Forge access.":
    "PRを作成できませんでした。push先のリモートとForgeへのアクセス権限を確認してください。",
  "No description or comments.": "本文とコメントはありません。",
  "The GitHub account on this Host does not have write permission.":
    "このHostのGitHubアカウントには書き込み権限がありません。",
  "The token does not have read permission.":
    "トークンに読み取り権限がありません。",
  Properties: "プロパティ",
  "Show properties": "プロパティを表示",
  "Symbolic link": "シンボリックリンク",
  Binary: "バイナリ",
  "Unsupported format": "未対応の形式",
  Size: "サイズ",
  "{formatted} ({bytes} bytes)": "{formatted}（{bytes} バイト）",
  "{bytes} bytes": "{bytes} バイト",
  Items: "項目",
  Dimensions: "大きさ",
  "MIME type": "MIMEタイプ",
  Lines: "行数",
  "{count} lines": "{count} 行",
  "Ln {line}, Col {column}": "行 {line}、列 {column}",
  Encoding: "エンコード",
  Mixed: "混在",
  Language: "言語",
  "Link target": "リンク先",
  "Outside open folder": "開いたフォルダーの外",
  "Broken link": "リンク切れ",
  "Date modified": "更新日時",
  "Date created": "作成日時",
  "files.End of line": "改行コード",
  "files.Permissions": "権限",
  Executable: "実行可能",
  "files.Read-only": "読み取り専用",
  Location: "場所",
  "Relative path": "相対パス",
  Sort: "並べ替え",
  "Sort by name": "名前順",
  "Sort by date modified": "更新日時順",
  "Contains modified files": "変更されたファイルを含む",
  "Could not load properties.": "プロパティを読み込めませんでした。",
  "Open folder in file tree: {name}":
    "ファイルツリーでフォルダーを表示: {name}",
  "approval.allow": "許可",
  Deny: "拒否",
  Allowed: "許可しました",
  Denied: "拒否しました",
  "Show all ({N} more lines)": "すべて表示（あと{N}行）",
  "Could not send. Check the connection and try again.":
    "送信できませんでした。接続を確認して、もう一度お試しください。",
  "There are no open Issues.": "OpenのIssueはありません。",
  "There are no closed Issues.": "ClosedのIssueはありません。",
  Staged: "ステージ済み",
  Unstaged: "未ステージ",
  Untracked: "未追跡",
  Conflicts: "競合",
  "This path is not a folder.": "このパスはフォルダーではありません。",
  "Choose a file to read.": "ファイルを選択してください。",
  "This folder is not in a Git repository.":
    "このフォルダーはGitリポジトリに含まれていません。",
  "Git could not read this repository.":
    "Gitでこのリポジトリを読み込めませんでした。",
  "Permission to read this was denied.": "読み取る権限がありません。",
  "Upload files…": "ファイルをアップロード…",
  "Filter by file name": "ファイル名で絞り込む",
  "Clear filter": "絞り込みを解除",
  "Download…": "ダウンロード…",
  "Download as ZIP…": "ZIPとしてダウンロード…",
  "Creating ZIP file": "ZIPファイルを作成中",
  Downloading: "ダウンロード中",
  "{count} excluded": "{count}件を除外",
  "Not enough free space on the Host.": "Hostの空き領域が不足しています。",
  "Not enough free space at the destination.":
    "保存先の空き領域が不足しています。",
  "Not enough free space for temporary files on this device.":
    "このデバイスに一時ファイルを保存するための空き領域が不足しています。",
  "You do not have permission to save to this location.":
    "この場所に保存する権限がありません。",
  "The ZIP file is no longer available on the Host.":
    "Hostに作成したZIPファイルが見つかりません。",
  "Could not create the ZIP file.": "ZIPファイルを作成できませんでした。",
  "Could not download the ZIP file.":
    "ZIPファイルをダウンロードできませんでした。",
  "Could not save the ZIP file.": "ZIPファイルを保存できませんでした。",
  "broken link": "リンク切れ",
  outside: "フォルダーの外",
  "Replace files": "ファイルを置き換えますか？",
  "Files with the same names already exist.": "同じ名前のファイルがあります。",
  Replace: "置き換える",
  "File not found": "ファイルが見つかりません",
  "File history": "ファイル履歴",
  Path: "パス",
  "Large documents are shown as source": "大きいファイルはソースで表示します",
  "Show rendered": "プレビューを表示",
  "Show source": "ソースを表示",
  "Wrap lines": "折り返す",
  Find: "検索",
  "Find (Ctrl+F)": "検索（Ctrl+F）",
  "Choose a file from the file tree":
    "ファイルツリーからファイルを選んでください",
  Reload: "再読み込み",
  "This file is empty": "空のファイルです",
  "This link points outside the open folder.":
    "このリンクは開いたフォルダーの外を指しています。",
  "This link's target no longer exists.": "リンク先が見つかりません。",
  "This is a folder": "フォルダーです",
  "This file cannot be shown as text": "テキストとして表示できないファイルです",
  "This format cannot be displayed": "この形式は表示できません",
  File: "ファイル",
  "Could not save the reading position.":
    "スクロール位置を保存できませんでした。",
  "Back to list": "一覧へ戻る",
  "Back to changes": "変更に戻る",
  "Back to history": "履歴に戻る",
  "Back to Issues": "Issuesに戻る",
  "Back to CI": "CIに戻る",
  "Hide list": "一覧を非表示",
  "Show list": "一覧を表示",
  "Back to file tree": "ファイルツリーへ戻る",
  "Hide file tree": "ファイルツリーを非表示",
  "Show file tree": "ファイルツリーを表示",
  "Close Others": "その他を閉じる",
  "Close to the Right": "右側を閉じる",
  "Close to the Left": "左側を閉じる",
  "Close All": "すべて閉じる",
  "Close {value1}": "{value1}を閉じる",
  "No matches": "一致なし",
  "Could not open the link.": "リンクを開けませんでした。",
  "This path is outside the open folder.":
    "このパスは開いたフォルダーの外にあります。",
  "A folder or link with the same name already exists.":
    "同じ名前のフォルダーまたはリンクがあります。",
  "You do not have permission to write to this folder.":
    "フォルダーに書き込む権限がありません。",
  "Could not upload the file.": "アップロードできませんでした。",
  "Zoom out": "縮小",
  "Zoom in": "拡大",
  "100%": "等倍",
  "Fit image": "全体を表示",
  "Open in browser": "ブラウザで開く",
  "Other results": "その他の結果",
  "Wrap long lines": "長い行を折り返す",
  "Open this job in browser": "このジョブをブラウザで開く",
  "This job did not run.": "このジョブは実行されませんでした。",
  "This job has not started yet.": "このジョブはまだ開始されていません。",
  "This branch has no push destination. Push it to see its commit's CI.":
    "このブランチにはpush先がありません。CIを表示するには、ブランチをpushしてください。",
  "There is no CI for this commit.": "このcommitのCIはありません。",
  "Copy path": "パスをコピー",
  "Copy path with line": "行番号付きのパスをコピー",
  "That did not work. Select it again.":
    "操作できませんでした。もう一度お試しください。",
  "GitHub returns a job's log only after the job is done.":
    "ジョブが完了するまで、ログは表示されません。",
  "There is no log yet.": "ログはまだありません。",
  "Job log": "ジョブのログ",
  Parent: "親",
  "Root commit (no parent)": "最初のcommit（親なし）",
  "Compare with parent": "親と比較",
  "Parent to compare": "比較する親",
  "Choose a parent": "親を選ぶ",
  "Parent {value1}": "親{value1}",
  "Choose a parent to see the changes.": "比較する親を選んでください。",
  "Changed files": "変更されたファイル",
  "Files in the commit": "commit内のファイル",
  "There is no Git repository in this folder.":
    "このフォルダーにはGitリポジトリがありません。",
  "There are no changes.": "変更はありません。",
  Changes: "変更",
  Unreadable: "読み取れません",
  "Clear the file filter": "ファイルの絞り込みを解除",
  "There is no history.": "履歴はありません。",
  "Commit history": "commitの履歴",
  "No upstream": "upstreamなし",
  "no upstream": "upstreamなし",
  "Conflict stage": "競合の段階",
  Base: "ベース",
  Ours: "現在の変更",
  Theirs: "入力側の変更",
  "Git does not track this file yet; all of it shows as added.":
    "Gitがまだ追跡していないファイルです。全体が追加として表示されます。",
  "Select a change to see its diff": "一覧から変更を選んでください",
  "Back to the commit": "commitに戻る",
  "Select a commit to see its details": "一覧からcommitを選んでください",
  "Could not read this.": "読み込めませんでした。",
  "Wrapped to the top": "先頭に戻って検索しました",
  "Wrapped to the end": "末尾に戻って検索しました",
  "Copy selected lines": "選択行をコピー",
  "Go to line": "行へ移動",
  "{value1} unchanged lines": "変更のない{value1}行",
  "Binary file: there is no line diff.":
    "バイナリのため、行の差分はありません。",
  "This is a folder (such as a nested repository); there is no line diff.":
    "フォルダーです（入れ子のリポジトリなど）。行の差分はありません。",
  "This file was added.": "新しく追加されたファイルです。",
  "This file was deleted.": "削除されたファイルです。",
  "Mode changed: {value1} → {value2}": "モードの変更: {value1} → {value2}",
  "There are no content changes.": "内容の差分はありません。",
  "Find in diff": "差分を検索",
  "Find in diff (Ctrl+F)": "差分を検索（Ctrl+F）",
  "Previous match (Shift+Enter)": "前の一致項目（Shift+Enter）",
  "Next match (Enter)": "次の一致項目（Enter）",
  "Line (1–{value1})": "行番号（1–{value1}）",
  "Issue state": "Issueの状態",
  Labels: "ラベル",
  "There are no labels.": "ラベルはありません。",
  "Could not load labels.": "ラベルを読み込めませんでした。",
  "Could not prepare the iori Host update. Try again.":
    "iori Hostの更新を準備できませんでした。もう一度お試しください。",
  "This repository does not use Issues.":
    "このリポジトリではIssueを使っていません。",
  "Clear filters": "絞り込みを解除",
  "updated {value1}": "{value1}に更新",
  "{value1} comments": "{value1}件のコメント",
  "Select an Issue to read it": "Issueを選択してください",
  "{author} opened on {date}": "{author}が{date}に作成",
  "Opened on {value1}": "{value1}に作成",
  "Start with this Issue": "このIssueで開始",
  Assignees: "担当者",
  "This Issue was not found.": "このIssueは見つかりません。",
  Before: "変更前",
  After: "変更後",
  "Open image": "画像を開く",
  "Open before": "変更前を開く",
  "Open after": "変更後を開く",
  "Usage display": "利用枠の表示",
  Remaining: "残量",
  Used: "使用量",

  "Could not check the iori Host version. Try updating from Version in settings.":
    "iori Hostのバージョンを確認できませんでした。設定の「バージョン」から更新をお試しください。",
  "This team has no orchestrator CLI. Edit the team and choose one.":
    "このTeamにはOrchestratorのCLIが設定されていません。Teamを編集してOrchestratorのCLIを選んでください。",
  "New worktree layout": "新しいworktreeの配置",
  "Opens with the default layout.": "既定の配置で開きます。",
  "Opens with your saved layout.": "保存した配置で開きます。",
  "Save current layout": "今の配置を保存",
  "Reset to default": "既定に戻す",
  "Open a worktree, then save.": "worktreeを開いた状態で保存してください。",
  "Use this layout for new worktrees": "この配置を新しいworktreeの既定にする",
  "Saved for new worktrees.": "配置を新しいworktreeの既定にしました。",
  "Could not save the layout. Try again.":
    "配置を保存できませんでした。もう一度お試しください。",
  "Reset to the default layout.": "既定の配置に戻しました。",

  "The SSH connection to {host} was lost, so the uninstall result could not be checked.":
    "{host}とのSSH接続が切断されたため、アンインストールの結果を確認できませんでした。",
  "Restart your PC, then delete this folder.":
    "PCを再起動してから、このフォルダーを削除してください。",
  "The uninstall result was saved, but its receipt file could not be deleted.":
    "アンインストールの結果を保存しましたが、結果のファイルを削除できませんでした。",
  "Could not remove iori entries from CLI settings.":
    "CLIの設定からioriの項目を削除できませんでした。",
  "Could not remove the automatic startup registration.":
    "自動起動の登録を解除できませんでした。",
  "Could not stop iori Host.": "iori Hostを停止できませんでした。",
  "Could not prepare the uninstall.":
    "アンインストールの準備ができませんでした。",
  "Stopped Terminals and agents": "TerminalとAgentを停止しました",
  "Deleting Forgejo and Gitea tokens": "Forgejo・Giteaのトークンを削除中",
  "Deleted Forgejo and Gitea tokens": "Forgejo・Giteaのトークンを削除しました",
  "Deleted the iori Host program": "iori Hostのプログラムを削除しました",
  "Deleted iori Host saved data": "iori Hostの保存データを削除しました",
  "Checked the uninstall result": "アンインストールの結果を確認しました",

  "Could not sign in to {host}. Retry.":
    "{host}にログインできませんでした。もう一度お試しください。",
  "Could not connect to {host} over SSH. Check that an SSH server is running on {host}, then retry.":
    "{host}にSSHで接続できませんでした。{host}でSSHサーバーが起動しているか確認してから、もう一度お試しください。",
  "{host} did not respond. Check the network, then retry.":
    "{host}から応答がありませんでした。ネットワークを確認してから、もう一度お試しください。",
  "This is the first connection to {host}. Check that the displayed key fingerprint matches the one for {host}.":
    "{host}に初めて接続します。表示された鍵のフィンガープリントが{host}のものと一致するか確認してください。",
  "iori Host will stop when you log out of {host}. To keep it running after logout, run this command with administrator privileges as the user running iori Host.":
    "{host}からログアウトすると、iori Hostが停止します。ログアウト後も停止しないようにするには、iori Hostを実行しているユーザーで、次のコマンドを管理者権限で実行してください。",
  "SSH output": "SSHの出力",
  Progress: "進行状況",
  Log: "ログ",
  "Download on {host}": "{host}でダウンロード",
  "Extract files": "ファイルを展開",
  "Start iori Host": "iori Hostを起動",
  "Register this device": "このデバイスを登録",
  "Add firewall permission": "ファイアウォールの許可を追加",
  "Enter host, user@host, or ssh://user@host:port.":
    "host、user@host、ssh://user@host:portのいずれかの形式で入力してください。",
  "This name appears in the iori Host device list.":
    "iori Hostのデバイスの一覧に表示される名前です。",
  "Example: user@192.168.1.24": "例: user@192.168.1.24",
  "Choose from the list": "一覧から選ぶ",
  "Use this SSH destination": "この接続先を使う",
  "Hosts in {path}": "{path}のHost",
  "No destinations match “{query}”.":
    "「{query}」に一致する接続先はありません。",
  "Could not sign in to {user}@{host}. Check the password and enter it again.":
    "{user}@{host}にログインできませんでした。パスワードを確認して、もう一度入力してください。",
  "Choose a destination": "接続先を選んでください",
  "Enter a destination": "接続先を入力してください",
  "Register this device with iori Host.":
    "このデバイスをiori Hostに登録します。",
  "Install iori Host and register this device.":
    "iori Hostをインストールして、このデバイスを登録します。",
  "Windows will ask for administrator approval once during installation.":
    "インストール中に、「ユーザー アカウント制御」の確認画面が1回表示されます。",
  "Only this PC can use it.": "この PCからだけ使えます。",
  "Enter a name for this device": "このデバイスの名前を入力してください",
  "There are no Hosts in {path}. Select “Enter manually…” to enter a destination.":
    "{path}にHostがありません。「手動で指定する…」から接続先を入力してください。",
  "OpenSSH Client was not found. Add “OpenSSH Client” in Windows Settings → Optional features, then retry.":
    "OpenSSH クライアントが見つかりません。Windowsの設定の「オプション機能」で「OpenSSH クライアント」を追加してから、もう一度お試しください。",
  "Open Windows Settings": "Windowsの設定を開く",
  "OpenSSH client was not found. Install the OpenSSH client (openssh-client), then retry.":
    "OpenSSHクライアントが見つかりません。OpenSSHクライアント（openssh-client）をインストールしてから、もう一度お試しください。",
  "Could not connect to {host} ({address}) over SSH. Check that an SSH server is running on {host}, then retry.":
    "{host}（{address}）にSSHで接続できませんでした。{host}でSSHサーバーが起動しているか確認してから、もう一度お試しください。",
  "Could not find the address of {host}. Check the destination name, then retry.":
    "{host}のアドレスが見つかりませんでした。接続先の名前を確認してから、もう一度お試しください。",
  "{host} ({address}) did not respond. Check the network, then retry.":
    "{host}（{address}）から応答がありませんでした。ネットワークを確認してから、もう一度お試しください。",
  "Do not connect": "接続しない",
  "This is the first connection to {host} ({address}). Check that the displayed key fingerprint matches the one for {host}.":
    "{host}（{address}）に初めて接続します。表示された鍵のフィンガープリントが{host}のものと一致するか確認してください。",
  "The host key for {host} has changed since the last connection, so the connection was refused. Check why it changed, then remove the old host key with this command and retry.":
    "{host}のホストキーが前回の接続から変わっているため、接続しませんでした。変わった理由を確認し、次のコマンドで古いホストキーを削除してから、もう一度お試しください。",
  "Touch your security key.": "セキュリティキーにタッチしてください。",
  "{user}@{host} password": "{user}@{host}のパスワード",
  "Could not sign in to {user}@{host}. Retry.":
    "{user}@{host}にログインできませんでした。もう一度お試しください。",
  "Installation cancelled.": "インストールをキャンセルしました。",
  "During installation, incoming connections for iori Host will be allowed in Windows Firewall.":
    "インストール中に、Windows ファイアウォールでiori Hostの受信接続を許可します。",
  "{user} on {host} is not an administrator, so installation over SSH is not available. Open iori Client on {host} and install iori Host using “This PC” in “Set up iori Host”. Windows will ask for an administrator password once during installation. Then, in iori Client on {host}, select Devices → Invite a new device, and read the invitation using “Connect with an invitation” on this device.":
    "{host}の{user}は管理者ではないため、SSHではインストールできません。{host}でiori Clientを開き、「iori Hostをセットアップする」の「この PC」でiori Hostをインストールしてください。インストール中に、Windowsの管理者のパスワードが1回求められます。その後、{host}のiori Clientの「デバイス」→「新しいデバイスを招待する」で表示した招待を、このデバイスの「招待で接続する」で読み取ってください。",
  "Choose another destination": "ほかの接続先を選んでください",
  "Installed iori Host on {host} and registered this device.":
    "{host}にiori Hostをインストールし、このデバイスを登録しました。",
  "iori Host will stop when {user} logs out of {host}. To keep it running after logout, run this command with administrator privileges.":
    "{user}が{host}からログアウトすると、iori Hostが停止します。ログアウト後も停止しないようにするには、次のコマンドを管理者権限で実行してください。",
  "Installed iori Host on {host}. Sign in to {host} as {user}, then select “Register with this iori Host”. To register later, sign in to {host}, then select {host} in “Set up iori Host”.":
    "{host}にiori Hostをインストールしました。{host}に{user}でサインインしてから、「このiori Hostに登録する」を押してください。後で登録するときは、{host}にサインインした後に「iori Hostをセットアップする」で{host}を選んでください。",
  "iori Host has not started on {host} yet. Sign in to {host} as {user}, then select “Register with this iori Host” again.":
    "{host}でiori Hostがまだ起動していません。{host}に{user}でサインインしてから、もう一度「このiori Hostに登録する」を押してください。",
  "Could not extract iori Host on {host}. Retry.":
    "{host}でiori Hostを展開できませんでした。もう一度お試しください。",
  "Neither curl nor wget is installed on {host}. Install one of them, then retry.":
    "{host}にcurlとwgetのどちらもインストールされていません。どちらかをインストールしてから、もう一度お試しください。",
  "Installed iori Host on {host}, but this device cannot connect. Check that incoming connections are allowed by the firewall between this device and {host}, then retry. To retry later, check the firewall, then select {host} in “Set up iori Host”.":
    "{host}にiori Hostをインストールしましたが、このデバイスから接続できません。{host}との間のファイアウォールで受信が許可されているか確認してから、もう一度お試しください。後で再接続する場合は、ファイアウォールを確認してから「iori Hostをセットアップする」で{host}を選んでください。",
  "Addresses tried (UDP): {addresses}": "試したアドレス（UDP）: {addresses}",
  "iori Host on {host} is version {version}, so this device cannot be registered. It will be updated to {clientVersion} before registration.":
    "{host}のiori Hostはバージョン{version}のため、このデバイスを登録できません。{clientVersion}に更新してから登録します。",
  "Update iori Host and register": "iori Hostを更新して登録する",
  "Updating and registration will continue after closing":
    "閉じても更新と登録は続きます。",
  "Could not update iori Host on {host}, so this device could not be registered.":
    "{host}のiori Hostを更新できなかったため、このデバイスを登録できませんでした。",
  "Could not extract iori Host on {host}. Check the state of iori Host on {host}, then retry.":
    "{host}でiori Hostを展開できませんでした。{host}でiori Hostの状態を確認してから、もう一度お試しください。",
  "iori Host {version} is already installed on {host}. This device will be registered with it.":
    "{host}には既にiori Host {version}がインストールされています。このデバイスをこのiori Hostに登録します。",
  "After registration, select “Update iori Host” in Settings to update to the latest version.":
    "登録後、設定の「iori Hostを更新」から最新バージョンに更新してください。",
  "Registered this device with iori Host on {host}.":
    "{host}のiori Hostにこのデバイスを登録しました。",
  "{host} ({platform}) · This device: {device}":
    "{host}（{platform}） · このデバイス: {device}",
  "{host} · This device: {device}": "{host} · このデバイス: {device}",
  "Remove iori settings": "ioriの設定を削除",
  "Stop work": "作業を停止",
  "Delete iori Host": "iori Hostのプログラムを削除",
  "Check the result": "結果を確認",
  "Removed iori entries from CLI settings":
    "CLIの設定からioriの項目を削除しました",
  "Removed automatic startup registration": "自動起動の登録を解除しました",
  "Stopped Terminals and agents ({count})":
    "TerminalとAgentを停止しました（{count}件）",
  "Stopped iori Host": "iori Hostを停止しました",
  "Checking the removal result": "アンインストールの結果を確認中",
  "Restart iori Host on {host}.": "{host}のiori Hostを再起動します。",
  "Uninstall iori Host from a PC using iori.":
    "PCのioriからアンインストールしてください。",
  "Remove the iori Host program and automatic startup registration from {host}.":
    "{host}からiori Hostのプログラムを削除し、自動起動の登録を解除します。",
  "Uninstall iori Host on {host}?":
    "{host}のiori Hostをアンインストールしますか？",
  "All devices using this Host will no longer be able to connect.":
    "このHostを使っているすべてのデバイスから接続できなくなります。",
  "The iori Host program and automatic startup registration will be removed, along with entries added by iori to CLI settings. Development files and CLI conversations, settings, and sign-ins will remain.":
    "iori Hostのプログラムを削除し、自動起動の登録を解除します。CLIの設定からioriが追加した項目を削除します。開発ファイルと、CLIの会話・設定・ログイン情報は残ります。",
  "Device registrations, work records, snippets, and Forgejo and Gitea tokens will be deleted. They will remain if this is not selected.":
    "デバイスの登録・作業記録・スニペット・Forgejo・Giteaのトークンを削除します。選択しない場合は残ります。",
  "No work will be interrupted.": "中断される作業はありません。",
  "Could not load work that will be interrupted. Retry.":
    "中断される作業を読み込めませんでした。もう一度お試しください。",
  "When uninstalling without SSH, you will not see whether iori Host has been completely removed.":
    "SSHを使わずにアンインストールした場合、iori Hostの削除が完了したかどうかは表示されません。",
  "Uninstall without SSH": "SSHを使わずにアンインストールする",
  "Uninstalling will continue after closing":
    "閉じてもアンインストールは続きます。",
  "The SSH connection to {host} was lost during uninstall, so the result could not be checked. Retry.":
    "アンインストール中に{host}とのSSH接続が切断されたため、結果を確認できませんでした。もう一度お試しください。",
  "Started uninstalling iori Host on {host}.":
    "{host}のiori Hostのアンインストールを開始しました。",
  "Uninstalled iori Host on {host}.":
    "{host}のiori Hostをアンインストールしました。",
  "Deleted iori Host and its saved data on {host}.":
    "{host}のiori Hostをアンインストールし、保存データを削除しました。",
  "Uninstalled iori Host on {host}. Some items need your attention.":
    "{host}のiori Hostをアンインストールしました。確認が必要な項目があります。",
  "SSH authentication is required to continue uninstalling iori Host on {host}.":
    "{host}のiori Hostのアンインストールを続けるには、SSHの認証が必要です。",
  "Could not uninstall iori Host on {host}.":
    "{host}のiori Hostをアンインストールできませんでした。",
  "Could not delete the tokens for these sites. Revoke each token on its site, then delete it from Credential Manager.":
    "次のサイトのトークンを削除できませんでした。各サイトでトークンを無効にしてから、資格情報マネージャーから削除してください。",
  "Could not delete the tokens for these sites. Revoke each token on its site, then delete it from the keyring.":
    "次のサイトのトークンを削除できませんでした。各サイトでトークンを無効にしてから、キーリングから削除してください。",
  "Could not delete the tokens for these sites. Revoke each token on its site, then delete it from Credential Manager or the keyring.":
    "次のサイトのトークンを削除できませんでした。各サイトでトークンを無効にしてから、資格情報マネージャーやキーリングから削除してください。",
  "Could not delete some iori Host files.":
    "iori Hostのファイルの一部を削除できませんでした。",
  "Remaining folders:": "残ったフォルダー:",
  "Restart {host}, then delete this folder on {host}.":
    "{host}を再起動してから、{host}でこのフォルダーを削除してください。",
  "Could not stop Terminals and agents.":
    "TerminalとAgentを停止できませんでした。",
  "Could not uninstall iori Host.":
    "iori Hostをアンインストールできませんでした。",
  "The iori entries could not be removed from CLI settings. You do not have permission to change the settings file.":
    "CLIの設定からioriの項目を削除できませんでした。設定ファイルを変更する権限がありません。",
  "iori Host was restored to its state before uninstall and can still be used.":
    "iori Hostはアンインストール前の状態に戻り、そのまま使えます。",
  "iori Host is running, but will not start automatically after {host} restarts.":
    "iori Hostは実行中ですが、{host}の再起動後は自動で起動しません。",
  "iori Host uninstallation": "iori Hostのアンインストール",
  Status: "状態",
  "Enter a Relay URL to use an access token.":
    "アクセストークンを使うには、RelayのURLを入力してください。",
  "Commits made by a rebase in progress will be lost":
    "rebaseの途中で作ったcommitは失われます",
  "Original commits stay on {branch}": "元のcommitは{branch}に残ります",
  "Relay URL": "RelayのURL",
  "Relay access token (only if required)":
    "Relayのアクセストークン（必要な場合のみ）",
  "Use a Relay you provide to connect outside your LAN or VPN. Clear the URL to use direct connections only.":
    "LANやVPNの外から接続するときに、自分で用意したRelayを使います。直接接続だけを使う場合は、URLを空にしてください。",
  "Connection: Relay": "接続の経路: Relay",
  "Connection: Direct": "接続の経路: 直接",
  "Could not save Relay settings. Check the URL and token, then save again.":
    "Relayの設定を保存できませんでした。URLとトークンを確認してから、もう一度お試しください。",
  "Changes to these settings have not been saved.":
    "この設定の変更は保存されていません。",
  "Could not change the automation. Retry.":
    "有効・無効を切り替えられませんでした。もう一度お試しください。",
  Workspace: "ワークスペース",
  "Workspace settings…": "ワークスペースの設定…",
  "No workspaces are open on this Host.":
    "このHostで開いているワークスペースはありません。",
  "This workspace is not a Git repository, so there are no Git settings.":
    "このワークスペースはGitリポジトリではないため、Gitの設定はありません。",
  "Could not verify": "確認できません",
  "Checking website…": "Webサイトを確認中",
  "Website URL": "WebサイトのURL",
  "Remotes and websites": "リモートとWebサイト",
  "GitHub account": "GitHubのアカウント",
  Automatic: "自動",
  "Automatic ({account})": "自動（{account}）",
  "Active account": "アクティブなアカウント",
  "gh was not found.": "ghが見つかりません。",
  Integrations: "連携",
  "Web Preview": "Webプレビュー",
  "Open in Web Preview": "Webプレビューで開く",
  "This Host uses its gh login.": "このHostのghのログイン情報を使います。",
  "Register a token for each site to also read private repositories and Issues.":
    "非公開のリポジトリとIssueを表示するには、サイトごとにトークンを登録してください。",
  "No sites yet.": "サイトはまだありません。",
  "Cannot connect ({time})": "接続できません（{time}）",
  "The site does not accept the token": "トークンが無効です",
  "The token does not have the {scope} permission":
    "トークンに{scope}の権限がありません",
  "The token does not have enough permissions":
    "トークンの権限が不足しています",
  "This Host's gh is not signed in to GitHub. Run gh auth login in a Terminal on this Host.":
    "このHostのghはGitHubにログインしていません。このHostのTerminalでgh auth loginを実行してください。",
  "No token is registered for {site}.":
    "{site}のトークンが登録されていません。",
  "{site} does not accept the token.": "{site}のトークンが無効です。",
  "GitHub does not accept this Host's gh sign-in.":
    "このHostのghのGitHubへのログインが無効です。",
  "No GitHub account on this Host can read this repository.":
    "このリポジトリにアクセスできるGitHubアカウントが、このHostにありません。",
  "The token does not have the {scope} permission.":
    "トークンに{scope}の権限がありません。",
  "The repository {repository} was not found.":
    "リポジトリ{repository}が見つかりません。",
  "The repository was not found.": "リポジトリが見つかりません。",
  "Cannot connect to {site}.": "{site}に接続できません。",
  "{site} has reached its API rate limit.":
    "{site}のAPIの利用回数の上限に達しました。",
  "Open Integrations": "連携を開く",
  "Open workspace settings": "ワークスペースの設定を開く",
  "Registered as {account}": "{account}として登録済み",
  Registered: "登録済み",
  "Not registered · reading public repositories only":
    "未登録 · 公開のリポジトリだけを読み込みます",
  "Register token": "トークンを登録",
  "Replace token": "トークンを変更",
  "Save token": "登録",
  "Add site": "サイトを追加",
  "Site URL": "サイトのURL",
  "Token for the site to add": "追加するサイトのトークン",
  "This Host can't use Credential Manager, so the token is saved in a file in the Host's data folder that only this user can read.":
    "このHostでは資格情報マネージャーを使えないため、トークンはHostのデータフォルダー内の、このユーザーだけが読み取れるファイルに保存します。",
  "This Host has no keyring, so the token is saved in a file in the Host's data folder that only this user can read.":
    "このHostではキーリングを使えないため、トークンはHostのデータフォルダー内の、このユーザーだけが読み取れるファイルに保存します。",
  "This Host can't use Credential Manager or a keyring, so the token is saved in a file in the Host's data folder that only this user can read.":
    "このHostでは資格情報マネージャーやキーリングを使えないため、トークンはHostのデータフォルダー内の、このユーザーだけが読み取れるファイルに保存します。",
  "With an http site, the token travels over the network without encryption.":
    "httpのサイトでは、トークンが暗号化されずに送信されます。",
  "The site did not respond as Forgejo or Gitea. Check the URL.":
    "ForgejoまたはGiteaのサイトとして認識できませんでした。URLを確認してください。",
  "The site did not accept this token.": "このトークンは無効です。",
  "Could not connect to the site.": "サイトに接続できませんでした。",
  "The token contains characters that cannot be used.":
    "トークンに使えない文字が含まれています。",
  "Enter a token.": "トークンを入力してください。",
  "Credential Manager did not accept the token, so it is kept in a file in the Host's data folder that only this user can read.":
    "資格情報マネージャーに保存できなかったため、トークンはHostのデータフォルダー内の、このユーザーだけが読み取れるファイルに保存しました。",
  "The keyring did not accept the token, so it is kept in a file in the Host's data folder that only this user can read.":
    "キーリングに保存できなかったため、トークンはHostのデータフォルダー内の、このユーザーだけが読み取れるファイルに保存しました。",
  "Credential Manager or the keyring did not accept the token, so it is kept in a file in the Host's data folder that only this user can read.":
    "資格情報マネージャーやキーリングに保存できなかったため、トークンはHostのデータフォルダー内の、このユーザーだけが読み取れるファイルに保存しました。",
  "Could not save. Press the button or Enter to retry.":
    "保存できませんでした。もう一度お試しください。",
  "Could not check the site. Retry.":
    "サイトを確認できませんでした。もう一度お試しください。",
  "Could not remove the token. Retry.":
    "トークンを削除できませんでした。もう一度お試しください。",
  "Remove the token for {site}?": "{site}のトークンを削除しますか？",
  "Run gh auth login in a Terminal on this Host.":
    "このHostのTerminalでgh auth loginを実行してください。",
  "Use gh auth switch in a Terminal on this Host to change the active account.":
    "このHostのTerminalでgh auth switchを実行して、アクティブなアカウントを切り替えてください。",
  "Enter an http or https URL.": "httpまたはhttpsのURLを入力してください。",
  "Could not save. Press Save or Enter to retry.":
    "保存できませんでした。もう一度お試しください。",
  "Could not save the account. Choose it again to retry.":
    "アカウントを保存できませんでした。アカウントをもう一度選択してください。",
  "Could not save settings. Choose it again to retry.":
    "設定を保存できませんでした。項目をもう一度選択してください。",
  "Terminal font": "Terminalのフォント",
  "Font name": "フォント名",
  "To use several fonts, separate them with commas. The first font installed on this device is used; if the field is empty or none are installed, the default font is used.":
    "複数を指定するときは、カンマで区切ってください。このデバイスにある最初のフォントを使い、空のときやどれもないときは既定のフォントを使います。",
  "Settings saved": "保存しました",
  "Show PR and CI status": "PR・CIの状態を表示",
  "CI cancelled": "CIキャンセル",
  "CI passed": "CI成功",
  "CI failed": "CI失敗",
  "CI running": "CI実行中",
  "Pull request #{number} open": "PR #{number} Open",
  "Pull request #{number} draft": "PR #{number} Draft",
  "Pull request #{number} merged": "PR #{number} Merged",
  "Pull request #{number} closed": "PR #{number} Closed",
  "Fetch failed. Merged worktrees are checked against local references, which may be out of date.":
    "ローカルの情報でMergedを判定したため、削除候補が最新でない可能性があります。",
  "A program has files open in this worktree. Close it and retry deleting the worktree.":
    "このworktreeのファイルを開いているプログラムがあります。プログラムを閉じてから、もう一度お試しください。",
  "Could not stop a Terminal.":
    "Terminalを停止できませんでした。もう一度お試しください。",
  "A child worktree could not be removed. Retry after resolving its error.":
    "子のworktreeを削除できませんでした。表示されたエラーを解決してから、もう一度お試しください。",
  "Deleting {name}": "{name}を削除中",
  "Could not delete {name}": "{name}を削除できませんでした",
  "Could not delete {count} worktrees":
    "{count}件のworktreeを削除できませんでした",
  "Could not delete the branch of {name}":
    "{name}のブランチを削除できませんでした",
  "The worktree was deleted. The branch remains.":
    "worktreeは削除しました。ブランチは残っています。",
  "Retry…": "再試行…",
  "Git has locked this worktree (reason: {reason}). Unlock it with git worktree unlock, then try again.":
    "このworktreeはGitでロックされています（理由: {reason}）。git worktree unlockで解除してから、もう一度お試しください。",
  "Git has locked this worktree. Unlock it with git worktree unlock, then try again.":
    "このworktreeはGitでロックされています。git worktree unlockで解除してから、もう一度お試しください。",
  "Check the Git state, then try again.":
    "Gitの状態を確認してから、もう一度お試しください。",
  "Could not connect to the Host. Check the connection, then try again.":
    "Hostに接続できませんでした。接続を確認してから、もう一度お試しください。",
  "The CLI and Terminal in this worktree were stopped.":
    "このworktreeのCLIとTerminalは停止しました。",
  "Delete worktree?": "worktreeを削除しますか？",
  "Delete merged worktrees?": "Mergedのworktreeを削除しますか？",
  "Could not delete it last time. {reason}":
    "前回は削除できませんでした。{reason}",
  "Delete worktree": "worktreeを削除",
  "Delete merged worktrees…": "Mergedのworktreeを削除…",
  "{name} will be deleted.": "{name}を削除します。",
  "Uncommitted changes:": "未commitの変更:",
  "Commits not on any branch:": "どのブランチにもないcommit:",
  "Unmerged commits:": "未取り込みのcommit:",
  "Unmerged branch": "未取り込みのブランチ",
  "Uncommitted changes will be lost": "未commitの変更は削除されます",
  "Commits not on any branch will be lost":
    "どのブランチにもないcommitは削除されます",
  "1 file": "1ファイル",
  "{count} files": "{count}ファイル",
  "Work in progress will be stopped": "実行中の作業を停止します",
  "Branches with commits not in {target}": "{target}にないcommitがあるブランチ",
  "1 commit": "1件のcommit",
  "{count} commits": "{count}件のcommit",
  "Also delete the branch": "ブランチも削除する",
  "1 commit will be lost.": "1件のcommitが削除されます。",
  "{count} commits will be lost.": "{count}件のcommitが削除されます。",
  "Select worktrees to delete.": "削除するworktreeを選択してください。",
  "{count} worktrees will be deleted.": "{count}件のworktreeを削除します。",
  "Fetching and checking worktrees…": "worktreeを確認中",
  "No merged worktrees to delete.": "削除できるMergedのworktreeはありません。",
  "Could not load worktrees. Check Git and retry.":
    "worktreeを読み込めませんでした。Gitの状態を確認してから、もう一度お試しください。",

  "Host settings": "Hostの設定",
  Start: "開始",
  "Create worktree": "作成",
  "New worktree": "worktreeを作成",
  "Your input will not be saved.": "入力した内容は保存されません。",
  "worktree.discard": "破棄して閉じる",
  "Start CLI or team": "CLI・Teamを開始",
  "Name (optional)": "名前（任意）",
  "Select a branch": "ブランチを選択",
  "Load more": "続きを読み込む",
  "Base branch": "ベースブランチ",
  "Command to run after creating a worktree":
    "worktree作成後に実行するコマンド",
  "Run again": "再実行",
  "Start anyway": "このまま開始",
  "Setup command failed (exit {code})":
    "作成後のコマンドが失敗しました（終了コード{code}）",
  "Setup command was interrupted": "作成後のコマンドが中断されました",
  "CLI or team": "CLI・Team",
  "First instruction (optional)": "最初の指示（任意）",
  "Work on Issue #{number}. Read its body and comments with `iori issue show {number}`.":
    "Issue #{number} を進めてください。本文とコメントは `iori issue show {number}` で読めます。",
  "Here (without a worktree)": "この場所で（worktreeを作成しない）",
  "Check creation result": "作成結果を確認する",
  "Could not load choices. Retry.":
    "候補を読み込めませんでした。もう一度お試しください。",
  "That branch or folder already exists. Choose another name.":
    "同じ名前のブランチまたはフォルダーが既にあります。名前を変更してください。",
  "This name cannot be used for a branch. Choose another name.":
    "この名前はブランチに使えません。名前を変更してください。",
  "Could not create the worktree. Check the repository and try again.":
    "worktreeを作成できませんでした。リポジトリを確認して、もう一度お試しください。",
  "Make the first commit, then you can create a worktree.":
    "最初のcommitの後に、worktreeを作成できます。",
  "Could not start the CLI or team. Check its settings and try again.":
    "CLI・Teamを開始できませんでした。設定を確認して、もう一度お試しください。",
  Details: "詳細",
  "Jump to latest": "最新へ",
  ", ": "、",
  Team: "Team",
  "Overwrote version {version}": "バージョン{version}を上書き",
  "Could not save the team. Try again.":
    "Teamを保存できませんでした。もう一度お試しください。",
  "To keep your changes, save them as a new team.":
    "このデバイスでの変更を残すには、新しいTeamとして保存してください。",
  "Discard Changes": "変更を破棄",
  "Save as New Team": "新しいTeamとして保存",
  "Hide from pickers": "選択肢に表示しない",
  "Show in pickers": "選択肢に表示",
  Hidden: "非表示",
  "Could not change picker visibility. Retry.":
    "選択肢の表示を変更できませんでした。もう一度お試しください。",
  "Could not change the order. Retry.":
    "並び順を変更できませんでした。もう一度お試しください。",
  "CLI actions": "CLIの操作",
  "Choose folder": "フォルダーを選択",
  "Use this folder": "このフォルダーを使う",
  "Every week": "毎週",
  "Could not restore this device's automation drafts. Retry.":
    "このデバイスのAutomationの下書きを復元できませんでした。もう一度お試しください。",
  "Could not save this draft on this device. Save the automation or copy its instructions.":
    "このデバイスに下書きを保存できませんでした。Automationを保存するか、指示をコピーしてください。",
  "Roles without candidates also run with these settings.":
    "候補のない役割も、この設定で動きます。",
  "No candidates. Runs with the orchestrator's settings ({model}).":
    "候補がないため、Orchestratorと同じ設定（{model}）で動きます。",
  "No candidates configured.": "候補が設定されていません。",
  "Not set": "未設定",
  "Choose an orchestrator CLI": "OrchestratorのCLIを選択してください",
  "New automation": "新しいAutomation",
  "Host time zone": "Hostのタイムゾーン",
  "Next run": "次回の実行",
  "Last run": "前回の実行",
  Enabled: "有効",
  Disabled: "無効",
  "Choose a future date and time.": "未来の日時を指定してください。",
  "Folder not found.": "フォルダーが見つかりません。",
  "Choose a folder in a Git repository.":
    "Gitリポジトリのフォルダーを選択してください。",
  "Run started": "実行を開始しました",
  "Close the quotation marks.": "引用符を閉じてください。",
  "Enter a different name for each role.":
    "役割ごとに異なる名前を入力してください。",
  "Save CLI settings": "CLI設定を保存",
  "Run now": "今すぐ実行",
  "Manual only": "手動のみ",
  Once: "1回",
  Daily: "毎日",
  Schedule: "スケジュール",
  "Missed schedules": "停止中に過ぎたスケジュール",
  "Run only the latest": "最新の1回のみ実行する",
  "Record only": "記録のみ",
  "Single CLI": "単独のCLI",
  "Date and time": "日時",
  Time: "時刻",
  Days: "曜日",
  Run: "実行対象",
  Type: "種類",
  Folder: "フォルダー",
  "Open conversation": "会話を開く",
  "Hand off to a new session…": "新しいセッションに引き継ぐ…",
  "Open the previous session’s final screen":
    "前のセッションの最後の画面を開く",
  "{warning} Child worktrees are kept.": "{warning}子のworktreeは残ります。",
  "Final screen": "最後の画面",
  "Could not load the final screen.": "最後の画面を読み込めませんでした。",
  "Some earlier output was omitted.": "以前の出力の一部を省略しました。",
  "Previous session’s final screen": "前のセッションの最後の画面",
  "Could not load the previous session’s screen.":
    "前のセッションの画面を読み込めませんでした。",
  "Hand off the orchestrator’s work to a new session?":
    "Orchestratorの作業を新しいセッションに引き継ぎますか？",
  "The current orchestrator will stop. Any response in progress will be interrupted.":
    "現在のOrchestratorを停止します。実行中の応答は中断されます。",
  "The orchestrator’s pending approvals, questions and unsent input won’t carry over.":
    "Orchestrator自身の承認待ちの操作や質問、入力中の内容は引き継がれません。",
  "Changes apply only to the new session.":
    "変更は新しいセッションにのみ適用されます。",
  "If you don’t specify permissions, the CLI’s settings apply.":
    "許可を指定しない場合はCLIの設定が適用されます。",
  "Note (optional)": "メモ（任意）",
  "Stop and hand off": "停止して引き継ぐ",
  "Hand off": "引き継ぐ",
  "Handing off": "引き継ぎ中",
  "Could not start the handoff.": "引き継ぎを開始できませんでした。",
  "Could not start the new session.":
    "新しいセッションを開始できませんでした。",
  Scheduled: "スケジュール",
  Started: "開始時刻",
  "Show More": "さらに表示",
  "Delete automation": "Automationを削除",
  Sunday: "日曜日",
  Monday: "月曜日",
  Tuesday: "火曜日",
  Wednesday: "水曜日",
  Thursday: "木曜日",
  Friday: "金曜日",
  Saturday: "土曜日",
  "Skipped: previous conversation is working": "スキップ: 前回の会話が作業中",
  "Skipped: Host was stopped or asleep": "スキップ: Hostが停止またはスリープ中",
  "Skipped: automation was disabled": "スキップ: Automationが無効",
  "Could not open the automation folder. Edit the folder and run again.":
    "フォルダーを開けませんでした。フォルダーを編集して、もう一度実行してください。",
  "Could not start the agent. Edit the automation and run again.":
    "Agentを起動できませんでした。Automationを編集して、もう一度実行してください。",
  "Could not start the agent for this issue. Remove the label and add it again.":
    "このIssueのAgentを起動できませんでした。このIssueからラベルを削除して、もう一度追加してください。",
  "Could not load Automations. Retry.":
    "Automationsを読み込めませんでした。もう一度お試しください。",
  "Could not load automation history. Retry.":
    "Automationの履歴を読み込めませんでした。もう一度お試しください。",
  "Could not save the automation. Check its fields and retry.":
    "Automationを保存できませんでした。入力内容を確認して、もう一度お試しください。",
  "Enter a name.": "名前を入力してください。",
  "Enter instructions.": "指示を入力してください。",
  "Choose a folder.": "フォルダーを選択してください。",
  "Choose a CLI.": "CLIを選択してください。",
  "Choose a team.": "Teamを選択してください。",
  "Could not run the automation. Retry.":
    "Automationを実行できませんでした。もう一度お試しください。",
  "Could not delete the automation. Retry.":
    "Automationを削除できませんでした。もう一度お試しください。",

  "Startup arguments": "起動時の引数",
  "In a team, role settings override matching arguments.":
    "Teamでは、同じ項目に役割の設定が優先されます。",

  "Child actions": "子の操作",
  "Stop child": "子を停止",
  "No free slot": "同時実行の上限で待機中",
  "User action": "ユーザーの操作",
  "Orchestrator action": "Orchestratorの操作",
  "Host restart": "Hostの再起動",
  "Orchestrator exited": "Orchestratorの終了",
  "No available candidate": "使える候補がありません",
  "Could not stop child. Reconnect and retry.":
    "子を停止できませんでした。再接続して、もう一度お試しください。",
  "Minimum remaining": "残量の下限",
  Usage: "利用枠",
  Min: "下限",
  Pace: "ペース",
  "Consumption pace": "消費ペース",
  "Pace margin": "消費ペースの許容幅",
  "Usage windows": "対象の利用枠",
  "Auto (1 day or longer, otherwise all)":
    "自動（1日以上の利用枠、なければすべて）",
  "Allowed margin above ideal usage.": "理想の使用量からの許容幅です。",
  "This candidate is currently over the usage pace and will be used after other candidates.":
    "今は消費ペースを超えているため後回しになります。",
  "Auto (lowest remaining)": "自動（残量が最少）",
  "This candidate is currently below the minimum remaining usage and will not be assigned.":
    "今は残量が下限を下回るため使われません。",
  m: "分",
  "Set candidates in the team editor.": "Teamの編集で候補を設定してください。",

  "Could not save team. Check the values and retry.":
    "Teamを保存できませんでした。入力内容を確認して、もう一度お試しください。",
  "Could not save team. Reconnect and retry.":
    "Teamを保存できませんでした。再接続して、もう一度お試しください。",
  "Automation actions": "Automationの操作",
  Content: "内容",
  "Could not save CLI settings. Retry.":
    "CLIの設定を保存できませんでした。もう一度お試しください。",
  "Could not create team. Retry.":
    "Teamを作成できませんでした。もう一度お試しください。",
  "Could not delete team. Retry.":
    "Teamを削除できませんでした。もう一度お試しください。",
  "Could not restore version. Retry.":
    "このバージョンに戻せませんでした。もう一度お試しください。",
  "Could not restore version. Reconnect and retry.":
    "このバージョンに戻せませんでした。再接続して、もう一度お試しください。",
  "Could not copy team. Retry.":
    "Teamをコピーできませんでした。もう一度お試しください。",
  "Could not save memo. Reconnect and retry.":
    "メモを保存できませんでした。再接続して、もう一度お試しください。",
  "Could not keep the team draft on this device. Retry saving the draft.":
    "このデバイスにTeamの下書きを保存できませんでした。もう一度お試しください。",
  "This CLI does not expose a model list. Team editing can continue.":
    "このCLIではモデル一覧を取得できません。Teamは引き続き編集できます。",
  "CLI not found on this Host. Install it and retry.":
    "このHostにCLIが見つかりません。CLIをインストールして、もう一度お試しください。",
  "Could not read the model list returned by this CLI. Retry.":
    "このCLIのモデル一覧を読み込めませんでした。もう一度お試しください。",
  "The model list command failed. Check this CLI on the Host and retry.":
    "モデル一覧を取得できませんでした。HostのCLIを確認して、もう一度お試しください。",
  "Purpose\nScope\nCompletion criteria\nConstraints":
    "目的\n対象の範囲\n完了条件\n制約",
  "Changes\nVerification results\nRemaining issues\nQuestions to orchestrator":
    "変更したこと\n確認結果\n残る問題\nOrchestratorへの質問",
  "Select Host": "Hostを選択",
  "Increase limit": "上限を増やす",
  "Decrease limit": "上限を減らす",
  Memo: "メモ",
  "Add memo": "メモを追加",
  "Edit memo": "メモを編集",
  "Save memo": "メモを保存",
  "Execution settings": "実行設定",
  "{name}’s {item}": "{name}の{item}",
  "Added {item}": "{item}を追加しました",
  "Removed {item}": "{item}を削除しました",
  "Role order": "役割の順番",
  "Changed {item}": "{item}を変更しました",
  "{count} more changes": "ほか{count}件",
  " · ": "・",
  "Restored version {version}": "バージョン{version}に戻しました",
  "Models used in this team": "このTeamで使っているモデル",
  "Add provider or model limit": "プロバイダー・モデルの上限を追加",
  "Remove limit": "上限を削除",
  "Expand provider": "プロバイダーを展開",
  "Collapse provider": "プロバイダーを折りたたむ",
  "Search provider or model…": "プロバイダー・モデルを検索…",
  "CLI and model": "CLI › モデル",
  "Pi runs without confirmation.": "Piは確認なしで実行します。",
  "New role": "新しい役割",
  "The orchestrator has already switched to a new session.":
    "Orchestratorはすでに新しいセッションに切り替わりました。",
  "The Plan and Task records will be kept. Running children will keep working and waiting children will keep waiting.":
    "Planとタスクの記録は残ります。実行中の子は作業を、待機中の子は待機を続けます。",
  "The Plan, a summary of the children’s work, the locations of report and question files, and your note will be sent to {cli}. The full conversation won’t be sent.":
    "{cli}にPlan、子の作業の要約、報告と質問のファイルの場所、メモを送信します。会話の全文は送信しません。",
  "The previous session’s final screen will be deleted.":
    "前のセッションの最後の画面は削除されます。",
  "The handoff will continue if you close this dialog.":
    "閉じても引き継ぎは続きます。",
  "This session’s final screen is no longer available.":
    "このセッションの最後の画面はもうありません。",
  "Could not load the model list. Check the connection to the Host and try again.":
    "モデル一覧を読み込めませんでした。Hostへの接続を確認して、もう一度お試しください。",
  "All CLIs are hidden. Show a CLI in AI Agents.":
    "すべてのCLIが非表示です。AI AgentsでCLIを選択肢に表示してください。",
  "Loading permission options": "許可の選択肢を読み込み中",
  "Could not load permission options.": "許可の選択肢を読み込めませんでした。",
  "1 automation": "Automation 1件",
  "{count} automations": "Automation {count}件",
  "Could not load Automations. Retry or continue without Automations.":
    "Automationsを読み込めませんでした。再試行するか、Automationsを除いて続けてください。",
  "The source model limit stays unchanged. There is no version history. To undo the copy, change the limit in AI Agents.":
    "置換元のモデルの上限は残ります。履歴がないため、元に戻すにはAI Agentsで変更します。",
  "Could not replace models because some items changed or were deleted. Reload and try again.":
    "変更または削除された項目があるため、置換できませんでした。再読み込みして、もう一度お試しください。",
  "Copy limit and save": "上限をコピーして保存",
  "Replace {count}, copy limit and save":
    "{count}件を置換し、上限をコピーして保存",
  "Limit copied and saved.": "上限をコピーして保存しました。",
  "The target model already has a limit. The limit was not copied.":
    "置換先のモデルに上限が設定されているため、上限はコピーされませんでした。",
  "Could not copy the limit. Try again.":
    "上限をコピーできませんでした。もう一度お試しください。",
  "This team has changed.": "このTeamは変更されました。",
  "This team was deleted.": "このTeamは削除されました。",
  "This automation has changed.": "このAutomationは変更されました。",
  "Changed fields": "変更された項目",
  "This automation was deleted.": "このAutomationは削除されました。",
  "To keep your changes, save them as a new automation.":
    "このデバイスでの変更を残すには、新しいAutomationとして保存してください。",
  "Save as New Automation": "新しいAutomationとして保存",
  "Reloading discards unsaved changes on this device. Overwriting saves your changes as a new version and keeps the current version in History.":
    "再読み込みすると、このデバイスでの未保存の変更は破棄されます。上書きすると、変更が新しいバージョンとして保存され、現在のバージョンは履歴に残ります。",
  "Team history, memos and the draft on this device will also be deleted.":
    "Teamの履歴、メモ、このデバイスの下書きも削除されます。",
  "This team will no longer be the default.":
    "既定のTeamの設定も解除されます。",
  "This role will be removed from the draft. The change takes effect when you save the team.":
    "下書きから役割を削除します。Teamを保存すると変更が反映されます。",
  "There are no destination Hosts.": "コピー先のHostがありません。",
  "Only the saved team will be copied. Unsaved changes are not included.":
    "保存済みのTeamだけをコピーします。未保存の変更は含まれません。",
  "Hide from pickers and clear default": "選択肢に表示せず、既定も解除",
  "Team saved": "Teamを保存しました",
  "Candidates are chosen from top to bottom, favoring those within the pace margin.":
    "許容幅内の候補を優先し、上から順に選びます。",
  "While a child keeps working, iori prompts the orchestrator to check on it at this interval. Each reminder uses the orchestrator’s tokens.":
    "子の作業が続いている間、この間隔でOrchestratorに確認を促します。確認を促すたびにOrchestratorのトークンを使用します。",
  "Increase interval": "間隔を長くする",
  "Decrease interval": "間隔を短くする",
  "1 more change": "ほか1件",
  "1 minute": "1分",
  "{count} minutes": "{count}分",
  "Overwrite the definition of “{oldName}” ({id}) with “{name}”?":
    "「{oldName}」（{id}）の定義を「{name}」で上書きしますか？",
  "Revert “{name}” to the bundled definition?":
    "「{name}」を同梱の定義に戻しますか？",
  "Could not read {file}.": "{file}を読み込めませんでした。",
  "{field} must be an absolute path, ~, or a path starting with ~/ or ~\\.":
    "{field}には絶対パス、~、または~/か~\\で始まるパスを指定してください。",
  "Startup arguments were saved, but the concurrency limits could not be saved. Try again.":
    "起動時の引数は保存しましたが、同時実行の上限を保存できませんでした。もう一度お試しください。",
  "Concurrency limits were saved, but the startup arguments could not be saved. Try again.":
    "同時実行の上限は保存しましたが、起動時の引数を保存できませんでした。もう一度お試しください。",
  "Could not save the concurrency limits. Try again.":
    "同時実行の上限を保存できませんでした。もう一度お試しください。",
  'Overwrite the definition with ID "{id}" with "{name}"?':
    "IDが「{id}」の定義を「{name}」で上書きしますか？",
  "Save and run now": "保存して今すぐ実行",
  "The automation was saved but could not run. Check History and try again.":
    "Automationは保存しましたが、実行できませんでした。履歴を確認して、もう一度お試しください。",
  "The automation was saved, but the run could not be confirmed. Check History.":
    "Automationは保存しましたが、実行を確認できませんでした。履歴を確認してください。",
  "Could not confirm the run. Check History.":
    "実行を確認できませんでした。履歴を確認してください。",
  "You can run the automation manually even when it’s disabled.":
    "無効でも手動で実行できます。",
  "Delete the automation “{name}”?": "Automation「{name}」を削除しますか？",
  "The automation, its history and content received via webhook will be deleted. Started conversations will remain.":
    "このAutomationと履歴、Webhookで受信した内容を削除します。開始済みの会話は残ります。",
  "Copy curl command including token": "トークンを含むcurlコマンドをコピー",
  "Could not copy. Check clipboard access and try again.":
    "コピーできませんでした。クリップボードへのアクセスを確認して、もう一度お試しください。",
  "This Host only": "このHostのみ",
  "Runs one open issue at a time, only for labels added by this Host’s account after the automation is enabled. Creates a worktree for each issue or reuses one with the same name.":
    "有効化後にこのHostのアカウントがラベルを付けたOpenのIssueだけを、1件ずつ実行します。Issueごとにworktreeを作成し、同名のworktreeがあれば再利用します。",
  "No automations yet.": "Automationはまだありません。",
  "Last record": "前回の記録",
  "Manual run": "手動実行",
  "{count} Stopped": "停止 {count}件",
  "Usage for {name}": "{name}の利用枠",
  "CLI exited without a report.": "報告がないままCLIが終了しました。",
  "CLI reported a failure.": "CLIから失敗の報告がありました。",
  "Could not start child CLI. Check the CLI and team settings.":
    "子のCLIを起動できませんでした。CLIとTeamの設定を確認してください。",
  "Child startup failed.": "子を起動できませんでした。",
  "Worktree is outside this repository.":
    "worktreeはこのリポジトリの外にあります。",
  "This repository has no commits yet, so a new worktree cannot be created. Use --worktree parent, or make the first commit and try again.":
    "このリポジトリにはまだcommitがないため、新しいworktreeを作成できません。--worktree parentを使うか、最初のcommitをしてからもう一度お試しください。",
  "Start date (optional)": "開始日（任意）",
  "Dates use this device’s time zone ({zone}).":
    "日付にはこのデバイスのタイムゾーン（{zone}）を使用します。",
  "{value} (1 agent)": "{value}（1人分）",
  "{value} ({count} agents)": "{value}（{count}人分）",
  "{value} (1 measurement)": "{value}（1件）",
  "{value} ({count} measurements)": "{value}（{count}件）",
  'Worktree "{name}" was not found in this repository. Use one of these worktree folder names: {names} (or new / parent).':
    "このリポジトリにworktree「{name}」が見つかりません。フォルダー名（{names}）のいずれか、またはnewかparentを指定してください。",
  'Worktree "{name}" was not found in this repository. No existing worktrees are available. Use new or parent.':
    "このリポジトリにworktree「{name}」が見つかりません。使えるworktreeがないため、newかparentを指定してください。",
  'Worktree "{name}" is ambiguous in this repository. Matching worktree folder names: {names}.':
    "このリポジトリには「{name}」に一致するworktreeが複数あります。該当するworktreeのフォルダー名は{names}です。",
  "AI Agents/Teams": "AI Agents/Teams",
  "Default team": "既定のTeam",
  None: "なし",
  Default: "既定",
  "New team": "新しいTeam",
  "Team overview": "Team全体",
  Orchestrator: "Orchestrator",
  "Add role": "役割を追加",
  "Unsaved changes": "未保存の変更",
  Saved: "保存済み",
  Undo: "元に戻す",
  History: "履歴",
  Updated: "更新日時",
  Duplicate: "複製",
  "Copy to another Host": "別のHostへコピー",
  Delete: "削除",
  Rename: "名前の変更",
  Description: "説明",
  Templates: "テンプレート",
  "Existing teams": "既存のTeam",
  Development: "Development",
  Research: "Research",
  Minimal: "Minimal",
  "When to call": "使う場面",
  "The orchestrator uses this to choose a role.":
    "Orchestratorが委譲先を選ぶ基準です。",
  "Concurrency limit": "同時実行の上限",
  "Concurrency limit: {name} {used}/{limit}":
    "同時実行の上限: {name} {used}/{limit}",
  "Providers and models": "プロバイダー・モデル",
  Unlimited: "無制限",
  "Reuse child sessions": "子のセッションを再利用する",
  Reuse: "する",
  "Do not reuse": "しない",
  "Ask a child that has reported to continue or make corrections.":
    "報告した子に、続きの作業や修正を指示できます。",
  "A new child takes over each time, quoting the previous report.":
    "毎回新しい子が前回の報告を引用して引き継ぎます。",
  Basics: "基本",
  Candidates: "候補",
  Instructions: "指示",
  "Request and report": "依頼と報告",
  "Text sent to child": "子に送る文章",
  "Separate by difficulty": "難易度で分ける",
  High: "高",
  Medium: "中",
  Low: "低",
  "Not specified": "指定なし",
  Speed: "速度",
  Permissions: "許可",
  "Web search": "Web検索",
  "Web search and fetch": "Web検索とページ取得",
  Subagents: "サブエージェント",
  MCP: "MCP",
  Options: "オプション",
  "{first} · +{count} more": "{first}・ほか{count}件",
  "Not found on this Host": "このHostにCLIが見つかりません",
  "Not found in this CLI's model list": "このCLIのモデル一覧に見つかりません",
  "Host limits": "Hostの上限",
  "Add candidate": "候補を追加",
  "Copy to difficulty": "別の難易度へコピー",
  "Copy to role": "別の役割へコピー",
  "Replace model": "モデルを置換",
  Scope: "対象",
  "This team only": "このTeamのみ",
  "All teams": "すべてのTeam",
  "replaceModel.From": "置換元",
  To: "置換先",
  "Select a model in use": "使われているモデルを選択",
  "Select replacement model": "置換先のモデルを選択",
  "No models are configured to replace.": "置換できるモデルがありません。",
  "Choose a different model from the source.":
    "置換元と同じモデルです。別のモデルを選択してください。",
  "Not used in this scope.": "この対象では使用されていません。",
  "{teams} teams · {matches} places": "{teams} Team・{matches}か所",
  "1 team · {matches} places": "1 Team・{matches}か所",
  "1 team · 1 place": "1 Team・1か所",
  "{count} places": "{count}か所",
  "1 place": "1か所",
  "Automation {count}": "Automation {count}件",
  "Limit {limit}": "上限 {limit}",
  "Permission mapping": "許可の対応",
  "Permissions differ by CLI and are not carried over automatically.":
    "許可はCLIごとに異なるため、自動では引き継がれません。",
  "The target CLI has no permission options. Permissions will be cleared.":
    "置換先のCLIには許可の選択肢がないため、許可は指定なしになります。",
  Preview: "プレビュー",
  "Hidden teams": "非表示のTeam",
  "No version history. To undo, change these manually.":
    "バージョン履歴がないため、元に戻すには手動で変更します。",
  "Set {model} limit to {limit}": "{model}の上限を{limit}に設定",
  "(Separate by difficulty is off)": "（難易度で分けるがオフ）",
  "Removed as duplicate": "重複のため削除",
  "Effort: {from} → Not specified": "Effort: {from} → 指定なし",
  "Speed: {from} → Not specified": "速度: {from} → 指定なし",
  "{label}: {from} → Not specified": "{label}: {from} → 指定なし",
  "Usage window → Auto": "対象の利用枠 → 自動",
  "Usage windows → Auto": "対象の利用枠 → 自動",
  "Usage settings → None": "利用枠の設定 → なし",
  "Usage: {from} → {to}": "利用枠: {from} → {to}",
  "Usage limits used by models": "モデルが使う利用枠",
  "usageSource.label": "参照する利用枠",
  "Auto ({name})": "自動（{name}）",
  "Other models": "その他のモデル",
  "Add provider or model": "プロバイダー・モデルを追加",
  "{cli} (not found on this Host)": "{cli}（このHostに見つかりません）",
  // eslint-disable-next-line iori/no-unknown-display -- Approved usage-source status text; hidden while initial fetch is pending.
  "{cli} was not found on this Host, so its usage limits are unavailable":
    "このHostに{cli}が見つからないため、利用枠を取得できません",
  // eslint-disable-next-line iori/no-unknown-display -- Approved usage-source status text; hidden while initial fetch is pending.
  "{cli} usage limits are unavailable": "{cli}の利用枠を取得できません",
  "{cli} was not found on this Host, so usage settings aren’t applied.":
    "このHostに{cli}が見つからないため、利用枠の設定は適用されません。",
  // eslint-disable-next-line iori/no-unknown-display -- Approved usage-source warning text when usage limits cannot be fetched and rules are set.
  "{cli} usage limits are unavailable, so usage settings aren’t applied.":
    "{cli}の利用枠を取得できないため、利用枠の設定は適用されません。",
  "This model’s usage limits are set to None, so usage settings aren’t applied.":
    "このモデルが使う利用枠は「なし」のため、利用枠の設定は適用されません。",
  "{cli} was not found on this Host, so usage settings won’t apply to the target.":
    "このHostに{cli}が見つからないため、置換先では利用枠の設定は適用されません。",
  // eslint-disable-next-line iori/no-unknown-display -- Approved model-replacement warning text when the target usage source cannot be fetched.
  "{cli} usage limits are unavailable, so usage settings won’t apply to the target.":
    "{cli}の利用枠を取得できないため、置換先では利用枠の設定は適用されません。",
  "Could not save usage limits source. Try again.":
    "利用枠の参照先を保存できませんでした。もう一度お試しください。",
  "Permissions: {from} → {to}": "許可: {from} → {to}",
  "Replace {count} (apply to draft)": "{count}件を置換（下書きに反映）",
  "Replace {count} and save": "{count}件を置換して保存",
  Replacing: "置換中",
  "Replaced 1 place and saved.": "1か所を置換して保存しました。",
  "Replaced {count} places and saved.": "{count}か所を置換して保存しました。",
  "Replaced 1 place in the draft.": "1か所を下書きに反映しました。",
  "Replaced {count} places in the draft.":
    "{count}か所を下書きに反映しました。",
  "Could not replace models. Try again.":
    "モデルを置換できませんでした。もう一度お試しください。",
  "Replaced model: {from} → {to} ({count})":
    "モデルを置換: {from} → {to}（{count}か所）",
  "#{position}": "{position}番目",
  "Loading Automations": "Automationsを読み込み中",
  "Search CLI or model…": "CLI・モデルを検索…",
  "No matching models.": "一致するモデルがありません。",
  Tools: "ツール",
  "Child instructions": "子への指示",
  "Request fields": "依頼の項目",
  "Report fields": "報告の項目",
  "Orchestrator instructions": "Orchestratorへの指示",
  "Text sent to orchestrator": "Orchestratorに送る文章",
  "iori separately provides the delegation, revision and acceptance commands.":
    "委譲・差し戻し・受け入れのコマンドの使い方は書く必要はありません。",
  Roles: "役割の一覧",
  "Discard changes?": "変更を破棄しますか？",
  "Save changes?": "変更を保存しますか？",
  "Don't save": "保存しない",
  "Changes to this team have not been saved.":
    "このTeamの変更は保存されていません。",
  "Discard changes": "変更を破棄",
  "Delete role?": "役割を削除しますか？",
  "Delete team?": "Teamを削除しますか？",
  "Started conversations and records will remain.":
    "開始済みの会話と記録は残ります。",
  "Team history": "Teamの履歴",
  "Select a version to view its contents.":
    "内容を表示するバージョンを選択してください。",
  "Restore this version": "このバージョンに戻す",
  "Restoring saves a new version. Started children keep their assigned version.":
    "新しいバージョンとして保存されます。開始済みの子は割り当てられたバージョンのままです。",
  "CLIs available on this Host": "このHostで使えるCLI",
  "All models": "すべてのモデル",
  "Model list": "モデルの一覧",
  "No teams yet.": "Teamはまだありません。",
  "Could not save: enter a team name.":
    "保存できませんでした。Team名を入力してください。",
  "Could not save: enter a name for each role.":
    "保存できませんでした。すべての役割の名前を入力してください。",
  Create: "作成",
  "Team created": "Teamを作成しました",
  Priority: "優先順位",
  "View Host limits": "Hostの上限を表示",
  "Team actions": "Teamの操作",
  "Role actions": "役割の操作",
  "Candidate actions": "候補の操作",
  "Version {version}": "バージョン{version}",
  "Copied to {host}": "{host}へコピーしました",
  // CLIの定義（cli-definitions.md「画面」）
  "User definition": "ユーザー定義",
  "Failed to load the definition": "定義を読み込めませんでした",
  Support: "対応状況",
  "Response status": "応答の状態",
  "Resume conversation": "会話の再開",
  "Team child": "Teamの子",
  "Usage limits": "Usage",
  Available: "利用可能",
  Unavailable: "利用不可",
  "Not defined": "未定義",
  "How to make these available": "使えるようにする方法",
  Definition: "定義",
  "Edit definition": "定義を編集",
  "Revert to the bundled definition": "同梱の定義に戻す",
  "Add method": "追加方法",
  "Name and command": "名前とコマンド",
  JSON: "JSON",
  "Upload file": "ファイルをアップロード",
  "Model argument": "モデルの引数",
  "Model candidates": "モデルの候補",
  "Get with a command": "コマンドで取得",
  "Enter manually": "手動で入力",
  "Definition JSON": "定義のJSON",
  "Usage script": "Usageのスクリプト",
  "Tokens script": "Tokensのスクリプト",
  "CLI plugin": "CLIのプラグイン",
  Loading: "読み込み中",
  "Could not load the file.": "ファイルを読み込めませんでした。",
  "This file can't be displayed.": "このファイルは表示できません。",
  "Enter a name and a command.": "名前とコマンドを入力してください。",
  "Enter the JSON.": "JSONを入力してください。",
  "Upload a file.": "ファイルをアップロードしてください。",
  "The JSON format is not valid.": "JSONの形式が正しくありません。",
  "The JSON format is not valid (line {line}, column {column}).":
    "JSONの形式が正しくありません（行 {line}、列 {column}）。",
  "Add the definition of {name}?": "{name}の定義を追加しますか？",
  "Save the definition of {name}?": "{name}の定義を保存しますか？",
  "Using this definition does the following on the Host.":
    "この定義を使うと、Host上で次の操作が行われます。",
  "Commands to run": "実行するコマンド",
  Launch: "起動",
  "Settings files to change": "変更する設定ファイル",
  "CLI plugins": "CLIのプラグイン",
  Overwrite: "上書き",
  "Delete the definition of {name}?": "{name}の定義を削除しますか？",
  "Hooks that iori added to settings files are also deleted. The CLI's own settings and conversations, and running Terminals, are not affected.":
    "CLIの設定ファイルからioriが追加した項目も削除します。CLI本体の設定や会話、実行中のTerminalには影響しません。",
  "The user definition is deleted.": "ユーザー定義は削除されます。",
  // 定義の形の誤りの理由。{…} は等幅で示す項目・値。
  "{field} must be a non-empty string":
    "{field}は空でない文字列にしてください。",
  "{field} must be an array of strings":
    "{field}は文字列の配列にしてください。",
  "{field} must be an array": "{field}は配列にしてください。",
  "{field} must be true or false": "{field}はtrueかfalseにしてください。",
  "{field} must be an object": "{field}はオブジェクトにしてください。",
  "{field} must be a string, number, boolean or null":
    "{field}は文字列・数値・true・false・nullのどれかにしてください。",
  "{field} must be {a} or {b}": "{field}は{a}か{b}にしてください。",
  "{field} must be one of {values}":
    "{field}は{values}のどれかにしてください。",
  "{field} must be {value}": "{field}は{value}にしてください。",
  "{field} is required": "{field}は必須です。",
  "id must use only lowercase letters, digits and -":
    "idには英小文字・数字・ハイフンだけを使ってください。",
  "id must match the folder name {folder}":
    "idはフォルダー名{folder}と同じにしてください。",
  "{field} must stay inside the definition folder":
    "{field}は定義のフォルダーの中のファイルにしてください。",
  "definition.json cannot be read": "definition.jsonを読み込めませんでした。",
  "Allow orchestrator input to children": "Orchestratorから子への入力を許可",
  "Allow parent input to children": "Orchestratorから子への入力を許可",
  "The orchestrator can send input to a child's Terminal, including answers to approval prompts. When off, the orchestrator can still read the child's screen and stop it.":
    "Orchestratorが子のTerminalに入力を送信できます。承認への回答も含みます。オフのときも、Orchestratorは子の画面の確認と停止ができます。",
  "Check on working children": "作業中の子を確認",
  "Remind children waiting on background commands":
    "バックグラウンドのコマンドを待つ子に確認を促す",
  "When a child ends its response while a background command keeps running, iori asks the child to check that command at this interval. Each reminder uses the child's tokens.":
    "子がバックグラウンドのコマンドを残して応答を終えたとき、この間隔で子にそのコマンドの確認を促します。確認のたびに子のトークンを使用します。",
  "Interval in minutes": "間隔（分）",
  minutes: "分",
  "{count} pending notification": "保留中の通知 {count}件",
  "{count} pending notifications": "保留中の通知 {count}件",
  "Pending notifications": "保留中の通知",
  "Send now": "今すぐ送信",
  "Unsent input will be sent too.": "入力中の文字も一緒に送信されます。",
  "Could not send.": "送信できませんでした。",
  "Open Board": "Boardを開く",
  "Waiting for report": "報告待ち",
  Answer: "回答",
  "Additional request": "追加の依頼",
  Check: "確認",
  // Board と Records
  "Task history": "タスクの履歴",
  "Message list": "メッセージ一覧",
  "Back to message": "メッセージに戻る",
  "Messages without timestamps": "時刻の記録がないメッセージ",
  "Current instructions": "今回の指示",
  "Quote from previous agent": "前の担当からの引用",
  "Copy quote": "引用をコピー",
  "Copy attachment": "添付ファイルをコピー",
  "Copy message": "メッセージをコピー",
  "Copy code": "コードをコピー",
  "1 new message": "新しいメッセージ 1件",
  "{count} new messages": "新しいメッセージ {count}件",
  "Attachments {count}": "添付 {count}",
  Attachments: "添付ファイル",
  "Message deleted": "メッセージは削除済み",
  "Attachment deleted": "添付ファイルは削除済み",
  "No message body was recorded.": "本文は記録されていません。",
  "Message not found": "メッセージが見つかりません",
  "Attachment not found": "添付ファイルが見つかりません",
  "Binary file": "バイナリファイル",
  "This attachment cannot be displayed as text.":
    "この形式の添付ファイルはテキストとして表示できません。",
  "Permission denied": "権限がありません",
  "Connection lost": "切断",
  "Not connected to this Host.": "Hostに接続していません。",
  "Not connected to this Host. History will reload automatically after reconnecting.":
    "Hostに接続していません。再接続後に自動で再読み込みします。",
  "Could not load.": "読み込めませんでした。",
  "Could not delete.": "削除できませんでした。",
  "Some long lines were truncated.":
    "行が長すぎるため一部を省略して表示しています。",
  "Load more lines": "さらに読み込む",
  Unmaximize: "最大化を解除",
  "Open in a separate window": "別ウィンドウで開く",
  "Open {agent}’s Terminal": "{agent}のTerminalを開く",
  "Open {agent}’s Terminal (read-only)":
    "{agent}のTerminalを開く（読み取り専用）",
  "Orchestrator notification pending": "Orchestratorへの通知を保留中",
  "Pending delivery": "送信待ち",
  Previous: "前",
  Next: "次",
  Decision: "判定",
  Headings: "見出し",
  Storage: "ストレージ",
  "Task messages and attachments": "タスクのメッセージと添付ファイル",
  "Storage location": "保存場所",
  "Storage used": "使用容量",
  "This Host does not support storage management.":
    "このHostはストレージの管理に対応していません。",
  Reclaimable: "整理可能",
  Protected: "保護中",
  Excluded: "対象外",
  "Messages and attachments older than the selected period":
    "指定した期間を過ぎたメッセージと添付ファイル",
  "Active or resumable conversations, items within the retention period and earlier revision requests":
    "進行中の会話・再開可能・保持期間内・以前の差し戻しメッセージ",
  "Files not linked to records eligible for deletion":
    "削除対象の記録と結びつかないファイル",
  "Retention period": "保持期間",
  "90 days (default)": "90日（既定）",
  "Never delete automatically": "自動削除しない",
  "When the retention period after closing the Orchestrator conversation expires, messages and attachments are automatically deleted, including those for tasks without a decision.":
    "Orchestratorの会話を閉じてから保持期間が過ぎると、判定がないタスクも含めてメッセージと添付ファイルを自動で削除します。",
  "Decisions and reasons, input, statistics and agents’ final screens will be kept.":
    "判定と理由、入力、集計、子の最後の画面は残ります。",
  "Messages and attachments are not automatically deleted after the Orchestrator conversation closes. You can delete them manually when needed.":
    "Orchestratorの会話を閉じたあとも、メッセージと添付ファイルを自動では削除しません。必要なときに手動で削除できます。",
  "Expired messages and attachments": "期限を過ぎたメッセージと添付ファイル",
  "Delete manually": "手動で削除",
  "1 task · {size}": "1タスク · {size}",
  "{count} tasks · {size}": "{count}タスク · {size}",
  " (plus {size} of earlier revision requests)":
    "（ほかに以前の差し戻しメッセージ {size}）",
  "Deletion period": "削除対象の期間",
  "Older than 30 days": "30日より前",
  "Older than 90 days": "90日より前",
  "Delete now…": "今すぐ削除…",
  "Change retention to {days} days and delete?":
    "保持期間を{days}日に変更して削除しますか？",
  "Delete expired messages and attachments?":
    "期限を過ぎたメッセージと添付ファイルを削除しますか？",
  "Delete saved messages and attachments?":
    "保存済みのメッセージと添付ファイルを削除しますか？",
  "Cutoff date {date}": "基準日 {date}",
  "(older than 30 days)": "（30日より前）",
  "(older than 90 days)": "（90日より前）",
  "Messages {messages} · Attachments {attachments}":
    "メッセージ {messages}件 · 添付ファイル {attachments}件",
  "Earlier revision request messages will not be deleted.":
    "以前の差し戻しメッセージは削除されません。",
  "Also delete earlier revision request messages":
    "以前の差し戻しメッセージも削除",
  "Revision request messages recorded before this feature was added (protected by default)":
    "この機能より前に記録された差し戻しメッセージ（既定では保護）",
  "This action cannot be undone.": "この操作は元に戻せません。",
  "Deleting…": "削除中…",
  "Deleted {counts} ({size})": "{counts}（{size}）を削除しました",
  "Files that could not be deleted: {count}":
    "削除できなかったファイル {count}件",
  "Deletion targets changed. Review them again.":
    "削除対象が変更されました。もう一度確認してください。",
  Starting: "起動中",
  Waiting: "待機中",
  Approval: "承認待ち",
  Question: "質問",
  "Waiting for answer": "質問待ち",
  Reported: "報告済み",
  Finished: "完了",
  Pending: "判定待ち",
  Accepted: "承認済み",
  Rejected: "不採用",
  Cancelled: "キャンセル",
  Revisions: "差し戻し",
  Added: "追加",
  "No candidate": "候補なし",
  Candidate: "候補",
  Tasks: "タスク",
  Difficulty: "難易度",
  Delegated: "委譲",
  Revise: "差し戻し",
  Handoff: "引き継ぎ",
  You: "あなた",
  Report: "報告",
  Goal: "目標",
  Activity: "履歴",
  Tokens: "トークン",
  "record.time": "時間",
  Output: "出力",
  "Cache hit": "キャッシュヒット",
  "Task {number}": "Task {number}",
  "Difficulty {difficulty}": "難易度 {difficulty}",
  "Revisions {count}": "差し戻し {count}回",
  "{completed} of {total} done": "{total}件中{completed}件完了",
  "{count} Waiting": "待機中 {count}件",
  "{count} Finished": "完了 {count}件",
  "{count} Failed": "失敗 {count}件",
  "{count} Cancelled": "キャンセル {count}件",
  "{count} tokens": "トークン {count}",
  "Tokens (input + output)": "トークン（入力＋出力）",
  "First acceptance": "初回受け入れ",
  Period: "期間",
  "Choose dates": "日付を指定",
  "Start date": "開始日",
  "End date (optional)": "終了日（任意）",
  "X axis": "横軸",
  "Delegating work in a team will leave records here.":
    "Teamで委譲した作業の記録がここに表示されます。",
  "All time": "すべて",
  All: "すべて",
  "7 days": "7日",
  "30 days": "30日",
  "90 days": "90日",
  "Show all": "すべて表示",
  "Show less": "折りたたむ",
  "Your request": "追加の指示",
  "board.activity.started": "開始",
  "board.activity.progressUpdated": "進捗を更新",
  "board.activity.updated": "更新",
  "board.activity.reset": "未開始",
  "board.activity.goalSet": "目標を設定",
  "board.activity.goalUpdated": "目標を変更",
  "Open final screen": "最後の画面を開く",
  "Open orchestrator conversation": "Orchestratorの会話を開く",
  "Edit team": "Teamを編集",
  "No matching records": "条件に合う記録はありません",
  "No plan yet": "Planはまだありません",
  "No agents yet": "子への委譲はまだありません",
  "No team conversation": "Teamを使った会話はありません",
  "Awaiting orchestrator decision": "Orchestratorの判定待ち",
  "Awaiting the orchestrator's answer": "Orchestratorの回答待ち",
  Capacity: "同時実行の上限で待機中",
  Conversation: "会話",
  "Could not load records. Retry.":
    "記録を読み込めませんでした。もう一度お試しください。",
  "Could not load Board": "Boardを読み込めませんでした",
  "Could not load history": "履歴を読み込めませんでした",
  "Could not remove this Host from the list. Retry.":
    "Hostを一覧から削除できませんでした。もう一度お試しください。",
  "Terminals and agents": "TerminalとAgent",
  "Could not prepare the uninstall request":
    "アンインストールを準備できませんでした",
  "Could not save uninstall progress":
    "アンインストールの進行状況を保存できませんでした",
  "CLI hooks": "CLI hooks",
  "iori Host is being uninstalled. Wait for it to finish.":
    "iori Hostをアンインストール中です。完了までお待ちください。",
  "Remove from list": "一覧から削除",
  "Could not stop these processes:": "停止できなかったプロセス:",
  "Remove “{name}” from the list?": "「{name}」を一覧から削除しますか？",
  "Uninstall requested": "アンインストールを開始しました",
  Connecting: "接続中",
  Offline: "オフライン",
  "The connection to the Host timed out.":
    "Hostへの接続がタイムアウトしました。",
  "Loading workspaces": "ワークスペースを読み込み中",
  "Reloading list": "一覧を再読み込み中",
  "Loading terminals": "Terminalを読み込み中",
  "Could not load workspaces.": "ワークスペースの一覧を読み込めませんでした。",
  "Showing the previous list.": "前回の一覧を表示しています。",
  "Checking {name}": "{name}を確認中",
  "{name} is no longer in the list.": "{name}は一覧にありません。",
  Checking: "確認中",
  "Passphrase for {key}": "{key}のパスフレーズ",
  "Uninstall iori Host": "iori Hostをアンインストール",
  "Also delete iori Host saved data": "iori Hostの保存データも削除する",
  Uninstall: "アンインストールする",
  "Could not uninstall iori Host":
    "iori Hostをアンインストールできませんでした",
  "iori Host uninstalled": "iori Hostをアンインストールしました",
  "Uninstalling iori Host": "iori Hostをアンインストール中",
  "Could not finish uninstalling iori Host. Check the failed step, then retry.":
    "iori Hostのアンインストールを完了できませんでした。失敗した処理を確認して、もう一度お試しください。",
  "Stopping Terminals and agents": "TerminalとAgentを停止中",
  "Removing iori CLI hooks": "CLIの設定からioriの項目を削除中",
  "Removing automatic startup": "自動起動の登録を解除中",
  "Removing iori Host program files": "iori Hostのプログラムを削除中",
  "Removing iori Host saved data": "iori Hostの保存データを削除中",
  Command: "コマンド",
  "Host did not respond": "Hostから応答がありませんでした",
  "Host closed the connection without a response":
    "Hostが応答せずに接続を切断しました",
  "SSH connection closed": "SSH接続が切断されました",
  "Invalid release SHA-256":
    "iori Hostのダウンロード情報を確認できませんでした。もう一度お試しください。",
  "Release version does not match this Client":
    "ダウンロードするiori HostのバージョンがこのClientと一致しません。もう一度お試しください。",
  "Missing Linux Host release":
    "Linux用のiori Hostが見つかりませんでした。もう一度お試しください。",
  "Invalid response from the SSH destination":
    "SSHの接続先から正しい応答を受け取れませんでした。もう一度お試しください。",
  "Missing SSH destination information":
    "SSHの接続先を確認できませんでした。もう一度お試しください。",
  "Invalid SSH destination information":
    "SSHの接続先を確認できませんでした。もう一度お試しください。",
  "Cancel the previous SSH connection first":
    "前のSSH接続をキャンセルしてから、もう一度お試しください。",
  "Could not find the user profile":
    "ユーザーのホームフォルダーが見つかりません。",
  "Could not open the SSH input stream":
    "SSHで通信できませんでした。もう一度お試しください。",
  "Could not open the SSH output stream":
    "SSHで通信できませんでした。もう一度お試しください。",
  "Could not open the SSH error stream":
    "SSHで通信できませんでした。もう一度お試しください。",

  Change: "変更",
  Connect: "接続する",
  "Another machine (SSH)": "別のマシン（SSH）",
  "SSH destination": "接続先",
  "Filter SSH destinations": "接続先を絞り込む",
  "Enter manually…": "手動で指定する…",
  "SSH response": "SSHの確認への回答",
  Cancelling: "キャンセル中",
  Allow: "許可する",
  "OpenSSH Client was not found. Install OpenSSH Client and try again.":
    "OpenSSH クライアントが見つかりません。OpenSSH クライアントをインストールして、もう一度お試しください。",
  "OpenSSH Client was not found. Add OpenSSH Client in Windows Settings → Optional features.":
    "OpenSSH クライアントが見つかりません。Windowsの設定の「オプション機能」から「OpenSSH クライアント」を追加してください。",
  "Enter [user@]host or ssh://[user@]host[:port].":
    "[user@]hostまたはssh://[user@]host[:port]の形で入力してください。",
  "Set up iori Host": "iori Hostをセットアップする",
  "Could not check iori Host on this PC.":
    "このPCのiori Hostの状態を確認できませんでした。",
  "Connect with an invitation": "招待で接続する",
  "Add iori Host": "iori Hostを追加する",
  Destination: "インストール先",
  "Register with this iori Host": "このiori Hostに登録する",
  Install: "インストールする",
  "Register this device with the existing iori Host without reinstalling it.":
    "再インストールせずに、このデバイスをこのiori Hostに登録します。",
  "Allow connections from other devices": "ほかのデバイスからの接続を許可する",
  "Windows will ask for administrator approval to allow other devices to connect.":
    "ほかのデバイスからの接続を許可すると、「ユーザー アカウント制御」の確認画面が表示されます。",
  "This PC can connect. To connect from other devices, select “Allow connections from other devices” in Connection settings.":
    "この PCからは接続できます。ほかのデバイスから接続するには、設定の「接続」で「ほかのデバイスからの接続を許可する」を押してください。",
  "Connections from other devices are allowed":
    "ほかのデバイスからの接続は許可済みです",
  "Could not allow connections. This PC can connect. To connect from other devices, select “Allow connections from other devices” in Connection settings.":
    "接続を許可できませんでした。この PCからは接続できます。ほかのデバイスから接続するには、設定の「接続」で「ほかのデバイスからの接続を許可する」を押してください。",
  "Could not download iori Host. Check the connection and retry.":
    "iori Hostをダウンロードできませんでした。接続を確認して、もう一度お試しください。",
  "Could not verify iori Host. Retry downloading.":
    "iori Hostを検証できませんでした。もう一度ダウンロードしてください。",
  "Could not install or start iori Host. Retry the installation.":
    "iori Hostをインストールまたは起動できませんでした。もう一度インストールしてください。",
  "Could not request an invitation from this PC’s Host. Check that it is running and retry.":
    "この PCのHostから招待を取得できませんでした。Hostが起動していることを確認して、もう一度お試しください。",
  "Could not complete registration. Retry registration.":
    "登録を完了できませんでした。もう一度登録してください。",
  "Checking iori Host on this PC": "このPCのiori Hostを確認中",

  Version: "バージョン",
  "Downloading the Host update": "ダウンロード中",
  "Extracting the Host update": "展開中",
  "Preparing the Host update": "更新を準備中",
  "Stopping iori Host": "iori Hostを停止中",
  "Backing up iori Host": "iori Hostをバックアップ中",
  "Replacing iori Host": "iori Hostを入れ替え中",
  "Starting iori Host": "iori Hostを起動中",
  "Restoring iori Host": "iori Hostを復元中",
  "Update to": "更新先のバージョン",
  "Update iori Host": "iori Hostを更新",
  "This iori Host is not running as a service. Uninstall it on the Host machine.":
    "このiori Hostはサービスとして実行されていません。Hostのマシンでアンインストールしてください。",
  "Sort ascending": "昇順に並べ替える",
  "Sort descending": "降順に並べ替える",
  "Restart iori Host": "iori Hostを再起動",
  "Open Client updates": "Clientの更新欄を開く",
  "Preparing confirmation": "準備中",
  Update: "更新する",
  Restart: "再起動する",
  "{name} will be restarted.": "{name}を再起動します。",
  "{name} will be updated from {from} to {to}.":
    "{name}を{from}から{to}に更新します。",
  "All open CLIs and Terminals will stop.":
    "開いているCLIとTerminalはすべて停止します。",
  "Work that will be interrupted": "中断される作業",
  "Stop and restart": "停止して再起動する",
  "Stop and update": "停止して更新",
  "Stop all and update": "すべて停止して更新する",
  "Stop and uninstall": "停止してアンインストールする",
  "Could not update iori Host": "iori Hostを更新できませんでした",
  "Could not restart iori Host": "iori Hostを再起動できませんでした",
  "iori Host updated": "iori Hostを更新しました",
  "iori Host restarted": "iori Hostを再起動しました",
  "Updating iori Host": "iori Hostを更新中",
  "Restarting iori Host": "iori Hostを再起動中",
  "This iori Host is not running as a service. Start it using the installation script to update or restart it here.":
    "このiori Hostはサービスとして実行されていないため、ここから更新・再起動できません。Hostのマシンでインストールスクリプトを実行して起動してください。",
  "The Host could not reach the release source. Retry, or run the installation script on the Host machine.":
    "Hostが配布元に接続できませんでした。もう一度お試しください。または、Hostのマシンでインストールスクリプトを実行して更新してください。",
  "The Host update could not be verified. Retry the update.":
    "Hostの更新を検証できませんでした。もう一度更新してください。",
  "The Host update process exited without leaving a result. Retry the update.":
    "Hostの更新結果を確認できませんでした。もう一度更新してください。",
  "The Host could not download the update. Retry the update.":
    "Hostが更新をダウンロードできませんでした。もう一度更新してください。",
  "The new version of iori Host could not start, so iori Host was returned to the previous version. Saved data is unchanged.":
    "新しいバージョンのiori Hostを起動できなかったため、前のバージョンに戻しました。保存データは変わっていません。",
  "The previous iori Host could not start. Check the service on the Host machine, then reconnect.":
    "前のバージョンのiori Hostも起動できませんでした。Hostのマシンでサービスの状態を確認してから、再接続してください。",
  "The saved data could not be restored. Check the Host and its backup on the Host machine before retrying.":
    "保存データを復元できませんでした。HostのマシンでHostとバックアップの状態を確認してから、もう一度更新してください。",
  "The Host update could not be installed. Check the service on the Host machine, then retry.":
    "Hostの更新をインストールできませんでした。Hostのマシンでサービスの状態を確認して、もう一度お試しください。",
  "Could not restart iori Host. On the iori Host's machine, check that iori Host is running, then try again.":
    "iori Hostを再起動できませんでした。iori Hostのマシンでiori Hostが実行されていることを確認して、もう一度お試しください。",
  "Running Terminals will stop, and work in progress will be lost.":
    "実行中のTerminalは停止し、途中の処理は失われます。",
  "The Host has not reconnected yet. You can keep waiting, or check the service on the Host machine.":
    "Hostにまだ再接続していません。このまま待つか、Hostのマシンでサービスの状態を確認してください。",

  "Update available": "更新があります",
  "Open Updates": "更新を開く",
  "Up to date": "最新",
  "Development versions": "開発バージョン",
  "This WebUI": "このWebUI",
  "1 update available": "1件の更新があります",
  "{n} updates available": "{n}件の更新があります",
  "Update all Hosts": "Hostをすべて更新",
  "Update all": "すべて更新",
  "Update instructions": "更新方法",
  "You’re up to date": "最新のバージョンです",
  "Checked items are up to date.": "確認できた項目は最新です",
  "Offline: {n}": "オフライン {n}件",
  "Could not check for updates.": "更新を確認できませんでした。",
  Updating: "更新中",
  "Ready to restart": "再起動の準備ができました",
  "Restart now": "今すぐ再起動",
  "More actions for {name}": "{name}のその他の操作",
  "Show details": "詳細を表示",
  "{n} conversations": "会話 {n}件",
  "{n} Terminals": "Terminal {n}件",
  "Open Terminals": "開いているTerminal",
  "{host} ({work})": "{host}（{work}）",
  "Update the rest without stopping": "停止せずに残りを更新",
  "Stop and update all": "停止してすべて更新",
  "Standalone binary": "単体実行ファイル",
  "Stop iori-web, replace the executable, then run ./iori-web serve with the same data directory.":
    "iori-webを停止し、実行ファイルを入れ替えて、同じデータフォルダーで ./iori-web serve を実行します。",
  "Choose a Host to enable WebUI": "WebUIを有効にするHostを選ぶ",
  "Install manually on another server using Docker or a standalone binary":
    "別のサーバーにDockerまたは単体実行ファイルで手動インストール",
  "Enable WebUI on a connected Host to use iori from your phone or another browser.":
    "接続中のHostでWebUIを有効にすると、スマートフォンやほかのブラウザからioriを操作できます。",
  "Use on another server": "別のサーバーで使う",
  "Run WebUI on a server without a Host.":
    "HostのないサーバーでWebUIを起動します。",
  "Add a Host to enable WebUI.": "Hostを追加するとWebUIを有効にできます。",
  "Open guide": "ガイドを開く",
  "Set up": "セットアップ",
  "Open Host settings": "Hostの設定を開く",
  "WebUI on {name}": "{name}のWebUI",
  "WebUI connections": "WebUIの接続",
  "Enable WebUI on another Host…": "別のHostでWebUIを有効にする…",
  "{n} registered": "登録済み {n}件",
  "{n} Hosts": "{n}台",
  "Available Hosts": "操作できるHost",
  "On the same machine as the WebUI": "WebUIと同じマシン",
  "You can’t open settings for this Host because it isn’t registered in this Client.":
    "このClientに登録されていないため、Hostの設定を開けません。",
  "Check the WebUI URL": "WebUIのURLを確認",
  "The WebUI URL is not set.": "WebUIのURLが設定されていません。",
  "{name} is offline": "{name}はオフラインです",
  "The WebUI is stopped.": "WebUIは停止しています。",
  "Check connection": "接続を確認",
  "Accepts connections from": "接続の受け付け範囲",
  "Start the WebUI to view registered browsers.":
    "登録済みのブラウザを表示するにはWebUIを起動してください。",
  "There are no registered browsers.": "登録済みのブラウザはありません。",
  "No Hosts have been added yet.": "操作できるHostがまだありません。",
  "To add a Host on another machine, go to Settings → Host in a registered browser.":
    "別のマシンのHostは、登録済みブラウザの「設定」→「Host」から追加できます。",
  "Start the WebUI to view this information.":
    "この情報を表示するにはWebUIを起動してください。",
  Updates: "更新",
  "Receive development versions": "開発バージョンを受け取る",
  "Also update to versions that are still being tested.":
    "テスト中のバージョンにも更新します。",
  "The update could not be verified. Try checking for updates again.":
    "更新を検証できませんでした。もう一度更新を確認してください。",
  "Current version": "現在のバージョン",
  "New version": "新しいバージョン",
  "Release notes": "変更内容",
  "Check for updates": "更新を確認",
  "Also update connected iori Hosts ({count})":
    "接続中のiori Hostも更新する（{count}台）",
  "Restart to update": "再起動して更新",
  "Updating asks for administrator approval.":
    "更新には管理者の承認が必要です。",
  "Cannot update the AppImage in this location. Move it to a folder you can write to, then open it again.":
    "この場所のAppImageは更新できません。書き込み可能なフォルダーへ移動してから、もう一度開いてください。",
  "Cannot store iori's key in the system keyring (Secret Service). Turn on a keyring such as GNOME Keyring or KWallet, then open iori again.":
    "ioriの鍵をOSのキーリング（Secret Service）に保存できません。GNOME KeyringやKWalletなどのキーリングを有効にしてから、ioriをもう一度開いてください。",
  "Unlocking the keyring was cancelled. You can try again.":
    "キーリングのロック解除をキャンセルしました。もう一度お試しください。",
  "To use iori on this device again, reset its registration. You will need to register with each Host again from its invitation.":
    "このデバイスでioriをもう一度使うには、登録をリセットしてください。各Hostには、招待からもう一度登録する必要があります。",
  "Reset registration…": "登録をリセット…",
  "Cannot read iori's key on this device.":
    "このデバイスのioriの鍵を読み込めません。",
  "Reset this device's registration?": "このデバイスの登録をリセットしますか？",
  "This deletes the list of Hosts and the settings saved on this device. To connect to a Host, register again from its invitation.":
    "このデバイスに保存したHostの一覧と設定を削除します。Hostに接続するには、招待からもう一度登録してください。",
  Reset: "リセット",
  "Could not reset this device's registration. Reset it again.":
    "このデバイスの登録をリセットできませんでした。もう一度リセットしてください。",
  "Cannot read iori's key from the system keyring.":
    "OSのキーリングからioriの鍵を読み込めません。",
  "Cannot read iori's key from the macOS Keychain.":
    "macOSのキーチェーンからioriの鍵を読み込めませんでした。",
  "Cannot access the macOS Keychain. You can try again.":
    "macOSのキーチェーンにアクセスできませんでした。もう一度お試しください。",
  "Keychain access was cancelled. You can try again.":
    "キーチェーンへのアクセスがキャンセルされました。もう一度お試しください。",
  "Download and install": "ダウンロードしてインストール",
  "Downloading update": "ダウンロード中",
  "Installing update": "インストール中",
  "Continue installation": "インストールを続ける",
  "You are up to date": "最新のバージョンです",
  "Allow apps from this source in Android settings, then return to continue. If a list of apps appears, select iori.":
    "Androidの設定で「この提供元のアプリを許可」をオンにして、ioriへ戻ってください。アプリの一覧が表示されたときは、ioriを選んでください。",
  "Could not reach the update source. Check your connection and try again.":
    "配布元に接続できませんでした。接続を確認して、もう一度お試しください。",
  "Could not download the update. Try again.":
    "更新をダウンロードできませんでした。もう一度お試しください。",
  "Could not install the update. Try again.":
    "更新をインストールできませんでした。もう一度お試しください。",

  Open: "開く",
  Reopen: "もう一度開く",
  "Could not display this terminal. Reopen it to continue.":
    "Terminalを表示できませんでした。もう一度開いてください。",
  Exit: "終了",
  "The CLI has exited": "CLIが終了しました",
  "Could not resume the CLI. Retry.":
    "CLIを再開できませんでした。もう一度お試しください。",
  Resume: "再開",
  "The CLI was interrupted": "CLIが中断されました",
  "Could not load teams. Retry.":
    "Teamを読み込めませんでした。もう一度お試しください。",
  "Could not start the team. Check its orchestrator CLI settings and try again.":
    "Teamを開始できませんでした。OrchestratorのCLI設定を確認して、もう一度お試しください。",
  "iori receives notifications from connected Hosts.":
    "接続中のHostから通知を受け取ります。",
  "Connected in the background": "バックグラウンドで接続中",
  "Allow only while using the app": "アプリの使用中だけ許可",
  "Allow and keep connected": "許可して接続を維持",
  "To receive notifications while the app is in the background, keep the connection active. This shows one persistent notification and uses battery.":
    "アプリがバックグラウンドにあるときも通知を受け取るには、バックグラウンドで接続を維持してください。通知が常に1件表示され、バッテリーを消費します。",
  "Receive notifications": "通知を受け取る",
  "Receive push notifications in this browser":
    "このブラウザでプッシュ通知を受け取る",
  "Choose which notifications to receive.": "受け取る通知を選んでください。",
  "Connect over HTTPS to receive push notifications.":
    "プッシュ通知を受け取るには、HTTPSで接続してください。",
  "This browser doesn’t support push notifications.":
    "このブラウザはプッシュ通知に対応していません。",
  "Allow notifications for this site in your browser settings.":
    "ブラウザの設定で、このサイトの通知を許可してください。",
  "Allow notifications for iori in your device settings.":
    "デバイスの設定で、ioriの通知を許可してください。",
  "Setting up notifications": "通知を設定中",
  "Turning off notifications": "通知を停止中",
  "Could not set up notifications.": "通知を設定できませんでした。",
  "Could not turn off notifications.": "通知を停止できませんでした。",
  "Allow OS notifications": "OSの通知を許可",
  "Keep connected in the background": "バックグラウンドで接続を維持",
  "Waiting for approval": "承認待ち",
  "Completion notifications": "完了の通知",
  "Attention notifications": "Attentionの通知",
  "Notify about repeated output (Experimental)":
    "出力の繰り返しを通知 (実験的)",
  "Work won’t be interrupted automatically.": "処理は自動で中断されません。",
  "Repeated output": "出力の繰り返し",
  "The CLI is repeating the same output.":
    "CLIが同じ内容を繰り返し出力しています。",
  "{value1} notification": "通知 {value1}件",
  "{value1} notifications": "通知 {value1}件",
  "No remotes. Add a remote in a Terminal.":
    "リモートはありません。Terminalでリモートを追加してください。",
  "Needs input": "入力待ち",
  Unread: "未読",
  "{count} unread": "未読 {count}",
  "{count} unread above": "未読 {count}（上へ移動）",
  "{count} unread below": "未読 {count}（下へ移動）",
  Failed: "失敗",
  "Exit when the window closes": "ウィンドウを閉じたら終了する",
  "When the app is closed": "アプリを閉じているとき",
  "Don't receive": "受け取らない",
  UnifiedPush: "UnifiedPush",
  "Receive through a UnifiedPush app, even outside your LAN or VPN. Notification contents are encrypted.":
    "LAN・VPNの外でも、UnifiedPushのアプリを通して受け取ります。通知の内容は暗号化されます。",
  "UnifiedPush app": "UnifiedPushのアプリ",
  "Install a UnifiedPush app such as ntfy, then open it once.":
    "ntfyなどのUnifiedPushのアプリをインストールして、そのアプリを一度起動してください。",
  "UnifiedPush apps": "UnifiedPushのアプリの一覧",
  "Couldn't register with {app}. Open {app} and check its settings.":
    "{app}で登録できませんでした。{app}を開いて設定を確認してください。",
  "Couldn't register with {app}. Connect to the internet and try again.":
    "{app}で登録できませんでした。インターネットに接続して、もう一度お試しください。",
  "Turned off because no UnifiedPush app was found.":
    "UnifiedPushのアプリが見つからないため、オフにしました。",
  "Turned off because {app} removed the registration.":
    "{app}で登録が解除されたため、オフにしました。",
  "{host}'s iori Host doesn't support UnifiedPush notifications. Update iori Host.":
    "{host}のiori HostはUnifiedPushの通知に対応していません。iori Hostを更新してください。",
  Notifications: "通知",
  General: "一般",
  Attention: "Attention",
  Idle: "待機中",
  Done: "完了",
  Stopped: "停止",
  Teams: "Teams",
  Automations: "Automations",
  Records: "Records",
  "AI Agents": "AI Agents",
  "Add CLI": "CLIを追加",
  Name: "名前",
  "Launch command": "起動コマンド",
  Views: "ビュー",
  "Recent conversations": "最近の会話",
  "Already open": "タブで開いています",
  "Could not load conversations. Retry.":
    "会話を読み込めませんでした。もう一度お試しください。",
  "Could not load CLIs. Retry.":
    "CLIの一覧を読み込めませんでした。もう一度お試しください。",

  Keyboard: "キーボード",
  "Key band": "キーバー",
  "Show button names": "ボタンの名前を表示",
  Live: "直接",
  Batch: "まとめて",
  Phone: "スマートフォンの幅",
  Desktop: "PCの幅",
  "Swipe up": "上スワイプ",
  "Swipe up on a key to send its assigned key.":
    "キーを上にスワイプして、割り当てたキーを送信してください。",
  "Reset to defaults": "既定に戻す",
  "Drag to reorder": "ドラッグして並べ替え",
  Remove: "削除",
  "Add a key": "キーを追加",
  Key: "キー",
  "Special key": "特殊キー",
  "Typed character": "文字を入力",
  Modifiers: "修飾キー",
  Text: "テキスト",
  "Send Enter": "最後にEnterを送信",
  Add: "追加",
  "Enter one key or one text string.":
    "キーか文字列のどちらか1つを入力してください。",
  "This key cannot be sent to a terminal.":
    "このキーはTerminalに送信できません。",
  "Close tab": "タブを閉じる",
  "Close pane": "ペインを閉じる",
  "Show key": "キーを表示",
  "Hide key": "キーを非表示",
  "Collapse {name}": "{name}を折りたたむ",
  "Expand {name}": "{name}を展開",
  "Start in {name}": "{name}で開始",
  "New tab": "新しいタブ",
  "Resize sidebar": "サイドバーの幅を変更",
  "Toggle sidebar": "サイドバーの表示を切り替える",
  "Open a folder with Add folder in the sidebar.":
    "サイドバーの「フォルダーを追加」から、フォルダーを開いてください。",
  "No shells on this Host": "このHostで使えるシェルはありません。",
  "Discard invitation input?": "入力した招待を破棄しますか？",
  "Your invitation input will be cleared.":
    "入力した招待コードは消去されます。",
  "Keep editing": "編集を続ける",
  Discard: "破棄する",
  "This Host is already registered": "このHostはすでに登録済みです",
  "This device is already registered with this Host. You don't need to register again unless its address or this device's name changed.":
    "このデバイスはすでにこのHostに登録されています。接続先やデバイス名を変更する場合だけ更新してください。",
  "This iori-web server is already registered with this Host and shared by all browsers. To use iori from another browser, invite it from Settings → Browsers. Continue only if you want to update the Host address or device name.":
    "このiori-webサーバーはすでにこのHostに登録されており、すべてのブラウザで共有されています。別のブラウザから使う場合は「設定」→「ブラウザ」から招待してください。接続先やデバイス名を変更する場合だけ更新してください。",
  "Open this Host": "このHostを開く",
  "Update address or device name": "接続先やデバイス名を更新する",
  "Update registration": "接続先と登録を更新する",
  "Run iori-host invite on the Host or choose Settings → Host → the target Host → Devices → Invite a new device on a registered device.":
    "Hostでiori-host inviteを実行するか、登録済みのデバイスで「設定」→「Host」→対象のHost→「デバイス」→「新しいデバイスを招待する」を選んでください。",
  "Scan the QR code or paste the invitation code.":
    "QRコードを読み取るか、招待コードを貼り付けてください。",
  "Paste the invitation code below.": "招待コードを下に貼り付けてください。",
  "Could not load the list of Hosts. Try again.":
    "Hostの一覧を読み込めませんでした。もう一度お試しください。",
  "iori-web device name": "iori-webのデバイス名",
  "This iori-web server’s registration with {host} was revoked.":
    "{host}でこのiori-webサーバーの登録が解除されました。",
  "This device’s registration with {host} was revoked.":
    "{host}でこのデバイスの登録が解除されました。",
  "Showing content from {n} minute ago": "{n}分前の内容を表示しています",
  "Showing content from {n} minutes ago": "{n}分前の内容を表示しています",
  "Access to iori-web was denied. Check the address you used to open iori-web.":
    "iori-webへのアクセスが拒否されました。iori-webを開いたアドレスを確認してください。",
  "The server could not complete the request. Try again later.":
    "サーバーで処理を完了できませんでした。しばらくしてからもう一度お試しください。",
  "The invitation code or device name is too long. Check both and try again.":
    "招待コードまたはデバイス名が長すぎます。入力内容を確認して、もう一度お試しください。",
  "This browser’s registration may have expired, been revoked, or changed in another tab. Reload the page. If needed, register again with a new invitation.":
    "このブラウザの登録期限が切れたか、登録が解除されたか、別のタブで登録が変更された可能性があります。ページを再読み込みしてください。必要に応じて新しい招待コードで再登録してください。",
  // eslint-disable-next-line iori/no-unknown-display -- The browser blocks these features outside a secure context.
  "This connection is not encrypted. Camera QR scanning and push notifications are unavailable. Clipboard access may also be restricted. Use HTTPS to protect your data.":
    "通信が暗号化されていません。カメラでのQRコードの読み取りとプッシュ通知は使用できません。クリップボードへのアクセスも制限される場合があります。データを保護するため、HTTPSで接続してください。",
  "Scan an iori Host invitation QR code. Choose Cancel to paste the invitation code instead.":
    "iori Hostの招待用QRコードを読み取ってください。招待コードを貼り付けるには「キャンセル」を選んでください。",
  "Could not create the QR code. Copy the invitation code below.":
    "QRコードを作成できませんでした。下の招待コードをコピーしてください。",
  "Enlarge browser invitation QR code": "ブラウザの招待用QRコードを拡大",
  "Enlarge Host invitation QR code": "Hostの招待用QRコードを拡大",
  "Could not load data from iori-web. Check your connection and try again.":
    "iori-webからデータを読み込めませんでした。接続を確認して、もう一度お試しください。",
  "Could not check iori Host on this Mac.":
    "この Macのiori Hostの状態を確認できませんでした。",
  "Checking iori Host on this Mac": "この Macのiori Hostを確認中",
  "Could not request an invitation from this Mac’s Host. Check that it is running and retry.":
    "この MacのHostから招待を取得できませんでした。Hostが起動していることを確認して、もう一度お試しください。",
  "Setup will continue after closing.": "閉じてもセットアップは続きます。",
  "Setup cancelled.": "セットアップをキャンセルしました。",
  "Setup over SSH does not support {platform}. Linux x64 and Windows x64 are supported.":
    "SSHでのセットアップは{platform}に対応していません。対応しているのはLinux x64とWindows x64です。",
  "Updated iori Host on {host} and registered this device.":
    "{host}のiori Hostを更新し、このデバイスを登録しました。",
  "The SSH user": "SSHユーザー",
  "Sign in to {host} with the account used for SSH, then select “Register with this iori Host”.":
    "SSH接続に使ったアカウントで{host}にサインインしてから、「このiori Hostに登録する」を押してください。",
  "This device cannot connect to iori Host on {host}. Check that the firewall allows incoming connections, then retry.":
    "このデバイスから{host}のiori Hostに接続できません。ファイアウォールで受信が許可されているか確認してから、もう一度お試しください。",
  "The SSH connection to {host} was lost. Retry.":
    "{host}とのSSH接続が切断されました。もう一度お試しください。",
  Passphrase: "パスフレーズ",
  "{host} password": "{host}のパスワード",
  "Could not sign in to {host}. Check the password and enter it again.":
    "{host}にログインできませんでした。パスワードを確認して、もう一度入力してください。",
  "SSH authentication is required to check the result.":
    "結果を確認するにはSSH認証が必要です。",
  "Could not delete the tokens for these sites. Revoke each token on its site, then delete it from Keychain.":
    "次のサイトのトークンを削除できませんでした。各サイトでトークンを無効にしてから、キーチェーンから削除してください。",
  "Restart your Mac, then delete this folder.":
    "Macを再起動してから、このフォルダーを削除してください。",
  "All open CLIs and Terminals will stop. You can resume a conversation later if the CLI supports resuming and the conversation ID was saved.":
    "開いているCLIとTerminalはすべて停止します。再開に対応したCLIで会話IDが保存されている場合は、後で会話を再開できます。",
  "Download the Host update": "Hostの更新をダウンロード",
  "Prepare the Host update": "Hostの更新を準備",
  "Stop iori Host": "iori Hostを停止",
  "Back up iori Host": "iori Hostをバックアップ",
  "Replace iori Host": "iori Hostを入れ替え",
  "Restore iori Host": "iori Hostを復元",
  "{name} will be updated to {to}.": "{name}を{to}に更新します。",
  "Checking for updates": "更新を確認中",
  "Choose Add to Home Screen in the Share menu, turn on Open as Web App, then open iori from the Home Screen.":
    "共有メニューで「ホーム画面に追加」を選び、「ウェブアプリとして開く」をオンにして、ホーム画面からioriを開いてください。",
  "Could not check notification settings.": "通知設定を確認できませんでした。",
  "Could not save notification settings.": "通知設定を保存できませんでした。",
  "Depending on your browser, notifications go through servers operated by Apple, Google, or other providers. Notification content is encrypted. Notifications may show part of a conversation.":
    "ブラウザに応じて、AppleやGoogleなどのサーバーを経由します。通知の内容は暗号化されます。通知に会話の一部が表示されることがあります。",
  "Could not check UnifiedPush settings.":
    "UnifiedPushの設定を確認できませんでした。",
  "Receive notifications from connected Hosts. Shows one ongoing notification and uses battery.":
    "接続中のHostから通知を受け取ります。通知が常に1件表示され、バッテリーを消費します。",
  "Choose “Edit team” to set candidates.":
    "「Teamを編集」で候補を設定してください。",
  "Connect to a Host": "Hostに接続する",
  Invitation: "招待コード",
  "Register this browser": "このブラウザを登録",
  "This will register this browser. To use another browser, copy the link and open it there.":
    "登録するのはこのブラウザです。別のブラウザで使う場合は、リンクをコピーしてそのブラウザで開いてください。",
  "Could not copy. Copy the full URL from the address bar and open it in the browser you want to use.":
    "コピーできませんでした。アドレス欄からURL全体をコピーして、使いたいブラウザで開いてください。",
  "This browser could not stay signed in. Check your cookie and reverse proxy settings, then try again with a new invitation.":
    "このブラウザでログイン状態を保持できませんでした。Cookieとリバースプロキシの設定を確認し、新しい招待でやり直してください。",
  "In iori Client, open Mobile and WebUI and choose Invite a new browser.":
    "iori Clientの「モバイルとWebUI」で「新しいブラウザを招待する」を選んでください。",
  "Other ways to get an invitation": "その他の招待方法",
  "In a registered browser, choose Settings → Browsers → Invite a new browser.":
    "登録済みのブラウザで「設定」→「ブラウザ」→「新しいブラウザを招待する」を選びます。",
  "For a manual setup, run iori-web invite on the server. For Docker, run it in the running container.":
    "手動でセットアップした場合は、サーバーで iori-web invite を実行します。Dockerの場合は起動中のコンテナーで実行します。",
  "This invitation link is for another WebUI. Check the destination.":
    "この招待リンクは別のWebUI用です。接続先を確認してください。",
  "This browser is already registered. Open the invitation link in the browser you want to register.":
    "このブラウザは登録済みです。招待リンクは登録するブラウザで開いてください。",
  "This browser is registered. To receive push notifications, tap Share → Add to Home Screen in Safari, turn on Open as Web App, tap Add, then open iori from the Home Screen.":
    "このブラウザを登録しました。プッシュ通知を受け取るには、Safariの「共有」→「ホーム画面に追加」で「ウェブアプリとして開く」をオンにして「追加」をタップし、ホーム画面からioriを開いてください。",
  "This browser is registered. To use it as an app, install iori from the Chrome menu.":
    "このブラウザを登録しました。アプリとして使うには、Chromeのメニューからioriをインストールしてください。",
  "Host invitation code": "Hostの招待コード",
  "Device name": "デバイス名",
  "web.Register": "登録",
  "This connection is not encrypted. Use HTTPS to protect your data.":
    "通信が暗号化されていません。データを保護するため、HTTPSでの接続をおすすめします。",
  "This invitation cannot be used. Create a new invitation.":
    "この招待コードは使えません。新しい招待コードを発行してください。",
  "Too many registration attempts. Try again later.":
    "登録の試行回数が上限に達しました。しばらくしてからもう一度お試しください。",
  "Could not register this browser. Check the invitation and device name.":
    "このブラウザを登録できませんでした。招待コードとデバイス名を確認してください。",
  "Could not connect to iori-web. Check your connection and try again.":
    "iori-webに接続できませんでした。接続を確認して、もう一度お試しください。",
  "Disconnected from iori-web.": "iori-webから切断されました。",
  "This page and iori-web use different versions. Copy any unsaved drafts before reloading.":
    "このページとiori-webのバージョンが異なります。未保存の下書きをコピーしてから、ページを再読み込みしてください。",
  "Reload page": "ページを再読み込み",
  "Add Host": "Hostを追加",
  "Update ({count})": "更新する（{count}台）",
  "Save all": "すべて保存",
  Contents: "目次",
  "This workspace is no longer available.":
    "このワークスペースは利用できなくなりました。",
  Relay: "Relay",
  "Change WebUI URL…": "WebUIのURLを変更…",
  "Change WebUI URL": "WebUIのURLを変更",
  "WebUI uninstalled": "WebUIをアンインストールしました",
  "To remove the Tailscale Serve forwarding rule, run this command in a terminal on {hostName}.":
    "Tailscale Serveの転送を解除するには、{hostName}のターミナルで次のコマンドを実行してください。",
  "Reload page?": "ページを再読み込みしますか？",
  "Could not check the WebUI": "WebUIを確認できませんでした",
  "Could not remove the WebUI from the list. Try again.":
    "一覧から削除できませんでした。もう一度お試しください。",
  "I use a dedicated hostname for this WebUI or manage and trust all other HTTPS services on this hostname":
    "WebUI専用のホスト名を使うか、同じホスト名のほかのHTTPSサービスをすべて管理し、信頼しています",
  "Install Tailscale on the server and your smartphone.":
    "サーバーとスマートフォンにTailscaleをインストールしてください。",
  "You can also choose Mobile and WebUI → Add this Host in iori Client.":
    "iori Clientの「モバイルとWebUI」から「このHostを追加」も選べます。",
  "Switch to background forwarding (--bg) to install the WebUI.":
    "バックグラウンド転送（--bg）へ変更するとインストールできます。",
  "Could not change the WebUI URL. Try again.":
    "WebUIのURLを変更できませんでした。もう一度お試しください。",
  "The Host, manually installed WebUI, linger and other forwarding settings won’t change.":
    "Host、手動でインストールしたWebUI、linger、ほかの転送設定は変更しません。",
  "The WebUI may stop after you sign out. Run this command in a terminal on {hostName} to keep it running after you sign out. You can also set this up later.":
    "ログアウト後に停止する可能性があります。{hostName}のターミナルで次のコマンドを実行すると、ログアウト後も動き続けます。あとから設定することもできます。",
  "The WebUI will stop when you sign out. Run this command in a terminal on {hostName} to keep it running after you sign out. You can also set this up later.":
    "ログアウトするとWebUIが停止します。{hostName}のターミナルで次のコマンドを実行すると、ログアウト後も動き続けます。あとから設定することもできます。",
  "This forwarding will stop when you close the terminal.":
    "この転送はターミナルを閉じると停止します。",
  "Mobile and WebUI": "モバイルとWebUI",
  "Register a browser": "ブラウザを登録",
  "Use on a smartphone…": "スマートフォンで使う…",
  "How to access the WebUI": "WebUIへのアクセス方法",
  "Tailscale Serve (recommended)": "Tailscale Serve（おすすめ）",
  "Install and invite": "インストールして招待",
  "Set up WebUI": "WebUIのセットアップ",
  "My HTTPS URL": "自分のHTTPS URL",
  "Download Tailscale": "Tailscaleをダウンロード",
  "Could not read the Tailscale status. Make sure Tailscale is running, then check again.":
    "Tailscaleの状態を読み取れませんでした。Tailscaleが起動しているか確認してから、もう一度確認してください。",
  "Enable HTTPS Certificates in the DNS settings of the Tailscale admin console, then run this command in a terminal on {hostName}.":
    "Tailscale管理画面のDNS設定でHTTPS Certificatesを有効にしてから、{hostName}のターミナルで次のコマンドを実行してください。",
  "Sign in to Tailscale, then check again.":
    "Tailscaleにサインインしてから、もう一度確認してください。",
  "Could not read Tailscale Serve settings. Check that you can run tailscale serve status.":
    "Tailscale Serveの設定を読み取れませんでした。tailscale serve statusを実行できるか確認してください。",
  "iori won’t change your Tailscale settings.":
    "Tailscaleの設定は変更しません。",
  "Run this command in a terminal on {hostName}, then check again.":
    "{hostName}のターミナルで次のコマンドを実行してから、もう一度確認してください。",
  "The machine name in the certificate will be public.":
    "証明書に含まれるマシン名は公開されます。",
  "This URL is public on the internet through Funnel. Disable Funnel, then check again.":
    "このURLはFunnelでインターネットに公開されています。Funnelを無効にしてから、もう一度確認してください。",
  "Browsers may share sign-in cookies across ports on the same hostname. Use a dedicated hostname or another server if you don’t trust every service.":
    "同じホスト名では、ポートが異なってもブラウザのログイン情報（Cookie）が共有される場合があります。すべてのサービスを信頼できない場合は、専用のホスト名か別のサーバーを使ってください。",
  "I manage and trust the other HTTPS services on this host":
    "同じホスト上の他のHTTPSサービスも自分で管理・信頼している",
  "Copy command": "コマンドをコピー",
  "Check again": "もう一度確認",
  "HTTPS URL": "HTTPS URL",
  "Reverse proxy": "リバースプロキシ",
  "Same machine": "同じマシン",
  "Another machine": "別のマシン",
  "Check the confirmation above to continue.":
    "上の確認にチェックを入れてから続行してください。",
  "The WebUI accepts connections on all IPv4 addresses. Traffic to the forwarding address uses HTTP, so allow only the reverse proxy in the firewall.":
    "WebUIはすべてのIPv4アドレスで接続を受け付けます。転送先までの通信はHTTPのため、ファイアウォールでリバースプロキシからの接続だけを許可してください。",
  "Enter an HTTPS URL without credentials, a path, a query or a fragment.":
    "認証情報、パス、クエリ、フラグメントを含まないHTTPS URLを入力してください。",
  "Forward to this address. Keep the Host header, enable WebSockets for /ws and limit access to a trusted LAN or VPN.":
    "リバースプロキシで次のアドレスに転送してください。Hostヘッダーを維持し、/wsのWebSocketを有効にして、信頼できるLANやVPNからの接続だけを許可してください。",
  "Copy URL": "URLをコピー",
  "Every browser registered with this WebUI can control this Host.":
    "このWebUIに登録したすべてのブラウザから、このHostを操作できます。",
  "Other devices can control this Host through the WebUI even when only this PC can connect directly.":
    "この PCからの接続に制限していても、WebUIを通じてほかのデバイスから操作できます。",
  Verifying: "検証中",
  Configuring: "設定中",
  "Scan the QR code with your phone’s camera.":
    "スマートフォンのカメラでQRコードを読み取ります。",
  "Enter a device name on the page that opens and select Register.":
    "開いたページでデバイス名を入力し、「登録」を選びます。",
  "Invited browsers can control all Hosts added to this WebUI. Keep the invitation code private.":
    "招待したブラウザから、追加したすべてのHostを操作できます。招待コードはほかの人に見せないでください。",
  "All browsers and Home Screen apps using this registration will disconnect.":
    "同じ登録を使うブラウザとホーム画面のアプリがすべて切断されます。",
  "Issue invitation code": "招待コードを発行",
  "Valid once for 10 minutes. Expires at {time}.":
    "発行から10分間、1回限り有効です。{time}に期限が切れます。",
  "Copy invitation code": "招待コードをコピー",
  "Cancel invitation": "招待を取り消す",
  "Invitation cancelled.": "招待を取り消しました。",
  "Could not cancel the invitation. Retry.":
    "招待を取り消せませんでした。もう一度お試しください。",
  "Could not check the registration. Retrying.":
    "登録を確認できませんでした。再試行中です。",
  "A running WebUI will restart. You may need to add it to your home screen and register your browsers again.":
    "実行中のWebUIは再起動します。ホーム画面への追加やブラウザの登録をやり直す必要がある場合があります。",
  "Uninstall…": "アンインストール…",
  "Uninstall the WebUI?": "WebUIをアンインストールしますか？",
  "Browsers will lose access to this WebUI.":
    "ブラウザからこのWebUIに接続できなくなります。",
  "Also delete WebUI data": "WebUIのデータも削除",
  "All WebUI registrations, keys, settings and drafts will be permanently deleted.":
    "WebUIの登録、鍵、設定、下書きをすべて削除します。元に戻せません。",
  "WebUI URL": "WebUIのURL",
  "Connected to this WebUI.": "このWebUIに接続できました。",
  "Another service responded or the Host header was not forwarded correctly. Check the forwarding address and reverse proxy settings.":
    "別のサービスが応答したか、Hostヘッダーが正しく転送されていません。転送先とリバースプロキシの設定を確認してください。",
  "Could not establish a secure connection. Check the HTTPS certificate.":
    "安全な接続を確立できませんでした。HTTPS証明書を確認してください。",
  "Could not reach the WebUI. Check the network and forwarding address.":
    "WebUIに接続できませんでした。ネットワークと転送先を確認してください。",
  "This URL redirects to another page. Use the direct URL of the WebUI.":
    "別のページに転送されます。WebUIに直接接続できるURLを指定してください。",
  "Add this Host": "このHostを追加",
  "Registered at": "登録日時",
  "Could not check the WebUI status.": "WebUIの状態を確認できませんでした。",
  "Could not download the WebUI. Check your connection and retry.":
    "WebUIをダウンロードできませんでした。接続を確認して再試行してください。",
  "Could not verify the WebUI. Retry downloading.":
    "WebUIを検証できませんでした。もう一度ダウンロードしてください。",
  "Could not set up the WebUI. Try again.":
    "WebUIをセットアップできませんでした。もう一度お試しください。",
  "The port is in use. Close the app using it and try again.":
    "ポートが使用中です。使用中のアプリを閉じてから、もう一度お試しください。",
  "Could not update the WebUI. Retry.":
    "WebUIを更新できませんでした。もう一度お試しください。",
  "Could not start the WebUI. Retry.":
    "WebUIを起動できませんでした。もう一度お試しください。",
  "Could not stop the WebUI. Retry.":
    "WebUIを停止できませんでした。もう一度お試しください。",
  "Could not restart the WebUI. Retry.":
    "WebUIを再起動できませんでした。もう一度お試しください。",
  "Could not uninstall the WebUI. Retry.":
    "WebUIをアンインストールできませんでした。もう一度お試しください。",
  "Could not add this Host. Try again.":
    "Hostを追加できませんでした。もう一度お試しください。",
  "The Host rejected the invitation. Try again.":
    "Hostが招待を受け付けませんでした。もう一度お試しください。",
  "webSetup.updateAvailable": "更新あり",
  "webSetup.update": "更新",
  "webSetup.start": "起動",
  "webSetup.newInvitation": "新しい招待を作成",
  Browsers: "ブラウザ",
  "Registered browsers": "登録済みのブラウザ",
  "This browser": "このブラウザ",
  "Last used": "最終使用日時",
  "Invite a new browser": "新しいブラウザを招待する",
  "Scan the QR code with your phone’s camera to open.":
    "スマートフォンのカメラでQRコードを読み取って開けます。",
  "Invitation link": "招待リンク",
  "Copy link": "リンクをコピー",
  "Could not load the list of browsers. Retry.":
    "ブラウザの一覧を読み込めませんでした。もう一度お試しください。",
  "Could not create the invitation. Retry.":
    "招待を発行できませんでした。もう一度お試しください。",
  "No registered browsers will remain. To use the WebUI again, run iori-web invite on the server to create a new invitation.":
    "登録済みのブラウザがなくなるため、再度使うにはサーバーで iori-web invite を実行して招待を発行し直す必要があります。",
  Continue: "次へ",
  "Scan QR code": "QRコードを読み取る",
  "Scan the Host’s QR code with your camera.":
    "カメラでHostのQRコードを読み取ってください。",
  "Scan the browser invitation QR code with your camera.":
    "カメラでブラウザの招待用QRコードを読み取ってください。",
  "Scan a browser invitation QR code for this iori-web.":
    "このiori-webのブラウザの招待用QRコードを読み取ってください。",
  "Starting camera": "カメラを起動中",
  "Allow camera access in your browser settings, or paste the invitation instead.":
    "ブラウザの設定でカメラへのアクセスを許可するか、招待コードを貼り付けてください。",
  "Could not start the camera. Paste the invitation instead.":
    "カメラを起動できませんでした。招待コードを貼り付けてください。",
  "Camera QR scanning requires HTTPS. Paste the invitation instead.":
    "カメラでのQRコード読み取りにはHTTPSが必要です。招待コードを貼り付けてください。",
  "Confirm registration": "登録の確認",
  Host: "Host",
  Address: "接続先",
  "This device’s name": "このデバイスの名前",
  "Name for this iori-web shown in the Host’s device list. Shared across all registered browsers.":
    "Hostのデバイス一覧に表示される、このiori-webの名前です。登録済みのすべてのブラウザで共有されます。",
  Register: "登録する",
  Back: "戻る",
  Connected: "接続済み",
  "Reconnecting…": "再接続中",
  Reconnect: "再接続",
  Devices: "デバイス",
  Connection: "接続",
  "Host display name": "Hostの表示名",
  "Shown on all registered devices and in new invitations.":
    "登録済みのすべてのデバイスと新しい招待に表示されます。",
  "Default ({name})": "既定（{name}）",
  "Clear the field and save to use the default name.":
    "空欄で保存すると既定の名前に戻ります。",
  "Saving will restore “{name}”.": "保存すると「{name}」に戻ります。",
  "Enter a display name of {max} characters or fewer.":
    "表示名は{max}文字以内で入力してください。",
  "The display name contains control characters. Retype the name.":
    "表示名に制御文字は使用できません。名前を入力し直してください。",
  "The display name changed to “{name}”. Saving will overwrite it.":
    "表示名が「{name}」に変更されました。保存すると上書きします。",
  "Update iori Host to change the display name.":
    "表示名を変更するには、iori Hostを更新してください。",
  "This device": "このデバイス",
  New: "新規",
  "If this device is an iori-web server, all browsers using it will lose access to this Host.":
    "このデバイスがiori-webの場合は、それを使うすべてのブラウザがこのHostに接続できなくなります。",
  "Invite a device to connect to this Host. To add a browser, open Browsers in Settings.":
    "このHostに接続するデバイスを招待します。ブラウザを追加するには、設定の「ブラウザ」を開いてください。",
  "An invitation can be used once within 10 minutes of creation. A new invitation invalidates the previous one for this Host.":
    "招待は発行から10分以内に1回だけ使えます。新しく発行すると、このHostの前の招待は無効になります。",
  "Reconnect to this Host to create an invitation.":
    "招待を発行するには、このHostに再接続してください。",
  "A registered browser can control all Hosts registered with this iori-web server. Invite only browsers you trust.":
    "登録したブラウザから、このiori-webに登録されたすべてのHostを操作できます。信頼できるブラウザだけを招待してください。",
  "Each invitation can be used once within 10 minutes of creation. Creating a new invitation does not invalidate previous invitations.":
    "各招待は発行から10分以内に1回だけ使えます。新しく発行しても、前の招待は無効になりません。",
  "Revoke this browser’s registration?": "このブラウザの登録を解除しますか？",
  "Revoke the registration for “{name}”?": "「{name}」の登録を解除しますか？",
  "The browser will disconnect immediately and stop receiving push notifications. Any unused invitations it issued will become invalid. To use iori in that browser again, register it with a new invitation.":
    "ブラウザの接続をすぐに切断し、プッシュ通知を停止します。そのブラウザで発行した未使用の招待は無効になります。再びioriを使うには、新しい招待コードで再登録してください。",
  "Devices registered with this Host share these settings. Changing them briefly disconnects the devices and other Hosts on this Client. They reconnect automatically.":
    "このHostに登録したデバイスで設定を共有します。変更すると、接続中のデバイスとこのClientのほかのHostが一時的に切断され、自動で再接続します。",
  "Only this PC can connect. Relay settings take effect when you allow connections from other devices.":
    "現在はこの PCからのみ接続できます。ほかのデバイスからの接続を許可すると、Relayの設定が有効になります。",
  "Relay settings take effect when you allow connections from other devices in iori on the PC running the Host.":
    "Hostが動いているPCのioriでほかのデバイスからの接続を許可すると、Relayの設定が有効になります。",
  "On the PC running the Host, open Connection settings in iori and select “Allow connections from other devices”.":
    "Hostが動いているPCのioriで、設定の「接続」から「ほかのデバイスからの接続を許可する」を選んでください。",
  "With HTTP, the Relay access token is sent without encryption. Use HTTPS to protect it.":
    "HTTPではRelayのアクセストークンが暗号化されずに送信されます。トークンを保護するにはHTTPSを使ってください。",
  "Could not save Relay settings. Reconnect to this Host and try again.":
    "Relayの設定を保存できませんでした。このHostに再接続して、もう一度お試しください。",
  "No available shells were found on this Host.":
    "このHostで使用できるシェルが見つかりませんでした。",
  "Only this browser will disconnect from the Host and remove it from its list. Saved connection information stays in iori-web. Device registrations, data and programs on the Host stay unchanged. To use this Host again, connect with an invitation.":
    "このブラウザの一覧からHostを削除し、このブラウザからの接続を終了します。ほかのブラウザの一覧には影響しません。iori-webに保存した接続情報と、Host側のデバイス登録・データ・プログラムは残ります。このHostをまた使うときは、招待で接続してください。",
  "This removes the Host from this device’s list and ends the connection. Saved connection information stays on this device. Device registrations, data and programs on the Host stay unchanged. To use this Host again, connect with an invitation.":
    "このデバイスの一覧からHostを削除し、接続を終了します。このデバイスに保存した接続情報と、Host側のデバイス登録・データ・プログラムは残ります。このHostをまた使うときは、招待で接続してください。",
  "Back to the settings list": "設定の一覧に戻る",
  "Could not load workspaces. Try again.":
    "ワークスペースを読み込めませんでした。もう一度お試しください。",
  "Exit when the main window closes": "メインウィンドウを閉じたら終了する",
  "When this is off, iori keeps running in the notification area.":
    "オフの場合、ioriは通知領域で実行を続けます。",
  "Completion and failure notifications": "完了と失敗の通知",
  "Could not set up notifications. Try again.":
    "通知を設定できませんでした。もう一度お試しください。",
  "Right-click in Terminal and CLI screens":
    "TerminalとCLIの画面での右クリック",
  "Show PR and CI status in the sidebar": "サイドバーにPRとCIの状態を表示",
  "Available for Files, Git, file, and folder tabs.":
    "Files、Git、ファイル、フォルダーのタブで使用できます。",
  "Enter a token with read:repository and read:issue permissions. Add read:user to show the account name and run automations from issues. Creating PRs in iori or through an Agent also requires write:repository.":
    "read:repositoryとread:issueの権限を持つトークンを入力してください。アカウント名の表示とIssueからのAutomationの実行にはread:userを追加してください。画面やAgentからPRを作成するには、write:repositoryも必要です。",
  "This Host can't use the macOS Keychain, so the token is saved in a file in the Host's data folder that only this user can read.":
    "このHostではキーチェーンを使えないため、トークンはHostのデータフォルダー内の、このユーザーだけが読み取れるファイルに保存します。",
  "Forgejo and Gitea": "Forgejo・Gitea",
  "Remove token": "トークンを削除",
  "The macOS Keychain did not accept the token, so it is kept in a file in the Host's data folder that only this user can read.":
    "キーチェーンに保存できなかったため、トークンはHostのデータフォルダー内の、このユーザーだけが読み取れるファイルに保存しました。",
  "This removes the token for {site} from this Host. You will no longer be able to read private repositories and Issues or create PRs on this site through iori. The token stays valid until you revoke it on the site.":
    "このHostから{site}のトークンを削除します。ioriからこのサイトの非公開のリポジトリとIssueを表示したり、PRを作成したりできなくなります。トークン自体は、サイトで無効にするまで使用できます。",
  "GitHub CLI (gh) was not found on this Host. Install it on the Host and run gh auth login in a Terminal.":
    "このHostでGitHub CLI（gh）が見つかりません。このHostにインストールし、Terminalでgh auth loginを実行してください。",
  "{name} ({detail})": "{name}（{detail}）",
  "All workspaces using the remote host name {host} share this URL. Clear the field and save to remove the URL.":
    "リモートのホスト名が{host}のすべてのワークスペースで、このURLを共有します。空欄にして保存するとURLを削除します。",
  "Reset to defaults keeps the keys you added.":
    "「既定に戻す」を選んでも、追加したキーは残ります。",
  "Show “{key}”": "「{key}」を表示",
  "Add either a key or text. For a key, enter one ASCII letter, digit, or symbol, or select a special key. Ctrl, Alt, and Shift apply only to keys. Send Enter applies only to text.":
    "キーかテキストのどちらかを指定してください。キーには半角英数字か記号を1文字入力するか、特殊キーを選んでください。Ctrl、Alt、Shiftはキーにだけ、「最後にEnterを送信」はテキストにだけ適用されます。",
  "Could not save. Select Save to try again.":
    "保存できませんでした。「保存」を選んで、もう一度お試しください。",
  "Configure glob patterns to exclude files and folders from the file tree, file search, workspace search, and ZIP downloads. Saving also updates open Files tabs. Files opened directly by path and files already open are not affected.":
    "ファイルツリー、ファイル名の絞り込み、ワークスペース内検索、フォルダーのZIPダウンロードから除外するファイルとフォルダーの glob パターンを設定します。保存すると、開いているFilesにも反映されます。パスを直接指定したファイルや開いているファイルには影響しません。",
  "Saving will remove all exclude patterns.":
    "保存すると、除外パターンがなくなります。",
  "All worktrees in this workspace share these command settings.":
    "このワークスペースのすべてのworktreeでコマンドの設定を共有します。",
  "Leave this field empty to skip the command. Otherwise it runs in the worktree after its CLIs and Terminals stop. If it fails, the worktree is not deleted. You can also skip it when confirming deletion.":
    "空欄の場合は実行しません。設定すると、対象のworktreeのCLIとTerminalを停止した後、そのworktreeで実行します。失敗したときはworktreeを削除しません。削除の確認画面でも実行を省略できます。",
  "Usage limit in status bar": "ステータスバーに表示する利用枠",
  "1 more CLI": "ほかのCLI 1件",
  "{count} more CLIs": "ほかのCLI {count}件",
  "Saving will delete all run commands.":
    "保存すると、すべての実行コマンドが削除されます。",
  "Only the layout is saved. Open files and CLI content are not saved.":
    "配置だけを保存します。開いているファイルやCLIの内容は保存しません。",
  "Could not load the layout for new worktrees. Try again.":
    "新しいworktreeの配置を読み込めませんでした。もう一度お試しください。",
  "This site is already listed. You’re replacing the token for {site}.":
    "このサイトはすでに一覧にあります。{site}のトークンを変更します。",
  "This site is already listed. You’re registering a token for {site}.":
    "このサイトはすでに一覧にあります。{site}のトークンを登録します。",
  "Invite a new device": "新しいデバイスを招待する",
  "This invitation has expired.": "招待の期限が切れました。",
  "This invitation was invalidated by a newer invitation.":
    "新しい招待が発行されたため、この招待は使えなくなりました。",
  "Create a new invitation": "新しい招待を発行する",
  "Copy invitation": "招待をコピー",
  Webhook: "Webhook",
  Issue: "Issue",
  "Run from issues": "Issueから実行する",
  Label: "ラベル",
  "This folder's repository has no known forge.":
    "このフォルダーのリポジトリのForgeがわかりません。",
  "This folder's repository has no remote.":
    "このフォルダーのリポジトリにはリモートがありません。",
  "Could not read the issues for this automation.":
    "このAutomationのIssueを読み込めませんでした。",
  "Run from webhook": "Webhookで実行する",
  "Accept from": "受信元",
  "LAN and VPN": "LAN・VPN",
  "This machine only": "このマシンだけ",
  URL: "URL",
  Token: "トークン",
  "Regenerate token": "トークンを再生成",
  "Regenerate the token?": "トークンを再生成しますか？",
  "The current token will stop working.": "現在のトークンは使えなくなります。",
  Regenerate: "再生成",
  "curl example": "curlの例",
  "Save to create the URL and token.":
    "保存してください。URLとトークンが作成されます。",
  "If the CLI permission skips approvals, the agent can run commands without approval after reading what was received.":
    "CLIの許可の設定で承認を省略している場合、受信した内容を読み込んだAgentが承認なしでコマンドを実行する可能性があります。",
  "Webhooks are not being accepted because port {port} could not be opened.":
    "ポート{port}を使えないため、Webhookを受信できません。",
  From: "送信元",
  "Not run yet.": "まだ実行していません。",
  "Received content": "受信した内容",
  "Received at": "受信日時",
  Query: "クエリ",
  Headers: "ヘッダー",
  Body: "本文",
  Snippets: "スニペット",
  Insert: "挿入",
  Placeholders: "プレースホルダー",
  "Search snippets…": "スニペットを検索…",
  "New snippet…": "新しいスニペット…",
  "Create from draft…": "下書きから作成…",
  "Insert placeholder…": "プレースホルダーを挿入…",
  "Replace {{name}} in the body with values entered on insert.":
    "本文の {{名前}} を、挿入時に入力した値へ置き換えます。",
  "Shared with other devices connected to this Host. Don't save passwords, API keys, or tokens.":
    "このHostに接続する他のデバイスと共有されます。パスワード、APIキー、トークンは保存しないでください。",
  "This snippet has changed.": "このスニペットは変更されました。",
  "This snippet was deleted.": "このスニペットは削除されました。",
  "Save as new snippet": "新しいスニペットとして保存",
  "It will also be removed from other devices connected to this Host.":
    "このHostに接続する他のデバイスからも削除されます。",
  "Could not copy. Select the text and copy it.":
    "コピーできませんでした。文字を選んでコピーしてください。",
  Copied: "コピーしました",
  Close: "閉じる",
  "Revoke registration": "登録を解除",
  "Could not revoke this registration. Retry.":
    "登録を解除できませんでした。もう一度お試しください。",
  Revoke: "解除",
  OK: "OK",
  Cancel: "キャンセル",
  "This device will no longer connect to this Host. Files and work on the Host, and data on this device, are not deleted.":
    "このデバイスからこのHostに接続できなくなります。Hostのファイルと作業、このデバイスに残っているデータは削除されません。",
  "All browsers using this iori-web server will lose access to this Host. Files and work on the Host, and data in iori-web, are not deleted.":
    "このiori-webを使うすべてのブラウザが、このHostに接続できなくなります。Hostのファイルと作業、iori-webに残っているデータは削除されません。",
  "Get a new invitation and register again.":
    "新しい招待を取得して、再登録してください。",
  "Register again": "再登録",
  "Check the invitation and paste it again.":
    "招待コードを確認して、もう一度貼り付けてください。",
  "This invitation cannot be used. Create a new invitation on the Host.":
    "この招待は使えません。Hostで新しい招待を発行してください。",
  "Could not reach the Host. Retry with this invitation or check that the Host is running.":
    "Hostに接続できませんでした。Hostが起動していることを確認して、もう一度お試しください。",
  "Could not save the registration. Retry saving.":
    "登録を保存できませんでした。もう一度お試しください。",
  "Could not load this device’s key and registrations. Retry.":
    "このデバイスの鍵と登録を読み込めませんでした。もう一度お試しください。",
  "The Host could not complete this operation. Retry.":
    "Hostが操作を完了できませんでした。もう一度お試しください。",
  "The Host could not read this request. Retry.":
    "Hostで操作を処理できませんでした。もう一度お試しください。",
  "Could not read the QR code. Paste the invitation instead.":
    "QRコードを読み取れませんでした。招待コードを貼り付けてください。",
  Retry: "再試行",
  "Retry saving": "保存を再試行",
  Save: "保存",
  "IP address or name, including port. One address per line.":
    "IPアドレスまたは名前とポートを、1行に1つ入力してください。",
  "Enter an address and port.": "接続先とポートを入力してください。",
  "Example: my-host:49171": "例: my-host:49171",
  "Could not start the CLI. Check its settings and try again.":
    "CLIを起動できませんでした。設定を確認して、もう一度お試しください。",
  "Could not create a terminal. Check the folder and try again.":
    "Terminalを作成できませんでした。フォルダーを確認して、もう一度お試しください。",
  Running: "実行中",
  "Not responding": "応答なし",
  "Running {command}": "{command}を実行中",
  Exited: "終了",
  "Close terminal": "Terminalを閉じる",
  "Close all terminals…": "すべてのTerminalを閉じる…",
  "Close all": "すべて閉じる",
  "Close terminals in {name}?": "{name}のTerminalを閉じますか？",
  "Close {count} terminals": "{count}件を閉じる",
  "Close 1 terminal": "1件を閉じる",
  "Select at least one terminal to close.":
    "閉じるTerminalを1件以上選択してください。",
  "New work started while confirming. Review the list and confirm again.":
    "確認中に新しい作業が始まりました。一覧を確認してからもう一度お試しください。",
  "Started {time}": "{time} 開始",
  "Could not close 1 terminal.": "1件のTerminalを閉じられませんでした。",
  "Could not close {count} terminals.":
    "{count}件のTerminalを閉じられませんでした。",
  "Could not close terminals. Try again.":
    "Terminalを閉じられませんでした。もう一度お試しください。",
  "Could not close this terminal. Choose Close terminal again.":
    "Terminalを閉じられませんでした。もう一度「Terminalを閉じる」を選択してください。",
  "The previous shell ended when the Host restarted. A new shell will start when this terminal is opened.":
    "Hostの再起動時にシェルが終了しました。このTerminalを開くと新しいシェルが起動します。",
  "Search terminal output": "Terminal内を検索",
  "Case sensitive": "大文字と小文字を区別",
  "Previous match": "前の一致項目",
  "Next match": "次の一致項目",
  "Opening terminal…": "Terminalを起動中",
  "Could not listen for terminal updates.":
    "Terminalの更新を受け取れませんでした。",
  "Input could not be sent. Check the connection before continuing.":
    "入力を送信できませんでした。接続を確認してください。",
  "Could not copy terminal selection.":
    "選択した文字をコピーできませんでした。",
  "Could not send the image.": "画像を送信できませんでした。",
  "Sending image": "画像を送信中",
  "Connect over HTTPS to use the clipboard.":
    "クリップボードを使用するには、HTTPSで接続してください。",
  "Allow clipboard access in your browser settings.":
    "ブラウザの設定で、クリップボードへのアクセスを許可してください。",
  "No text or images to paste.": "貼り付けられるテキストや画像がありません。",
  "The browser can't forward ports from the Host. Open this link in iori Client on your PC.":
    "ブラウザではHostのポートを転送できません。PCのiori Clientでこのリンクを開いてください。",
  "Open this link in iori Client on your PC.":
    "PCのiori Clientでこのリンクを開いてください。",
  "Show in header": "上部に表示",
  "Could not read the clipboard.": "クリップボードを読み取れませんでした。",
  "Could not open this link.": "リンクを開けませんでした。",
  "Exited with code": "終了コード",
  Search: "検索",
  Copy: "コピー",
  Paste: "貼り付け",
  Image: "画像",
  "Terminal actions": "Terminalの操作",
  "Select as text": "テキストとして選択",
  "A command is running": "コマンドを実行中です",
  "{command} is running": "{command}を実行中です",
  "Closing this terminal will stop its process and remove its saved screen.":
    "Terminalを閉じると、実行中の処理が停止し、保存した画面も削除されます。",
  "Expand input": "広げる",
  Input: "入力",
  "Type a command…": "コマンドを入力…",
  Send: "送信",
  "Switch to batch input": "まとめて入力に切り替え",
  "Switch to live input": "直接入力に切り替え",
  "Device width": "スマートフォンの幅",
  "Desktop width": "PCの幅",
  Escape: "Esc",
  "Forward delete": "前方削除",
  "Arrow up": "上矢印",
  "Arrow down": "下矢印",
  "Arrow left": "左矢印",
  "Arrow right": "右矢印",
  Tab: "Tab",
  Enter: "Enter",
  "Shift Tab": "Shift+Tab",
  Space: "Space",
  Backspace: "Backspace",
  "Interrupt terminal": "処理を中断",
  "Send EOF": "EOFを送信",
  "Clear screen": "画面を消去",
  "Suspend process": "処理を一時停止",
  "Reverse search": "後方検索",
  "Start of line": "行頭へ移動",
  "End of line": "行末へ移動",
  "Delete word backward": "前の単語を削除",
  "Clear line before cursor": "カーソルより前を消去",
  "Recent folders": "最近使ったフォルダー",
  Browse: "参照",
  "Search recent folders": "最近使ったフォルダーを検索",
  "No matching recent folders": "一致する最近使ったフォルダーはありません",
  "Browse folders": "フォルダーを参照",
  'Folder not found. Create and add "{name}"?':
    "フォルダーが見つかりません。新しいフォルダー「{name}」を作成して追加しますか？",
  'Folder not found. Create and use "{name}"?':
    "フォルダーが見つかりません。新しいフォルダー「{name}」を作成して選択しますか？",
  "Create folder": "フォルダーを作成",
  "folder.added": "追加済み",
  "Folder path": "フォルダーのパス",
  "Type a path to find or create a folder.":
    "パスを入力して、フォルダーを検索または作成してください。",
  'Create and add "{name}"': "新しいフォルダー「{name}」を作成して追加",
  'Create and use "{name}"': "新しいフォルダー「{name}」を作成して選択",
  "Could not create the folder. Retry.":
    "フォルダーを作成できませんでした。もう一度お試しください。",
  "Enter a folder path.": "フォルダーのパスを入力してください。",
  "No matching folders": "一致するフォルダーはありません",
  "Add folder": "フォルダーを追加",
  "Client and Host settings": "ClientとHostの設定",
  "Could not browse Host folders. Retry.":
    "Hostのフォルダーを表示できませんでした。もう一度お試しください。",
  "Could not change the default shell. Choose it again to retry.":
    "既定のシェルを変更できませんでした。シェルをもう一度選択してください。",
  "Could not load settings. Retry.":
    "設定を読み込めませんでした。もう一度お試しください。",
  "Could not load folders. Retry.":
    "フォルダーの履歴を読み込めませんでした。もう一度お試しください。",
  "Could not load shells. Retry.":
    "シェルの一覧を読み込めませんでした。もう一度お試しください。",
  "Could not open this folder. Retry.":
    "このフォルダーを開けませんでした。もう一度お試しください。",
  "Could not remove this folder from the sidebar. Retry.":
    "フォルダーをサイドバーから削除できませんでした。もう一度お試しください。",
  "Could not restore this workspace layout.":
    "ワークスペースの配置を復元できませんでした。",
  "Discard the layout and open": "配置を破棄して開く",
  "Could not save this workspace layout. Retry saving.":
    "ワークスペースの配置を保存できませんでした。もう一度お試しください。",
  "Could not save settings. Retry saving.":
    "設定を保存できませんでした。もう一度お試しください。",
  "Could not update the Host address. Retry saving.":
    "Hostの接続先を更新できませんでした。もう一度お試しください。",
  Icon: "アイコン",
  "Choose an image": "画像を選ぶ",
  "Remove {file}": "{file}を削除",
  "Choose files": "ファイルを選択",
  "Choose one definition JSON file.": "定義のJSONを1つ選んでください。",
  "Choose an SVG or PNG image.": "SVGかPNGの画像を選んでください。",
  "Revert to the bundled icon": "同梱のアイコンに戻す",
  "Revert to the common icon": "共通のアイコンに戻す",
  "Also select these files: {files}": "次のファイルも選んでください: {files}",
  Dark: "ダーク",
  "Default shell": "既定のシェル",
  Disconnected: "未接続",
  Display: "表示",
  "Display language": "表示言語",
  Files: "Files",
  "Full width": "全幅",
  Light: "ライト",
  "Loading available shells": "シェルを読み込み中",
  Maximize: "最大化",
  "Minimize window": "最小化",
  "Maximize window": "最大化",
  "Restore window": "元に戻す",
  "Close window": "閉じる",
  "Double-click a tab to maximize": "タブをダブルクリックで最大化",
  "No shells found": "シェルが見つかりませんでした",
  "Open tabs": "開いているタブ",
  "Opened folder": "開いたフォルダー",
  "Could not reorder folders. Retry.":
    "フォルダーを並べ替えられませんでした。もう一度お試しください。",
  "Picked up.": "移動を開始しました。",
  "Move to this position.": "この位置へ移動します。",
  "Dropped.": "移動しました。",
  "Reordering cancelled.": "並べ替えをキャンセルしました。",
  Reorder: "並べ替え",
  "Remove from sidebar": "サイドバーから削除",
  Repository: "リポジトリ",
  "Restore pane": "最大化を解除",
  "Select a shell": "シェルを選択",
  Settings: "設定",
  "Split below": "下に分割",
  "Split right": "右に分割",
  "System default": "システムの設定に合わせる",
  Terminal: "Terminal",
  Theme: "テーマ",
  "Text size": "文字サイズ",
  "Decrease text size": "文字サイズを小さくする",
  "Increase text size": "文字サイズを大きくする",
  "Row height": "行の高さ",
  Small: "小",
  Large: "大",
  "Your changes will be lost if you don't save them.":
    "保存しないと、変更した内容は失われます。",
  "No CLIs found": "CLIが見つかりませんでした",
  "Move up": "上へ移動",
  "Move down": "下へ移動",
  "1 conversation": "会話 1件",
  "{count} conversations": "会話 {count}件",
  "Advanced settings": "詳細設定",
  "Type a message…": "メッセージを入力…",
  "Terminal text size": "Terminalの文字サイズ",
  "Right-click": "右クリック",
  Menu: "メニュー",
  "Copy/paste": "コピー／貼り付け",
  "Open links": "リンクを開く",
  "Links in Terminal and CLI screens": "TerminalとCLIの画面のリンク",
  Click: "クリック",
  "Ctrl+click": "Ctrl+クリック",
  "This PC": "この PC",
  "This Mac": "この Mac",
  "Use saved width": "保存した幅に戻す",
  "Working directory": "作業ディレクトリ",
  "Worktree created": "worktreeを作成しました",
  "Could not check the creation result.": "作成結果を確認できませんでした。",
  "Checking the result starts the selected CLI or team if the worktree was created.":
    "作成結果を確認すると、worktreeが作成済みの場合は選択したCLIまたはTeamを開始します。",
  "This command is saved in workspace settings when you create the worktree.":
    "worktreeを作成すると、このコマンドはワークスペースの設定に保存されます。",
  "Could not start the shell.": "シェルを起動できませんでした。",
  "No CLIs or teams are available to select.":
    "選択できるCLI・Teamはありません。",
  "Delete worktrees?": "worktreeを削除しますか？",
  "1 worktree will be deleted.": "1件のworktreeを削除します。",
  "Retry deleting the worktree that could not be deleted?":
    "削除できなかったworktreeをもう一度削除しますか？",
  "Retry deleting the worktrees that could not be deleted?":
    "削除できなかったworktreeをもう一度削除しますか？",
  "What will be deleted has changed. Review the changes again.":
    "削除する内容が変わりました。変更をもう一度確認してください。",
  "Could not delete {count} branches":
    "{count}件のブランチを削除できませんでした",
  "Could not complete {count} deletions": "{count}件の削除が完了しませんでした",
  "You do not have permission to create a folder here.":
    "この場所にフォルダーを作成する権限がありません。",
  "The folder was created but could not be opened.":
    "フォルダーを作成しましたが、開けませんでした。",
  "Reconnect to the Host to close terminals.":
    "Terminalを閉じるには、Hostに再接続してください。",
  "Close 1 terminal and remove its saved screen. Any running processes will stop.":
    "1件のTerminalを閉じ、保存した画面を削除します。実行中のプロセスは停止します。",
  "Close {count} terminals and remove their saved screens. Any running processes will stop.":
    "{count}件のTerminalを閉じ、保存した画面を削除します。実行中のプロセスは停止します。",
  "Closing the orchestrator stops all unfinished child agents, including idle ones. You can't resume this team conversation. Work files and records are kept.":
    "Orchestratorを閉じると、待機中を含むすべての子を停止します。同じTeamの会話は再開できません。作業ファイルと記録は残ります。",
  "Could not open the terminal. Try again.":
    "Terminalを開けませんでした。もう一度お試しください。",
  "Could not rerun the setup command.":
    "作成後のコマンドを再実行できませんでした。",
  "Terminal input": "Terminalの入力",
  "Loading terminal": "Terminalを読み込み中",
  "Could not load forwarded ports.": "転送されたポートを読み込めませんでした。",
  "Could not restart the command.": "コマンドを再起動できませんでした。",
  "No CLIs are available to select.": "選択できるCLIはありません。",
  "No teams are available to select.": "選択できるTeamはありません。",
  "Open in a terminal": "Terminalで開いています",
  "Could not load terminals.": "Terminalを読み込めませんでした。",
  "Open the CLI screen to check the approval status.":
    "CLIの画面を開いて承認の状態を確認してください。",
  "Switch terminals": "Terminalを切り替え",
  "Select a folder or worktree in the sidebar.":
    "サイドバーからフォルダーまたはworktreeを選んでください。",
  "No active folders or worktrees.":
    "作業中のフォルダーやworktreeはありません。",
  "“Active only” does not apply while searching.":
    "検索中は「作業中のみ」が適用されません。",
  "Jump to a folder, worktree, Agent, Terminal, or PR…":
    "フォルダー、worktree、Agent、Terminal、PRへ移動…",
  "No folders, worktrees, or Agents yet.":
    "フォルダー、worktree、Agentはまだありません。",
  Sidebar: "サイドバー",
  Suggestions: "候補",
  Worktree: "Worktree",
  invalid_request: "入力内容を確認してください。",
  not_registered:
    "このデバイスはHostに登録されていません。招待を使って登録してください。",
  invite_rejected: "この招待は使えません。Hostで新しい招待を発行してください。",
  device_not_found: "デバイスが見つかりません。",
  path_not_found: "フォルダーが見つかりません。",
  already_exists: "同じ名前のフォルダーまたはファイルが既にあります。",
  not_a_directory: "指定した場所はフォルダーではありません。",
  permission_denied: "フォルダーを読み取る権限がありません。",
  internal_error: "Hostで処理できませんでした。もう一度お試しください。",
  host_uninstalling:
    "iori Hostをアンインストール中です。完了までお待ちください。",
  "Could not connect to the Host.": "Hostに接続できませんでした。",
  "Check that the Host is running.":
    "Hostが起動していることを確認してください。",
  "Could not connect to the Host. Check that the Host is running, then try again.":
    "Hostに接続できませんでした。Hostが起動していることを確認して、もう一度お試しください。",
  "New file…": "新しいファイル…",
  "New folder…": "新しいフォルダー…",
  "New file": "新しいファイル",
  "New folder": "新しいフォルダー",
  "Copy relative path": "相対パスをコピー",
  "Reveal in file tree": "ファイルツリーで表示",
  "Exclude from file tree": "ファイルツリーから除外",
  'Excluded "{path}" from the file tree.':
    "「{path}」をファイルツリーから除外しました。",
  "Reveal in File Explorer": "エクスプローラーで表示",
  "Reveal in Finder": "Finderで表示",
  "Open Containing Folder": "格納フォルダーを開く",
  "Delete all": "すべて削除",
  "Expand all": "すべて展開",
  "Previous file": "前のファイル",
  "Next file": "次のファイル",
  "Collapse all": "すべて折りたたむ",
  "Open Terminal in this folder": "このフォルダーでTerminalを開く",
  "Send path to Terminal": "Terminalへパスを送信",
  "Show diff": "差分を表示",
  "Go to file": "ファイルを開く",
  "Type a file name to open…": "開くファイル名を入力…",
  "Delete {name}?": "{name}を削除しますか？",
  "This permanently deletes the file and cannot be undone.":
    "このファイルは完全に削除され、元に戻せません。",
  "This permanently deletes the folder and everything inside it, and cannot be undone.":
    "このフォルダーと中身のすべてが完全に削除され、元に戻せません。",
  "An item with this name already exists.": "同じ名前の項目が既にあります。",
  "Enter a valid name.": "有効な名前を入力してください。",
  "Could not complete this operation.": "操作を完了できませんでした。",
  "Find in folder": "フォルダー内を検索",
  "Search in workspace": "ワークスペース内を検索",
  Edit: "編集",
  Saving: "保存中",
  "Read-only": "読み取り専用",
  "This file changed outside iori.": "このファイルは外部で変更されました。",
  "Working tree": "作業ツリー",
  "Branch diff": "ブランチ全体",
  "No other branches to compare.": "比較できる他のブランチがありません。",
  "Filter files…": "ファイル名で絞り込み…",
  "View as tree": "ツリーで表示",
  "View as list": "一覧で表示",
  "Side by side": "並べて表示",
  "Inline diff": "1列で表示",
  "Previous change": "前の変更箇所",
  "Next change": "次の変更箇所",
  Viewed: "確認済み",
  "Open in Files": "Filesで開く",
  "Add comment": "コメントを追加",
  "Send comments to Agent": "コメントをAgentへ送信",
  "Stage changes": "変更をステージ",
  "Unstage changes": "変更のステージを解除",
  "Stage all changes": "すべての変更をステージ",
  "Unstage all changes": "すべてのステージを解除",
  "Stage hunk": "この変更箇所をステージ",
  "Unstage hunk": "この変更箇所のステージを解除",
  "Discard hunk": "この変更箇所を破棄",
  "Find in log": "ログ内を検索",
  "Previous error": "前のエラー",
  "Next error": "次のエラー",
  "Send failure to Agent": "失敗をAgentへ送信",
  "Rerun failed jobs": "失敗したジョブを再実行",
  "Rerun all": "すべて再実行",
  "Cancel workflow": "ワークフローをキャンセル",
  "editor.replace": "置換",
  "Replace all": "すべて置換",
  "Toggle replace": "置換を切り替え",
  "Match whole word": "単語単位で検索",
  "Use regular expression": "正規表現を使用",
  "Invalid regular expression": "無効な正規表現",
  "More actions": "その他の操作",
  Ports: "ポート",
  "Ports ({count})": "ポート（{count}）",
  "Forward a port": "ポートを転送",
  "Forwarded ports": "転送されたポート",
  "Forwarded ports ({count})": "転送されたポート（{count}）",
  "Port number": "ポート番号",
  Forward: "転送",
  "No forwarded ports": "転送されたポートはありません",
  "Enter a port from 1 to 65535.": "1〜65535のポート番号を入力してください。",
  "Could not forward the port. Check the connection and try again.":
    "ポートを転送できませんでした。接続を確認して、もう一度お試しください。",
  "Could not stop forwarding the port.": "転送を停止できませんでした。",
  "Copy address": "アドレスをコピー",
  "Could not copy the address.": "アドレスをコピーできませんでした。",
  "Stop forwarding": "転送を停止",
  "Local address": "ローカルアドレス",
  "Move into New Window": "新しいウィンドウに移動",
  "Open in a new tab": "新しいタブで開く",
  "Could not open a new tab.": "新しいタブを開けませんでした。",
  "Could not open a new tab. Allow pop-ups for this site.":
    "新しいタブを開けませんでした。このサイトのポップアップを許可してください。",
  "Move to Main Window": "メインウィンドウに移動",
  "Middle-click a tab to move into a new window":
    "タブの中クリックで新しいウィンドウに移動",
  "When closing a popped-out window": "別ウィンドウを閉じたとき",
  "Return to main window": "メインウィンドウに戻す",
  "Show Window": "ウィンドウを表示",
  "Shown in another window": "別のウィンドウで表示中",
  "Could not load what this window should show.":
    "このウィンドウに表示する内容を読み込めませんでした。",
  "Cancel file transfers?": "ファイルの転送をキャンセルしますか？",
  "Files are still being transferred. Leaving this window cancels the transfers.":
    "転送中のファイルがあります。このウィンドウを離れると、転送はキャンセルされます。",
  "Keep Transferring": "転送を続ける",
  "Cancel Transfers": "転送をキャンセル",
  "Quick Open": "Quick Open",
  "To check": "確認が必要",
  Recent: "最近使った項目",
  Other: "その他",
  Group: "グループ",
  "Group by workspace": "ワークスペースでグループ化",
  "sidebar.recent": "最近",
  "Sort by recent input": "最近の入力順",
  "Active only": "作業中のみ",
  Pin: "ピン留め",
  Unpin: "ピン留めを解除",
  Archive: "アーカイブ",
  Unarchive: "アーカイブを解除",
  Archived: "アーカイブ済み",
  Select: "選択",
  Commands: "コマンド",
  "Commands ({count})": "コマンド（{count}）",
  "Run commands": "実行コマンド",
  "Add command": "コマンドを追加",
  "Add command…": "コマンドを追加…",
  "Delete command": "コマンドを削除",
  "Command name": "コマンド名",
  "No run commands registered yet.": "実行コマンドはまだ登録されていません。",
  "You can use IORI_PORT (the first port of the assigned 10-port range), IORI_ROOT_PATH, and IORI_WORKTREE_PATH. The IORI_PORT range is also passed automatically to CLIs started in this workspace.":
    "IORI_PORT（割り当てられた連続 10 ポートの先頭番号）、IORI_ROOT_PATH、IORI_WORKTREE_PATH を利用できます。このワークスペースで起動する CLI にも IORI_PORT の範囲が自動で伝わります。",
  "Enter both a name and command for each row.":
    "各行に名前とコマンドの両方を入力してください。",
  "Command to run before deleting a worktree":
    "worktree削除前に実行するコマンド",
  "Edit commands": "コマンドを編集",
  "Edit commands…": "コマンドを編集…",
  "command.restart": "再起動",
  "command.run": "実行",
  Stop: "停止",
  Rerun: "再実行",
  "Could not load commands. Retry.":
    "コマンドを読み込めませんでした。もう一度お試しください。",
  "Could not run the command. Check the command and try again.":
    "コマンドを実行できませんでした。コマンドを確認して、もう一度お試しください。",
  "Could not rerun the command. Retry.":
    "コマンドを再実行できませんでした。もう一度お試しください。",
  "Could not stop the command. Retry.":
    "コマンドを停止できませんでした。もう一度お試しください。",
  "Show tab": "タブを表示",
  "Copy IORI_PORT": "IORI_PORTをコピー",
  "{name} allocation: {range} (IORI_PORT)":
    "{name}の割り当て: {range} (IORI_PORT)",
  "Could not copy the port.": "ポートをコピーできませんでした。",
  "The command has exited (exit code 0)":
    "コマンドが終了しました（終了コード 0）",
  "The command failed (exit code {code})":
    "コマンドが失敗しました（終了コード {code}）",
  "The command has exited": "コマンドが終了しました",
  "Run command before removal": "削除前にコマンドを実行する",
  'Could not delete worktree "{name}"':
    "worktree「{name}」を削除できませんでした",
  "The command before deletion failed (exit code {code}).":
    "削除前のコマンドが失敗しました（終了コード {code}）。",
  "The command before deletion failed.": "削除前のコマンドが失敗しました。",
  "No CLIs registered": "登録済みのCLIはありません",
  "settings.files": "ファイル",
  Exclude: "除外",
  "Edit Exclude Item": "除外項目を編集",
  "Remove Exclude Item": "除外項目を削除",
  "Add Pattern": "パターンを追加",
  "Exclude Pattern...": "除外パターン…",
  "No exclude patterns configured.": "除外パターンは設定されていません。",
  "Enter an exclude pattern.": "除外パターンを入力してください。",
  "Negated patterns starting with ! are not supported.":
    "先頭が ! の否定パターンには対応していません。",
  "Exclude patterns cannot contain line breaks or NUL characters.":
    "除外パターンに改行やNUL文字は使用できません。",
  "Exclude patterns must be {max} characters or fewer.":
    "{max}文字以内の除外パターンを入力してください。",
  "Enter a valid exclude pattern.": "有効な除外パターンを入力してください。",
  "This exclude pattern is already in the list.":
    "この除外パターンはすでに一覧にあります。",
  "You can register up to {max} exclude patterns.":
    "除外パターンは最大{max}件まで設定できます。",
  "Set up iori Host to get started, or connect with an invitation if you have one.":
    "初めて使う場合はiori Hostをセットアップし、招待を受け取った場合は招待で接続します。",
  "You can insert snippets when a Terminal is active.":
    "Terminalがアクティブなときにスニペットを挿入できます。",
  "Command stopped": "停止しました",
  "Could not read the diff.": "差分を読み込めませんでした。",
  "Search by title or number": "題名または番号で検索",
  "Ready for review": "レビュー可能にする",
  "This PR cannot be marked ready here. Open it in your browser.":
    "このPRはレビュー可能にできません。ブラウザで開いてください。",
  "No destination CLI is available.": "送信先のCLIがありません。",
  "Launch CLI": "CLIを起動",
  "Rerun requested": "再実行を要求しました",
  "Could not retrieve the log.": "ログを取得できませんでした。",
  "CI: {count} of {total} failed": "CI：{total}件中{count}件失敗",
  "{count} uncommitted changes will not be included.":
    "未commitの変更{count}件は含まれません。",
  "Could not compare these branches.": "ブランチを比較できませんでした。",
  "Publish branch": "ブランチを公開",
  "No changes are staged.": "ステージ済みの変更がありません。",
  "Stage all and commit": "すべてステージしてcommit",
  "Open Terminal": "Terminalを開く",
  "Fetch the remote changes before pushing.":
    "pushの前にfetchでリモートの変更を確認してください。",
  "Check your Git credentials and repository permissions.":
    "Gitの認証情報とリポジトリの権限を確認してください。",
  "{operation} completed.": "{operation}が完了しました。",
  "Delete comment?": "コメントを削除しますか？",
  "Resolve conflicts in Terminal and stage the changes.":
    "Terminalで競合を解決してから変更をステージしてください。",
  "The branches have diverged.":
    "ローカルとリモートのブランチが分岐しています。",
  "Choose another browser": "別のブラウザを選ぶ",
  "This clears sign-in data and cookies and closes this tab.":
    "ログイン状態とCookieを消去し、このタブを閉じます。",
};
const english: Record<string, string> = {
  "sidebar.recent": "Recent",
  "worktree.discard": "Discard",
  "webSetup.updateAvailable": "Update available",
  "webSetup.update": "Update",
  "webSetup.start": "Start",
  "webSetup.newInvitation": "Create a new invitation",
  "web.Register": "Register",
  "files.Rename": "Rename",
  "git.Copied": "Copied",
  "pr.Files": "Files",
  "files.End of line": "End of line",
  "files.Permissions": "Permissions",
  "replaceModel.From": "From",
  "usageSource.label": "Usage limits",
  "files.Read-only": "Read-only",
  "folder.added": "Added",
  "settings.files": "Files",
  "command.restart": "Restart",
  "command.run": "Run",
  "record.time": "Time",
  "approval.allow": "Allow",
  "editor.replace": "Replace",
  "Replace all": "Replace all",
  "Toggle replace": "Toggle replace",
  "Match whole word": "Match whole word",
  "Use regular expression": "Use regular expression",
  "Invalid regular expression": "Invalid regular expression",
  "More actions": "More actions",
  "board.activity.started": "Started",
  "board.activity.progressUpdated": "Progress updated",
  "board.activity.updated": "Updated",
  "board.activity.reset": "Not started",
  "board.activity.goalSet": "Goal set",
  "board.activity.goalUpdated": "Goal updated",
  invalid_request: "Check the input and try again.",
  not_registered:
    "This device is not registered with the Host. Register using an invitation.",
  invite_rejected:
    "This invitation cannot be used. Create a new invitation on the Host.",
  device_not_found: "The device was not found.",
  path_not_found: "The folder was not found.",
  already_exists: "A folder or file with that name already exists.",
  not_a_directory: "This location is not a folder.",
  permission_denied: "You do not have permission to read this folder.",
  internal_error: "The Host could not complete this operation. Retry.",
  host_uninstalling: "iori Host is being uninstalled. Wait for it to finish.",
};
export function translator(language: string) {
  const isJapanese = language.toLowerCase().startsWith("ja");
  return (key: string) => {
    if (isJapanese && Object.hasOwn(japanese, key)) return japanese[key];
    return Object.hasOwn(english, key) ? english[key] : key;
  };
}
export function registeredMessage(language: string, name: string) {
  return language.toLowerCase().startsWith("ja")
    ? `${name}を登録しました。`
    : `${name} was registered.`;
}

export function registeredDateMessage(language: string, registeredAt: number) {
  const date = new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
  }).format(registeredAt);
  return language.toLowerCase().startsWith("ja")
    ? `${date}に登録`
    : `Registered ${date}`;
}

const timeUnits: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["week", 604_800],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
  ["second", 1],
];
export function formatRelativeTime(time: number, now: number, locale: string) {
  const seconds = Math.max(0, (now - time) / 1000);
  const [unit, size] = timeUnits.find(([, size]) => seconds >= size) ?? [
    "second",
    1,
  ];
  const formatted = new Intl.RelativeTimeFormat(locale).format(
    -Math.floor(seconds / size),
    unit,
  );
  return locale.startsWith("ja") ? formatted.replace(/\s/gu, "") : formatted;
}
