# OpenCode Go の利用枠

[English](opencode-usage.md)

ioriは、OpenCode Goの利用枠（5h・7d・1か月）の使用量を既定で表示します。残量を表示するには、「設定」→「このデバイス」→「表示」→「利用枠の表示」で「残量」を選びます。

利用枠を表示するには、OpenCode（v2.2以降）でアカウントへサインインします。`/connect` を実行し、「OpenCode Console」→「OpenCode Console account」の順に選びます。「OpenCode Go」のAPIキーで接続しただけでは、利用枠は取得されません。

サインインすると、OpenCodeは「Personal / OpenCode」（`opencode/*`）のモデルを追加します。これはOpenCode Consoleの従量課金または無料枠を使うモデルで、OpenCode Goのサブスクリプションの枠は使いません。OpenCode Goの枠を使うには、引き続き「OpenCode Go」（`opencode-go/*`）のモデルを選びます。

## Pi・omp と利用枠を共有する

Piとompの `opencode-go/*` モデルは、既定で同じHostのOpenCode Goの利用枠を参照します。使用量を取得するには、そのHostにOpenCodeをインストールし、上の手順でサインインしてください。取得できない値は表示されません。

AI AgentsでOpenCodeを開き、「同時実行の上限」の「OpenCode Go」に上限を設定します。この利用枠を使う子Agentの合計数に、CLIをまたいで上限が適用されます。Orchestratorや自分で開いたタブは、この上限に含まれません。
