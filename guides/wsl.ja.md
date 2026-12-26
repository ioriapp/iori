# WSL で iori Host を動かす

[English](wsl.md)

iori ClientはWSLを自動で設定しません。WSL 2でHostを動かすには、次の手順でネットワークをミラーリングモード（`mirrored`）に設定します。Windows 11 22H2以降が必要です。

1. ディストリビューションで [systemd を有効](https://learn.microsoft.com/ja-jp/windows/wsl/systemd)にします。`wsl --install` でインストールしたUbuntuは最初から有効です。
2. Windowsの `%USERPROFILE%\.wslconfig` に次の設定を追加します。[この設定](https://learn.microsoft.com/ja-jp/windows/wsl/manage)はWSL 2のすべてのディストリビューションに適用されます。設定を反映するには、**すべてのディストリビューションで作業を保存してから**、PowerShellで `wsl --shutdown` を実行します。実行中のWSLがすべて停止します。

   ```ini
   [general]
   # ターミナルを閉じた後もWSLを動かし続ける
   instanceIdleTimeout=-1

   [wsl2]
   # スマートフォンやほかのPCからHostに接続できるようにする
   networkingMode=mirrored

   [experimental]
   # 同じPCのClientからHostに接続できるようにする
   hostAddressLoopback=true
   ```

3. WSLを開き、次のコマンドでiori Hostをインストールします。

   ```sh
   curl -fsSL https://github.com/ioriapp/iori/releases/latest/download/install.sh | sh
   ```

4. Windowsのiori Clientで「招待で接続する」を選びます。インストール後にWSLに表示された招待コードを貼り付け、画面の案内に従って登録します。

5. ほかのデバイスから接続する場合は、Hostの「接続」でUDPポート番号を確認します。初回起動時の既定値は `49171` です。使用中の場合、Hostは空いているポートを選んで保存します。次の `49171` を実際の番号に合わせて、管理者として開いたPowerShellで実行します。

   ```powershell
   New-NetFirewallHyperVRule -Name 'iori-host-wsl' -DisplayName 'iori Host (WSL)' -Direction Inbound -VMCreatorId '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -Protocol UDP -LocalPorts 49171
   ```

6. WindowsにサインインしたときにHostを起動するには、タスクを登録します。

   ```powershell
   $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
   $action = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\wsl.exe" -Argument '-d Ubuntu --exec /usr/bin/systemctl --user start iori-host.service'
   $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
   $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
   $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
   Register-ScheduledTask -TaskName 'iori Host (WSL)' -Action $action -Trigger $trigger -Principal $principal -Settings $settings
   ```

`Ubuntu` は使っているディストリビューションの名前に置き換えてください。サインイン時にHostが起動するまで、ターミナルのウィンドウが表示されます。
