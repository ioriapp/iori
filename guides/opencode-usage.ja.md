# OpenCode Go の利用枠

[English](opencode-usage.md)

iori は、OpenCode Go の利用枠（5h・7d・1か月）の残量を表示できます。

利用枠を表示するには、OpenCode（v2.2 以降）でアカウントへサインインします。`/connect` を実行し、「OpenCode Console」→「OpenCode Console account」の順に選びます。「OpenCode Go」の API キーで接続しただけでは、利用枠は取得されません。

サインインすると、OpenCode は「Personal / OpenCode」（`opencode/*`）のモデルを追加します。これは OpenCode Console の従量課金または無料枠を使うモデルで、OpenCode Go のサブスクリプションの枠は使いません。OpenCode Go の枠を使うには、引き続き「OpenCode Go」（`opencode-go/*`）のモデルを選びます。
