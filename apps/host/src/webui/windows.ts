// Keep the task hidden and restrict WebUI data to the interactive user.
export const windowsTask = String.raw`$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$name = 'iori-web-managed'
if ($env:IORI_WEB_ACTION -eq 'prepare') {
    $directory = [IO.Directory]::CreateDirectory("$env:LOCALAPPDATA\iori-web-managed\data")
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $identity.User, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
    $directory.SetAccessControl($acl)
    return
}

$scheduler = New-Object -ComObject Schedule.Service
$scheduler.Connect()
$folder = $scheduler.GetFolder('\')
if ($env:IORI_WEB_ACTION -eq 'start') {
    $definition = $scheduler.NewTask(0)
    $definition.Principal.UserId = $identity.Name
    $definition.Principal.LogonType = 3
    $definition.Principal.RunLevel = 0
    $definition.Triggers.Create(9).UserId = $identity.Name
    $settings = $definition.Settings
    $settings.MultipleInstances = 2
    $settings.DisallowStartIfOnBatteries = $false
    $settings.StopIfGoingOnBatteries = $false
    $settings.ExecutionTimeLimit = 'PT0S'
    $settings.Hidden = $true
    $action = $definition.Actions.Create(0)
    $action.Path = "$PSHOME\powershell.exe"
    $action.WorkingDirectory = $env:SystemRoot
    $worker = {
        $ErrorActionPreference = 'Stop'
        $root = "$env:LOCALAPPDATA\iori-web-managed"
        $process = [Diagnostics.ProcessStartInfo]::new()
        $process.FileName = "$root\bin\iori-web.exe"
        $process.Arguments = 'serve --data-dir "' + $root + '\data"'
        $process.UseShellExecute = $false
        $process.CreateNoWindow = $true
        $web = [Diagnostics.Process]::Start($process)
        $web.WaitForExit()
        exit $web.ExitCode
    }
    $action.Arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ' +
        [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($worker.ToString()))
    $task = $folder.RegisterTaskDefinition($name, $definition, 6, $identity.Name, $null, 3)
    $null = $task.Run($null)
    return
}

try { $task = $folder.GetTask($name) }
catch {
    if ($_.Exception.HResult -ne -2147024894) { throw }
    if ($env:IORI_WEB_ACTION -eq 'starting') { return $false }
    return
}
if ($env:IORI_WEB_ACTION -eq 'starting') {
    return $task.State -in 2,4
}
$task.Enabled = $false
$task.Stop(0)
if ($env:IORI_WEB_ACTION -eq 'uninstall') { $folder.DeleteTask($name, 0) }
`;
