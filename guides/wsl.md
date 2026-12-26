# Running iori Host in WSL

[日本語](wsl.ja.md)

iori Client does not set up WSL for you. Follow these steps to run the Host inside WSL 2 on Windows 11 (22H2 or later, for mirrored networking).

1. Make sure [systemd is enabled](https://learn.microsoft.com/windows/wsl/systemd) in your distribution. Ubuntu installed with `wsl --install` has it enabled by default.
2. Add the following to `%USERPROFILE%\.wslconfig` on Windows. [These settings](https://learn.microsoft.com/en-us/windows/wsl/manage) apply to all WSL 2 distributions. **Save your work in every distribution** before running `wsl --shutdown` in PowerShell to apply the changes. This stops all running distributions.

   ```ini
   [general]
   # Keep WSL running after its terminals are closed
   instanceIdleTimeout=-1

   [wsl2]
   # Let your phone and other PCs reach the Host
   networkingMode=mirrored

   [experimental]
   # Let the Client on the same PC reach the Host
   hostAddressLoopback=true
   ```

3. Open WSL and run the following command to install iori Host.

   ```sh
   curl -fsSL https://github.com/ioriapp/iori/releases/latest/download/install.sh | sh
   ```

4. In iori Client on Windows, select **Connect with an invitation**. Paste the invitation code shown in WSL after installation and follow the prompts to register.

5. To connect from other devices, check the UDP port in the Host’s **Connection** settings. On first start, the Host tries `49171` by default. If it is in use, the Host chooses and saves a free port. Replace `49171` with the actual port and run this command in PowerShell as an administrator.

   ```powershell
   New-NetFirewallHyperVRule -Name 'iori-host-wsl' -DisplayName 'iori Host (WSL)' -Direction Inbound -VMCreatorId '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -Protocol UDP -LocalPorts 49171
   ```

6. To start the Host when you sign in to Windows, register a scheduled task.

   ```powershell
   $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
   $action = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\wsl.exe" -Argument '-d Ubuntu --exec /usr/bin/systemctl --user start iori-host.service'
   $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
   $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
   $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
   Register-ScheduledTask -TaskName 'iori Host (WSL)' -Action $action -Trigger $trigger -Principal $principal -Settings $settings
   ```

Replace `Ubuntu` with your distribution name. A terminal window appears at sign-in while the Host starts.
