$ErrorActionPreference = 'Stop'
$skip = & "$PSScriptRoot\..\..\plugins\swsd\scripts\Get-SwsdVisibleUiSkipReason.ps1"
if ($skip) { Write-Output $skip; exit 0 }
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class SwsdWindowProbe {
    private delegate bool WindowVisitor(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")] private static extern bool EnumWindows(WindowVisitor visitor, IntPtr parameter);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern IntPtr GetProp(IntPtr window, string name);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, WindowVisitor visitor, IntPtr parameter);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr size, StringBuilder output, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, uint message, IntPtr first, IntPtr second);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window, int command);
    public static IntPtr[] Find(string marker, int pid) {
        var matches = new List<IntPtr>();
        EnumWindows(delegate(IntPtr window, IntPtr parameter) {
            if (!String.IsNullOrEmpty(marker) && GetProp(window, marker) == IntPtr.Zero) return true;
            uint owner;
            GetWindowThreadProcessId(window, out owner);
            if (pid == 0 || owner == pid) matches.Add(window);
            return true;
        }, IntPtr.Zero);
        return matches.ToArray();
    }
    public static string DialogText(IntPtr dialog) {
        var text = new List<string>();
        EnumChildWindows(dialog, delegate(IntPtr window, IntPtr parameter) {
            var name = new StringBuilder(64);
            GetClassName(window, name, name.Capacity);
            if (name.ToString() != "Static") return true;
            var value = new StringBuilder(2048);
            IntPtr count;
            // WM_GETTEXT, SMTO_ABORTIFHUNG. Only inspect children of the fixture dialog.
            if (SendMessageTimeout(window, 0x000D, (IntPtr)value.Capacity, value, 2, 500, out count) != IntPtr.Zero && count != IntPtr.Zero)
                text.Add(value.ToString());
            return true;
        }, IntPtr.Zero);
        return String.Join(" ", text.ToArray());
    }
    public static bool CloseDialog(IntPtr dialog) {
        return PostMessage(dialog, 0x0010, IntPtr.Zero, IntPtr.Zero); // WM_CLOSE
    }
}
'@

$root = (Resolve-Path (Join-Path $PSScriptRoot '../../plugins/swsd')).Path
$fixture = [IO.Path]::GetFullPath((Join-Path ([IO.Path]::GetTempPath()) ('swsd-start-' + [guid]::NewGuid().ToString('N'))))
$homePath = Join-Path $fixture 'Local App Data [test]\swsd-mcp'
$launcherDirectory = Join-Path $fixture 'User Programs\SWSD Setup'
$shortcuts = Join-Path $fixture 'Redirected Start'
$package = Join-Path $fixture 'SWSD plugin [réparation]'
$observedSource = Join-Path $fixture 'observed-script-root.txt'
$shortcut = Join-Path $shortcuts 'SWSD Setup.lnk'
$log = Join-Path $homePath 'logs\swsd-settings.log'
$originalPolicy = $env:PSExecutionPolicyPreference
$originalPath = $env:PATH
$processes = New-Object 'Collections.Generic.List[Diagnostics.Process]'
$hash = [Security.Cryptography.SHA256]::Create()
try { $key = [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($homePath.ToUpperInvariant()))).Replace('-', '') }
finally { $hash.Dispose() }
$instance = 'Swsd.Setup.' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value + '.' + $key

function Wait-SwsdUi([string]$Description, [scriptblock]$Probe, [int]$Seconds = 50) {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    do {
        try { $result = & $Probe; if ($result) { return $result } }
        catch [Windows.Automation.ElementNotAvailableException] {}
        Start-Sleep -Milliseconds 150
    } while ($watch.Elapsed.TotalSeconds -lt $Seconds)
    throw "Timed out waiting for $Description."
}

function Open-SwsdShortcut {
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = $shortcut
    $start.WorkingDirectory = $fixture
    $start.UseShellExecute = $true
    $process = [Diagnostics.Process]::Start($start)
    if (-not $process) { throw 'Shell opening the saved shortcut returned no process.' }
    $processes.Add($process)
    return $process
}

function Get-SwsdFixtureWindows([string]$Marker, [int]$ProcessId) {
    foreach ($handle in [SwsdWindowProbe]::Find($Marker, $ProcessId)) {
        try {
            [Windows.Automation.AutomationElement]::FromHandle($handle)
        } catch {
            if ($_.Exception.GetBaseException() -isnot [Windows.Automation.ElementNotAvailableException]) { throw }
        }
    }
}

function Get-SwsdMarkedWindows { Get-SwsdFixtureWindows $instance 0 }

function Wait-SwsdSetupWindow([string]$ExpectedControlName = 'Install tools') {
    $window = Wait-SwsdUi 'the SWSD Setup window' {
        Get-SwsdMarkedWindows | Where-Object { $_.Current.Name -eq 'SWSD for AI apps' -and -not $_.Current.IsOffscreen } | Select-Object -First 1
    }
    $processes.Add([Diagnostics.Process]::GetProcessById($window.Current.ProcessId))
    $condition = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::AutomationIdProperty, 'setupInstall')
    $control = $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
    if (-not $control -or $control.Current.Name -ne $ExpectedControlName) { throw 'The setup window did not expose the expected first-run control.' }
    return $window
}

function Close-SwsdSetupWindow($Window) {
    $id = $Window.Current.ProcessId
    $process = $processes | Where-Object { $_.Id -eq $id } | Select-Object -Last 1
    $Window.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern).Close()
    if (-not $process.WaitForExit(15000)) { throw 'The fixture window did not close.' }
}

function Assert-SwsdLaunchError([string]$Expected, [string]$Category) {
    $launch = Open-SwsdShortcut
    $dialog = Wait-SwsdUi 'the native startup error dialog' {
        Get-SwsdFixtureWindows '' $launch.Id | Where-Object {
            $_.Current.ClassName -eq '#32770' -and $_.Current.Name -eq 'SWSD Setup' -and -not $_.Current.IsOffscreen
        } | Select-Object -First 1
    }
    $handle = [IntPtr]$dialog.Current.NativeWindowHandle
    $message = Wait-SwsdUi "dialog text for $Expected" { [SwsdWindowProbe]::DialogText($handle) } 5
    if ($Category -eq 'missing-client') {
        $duplicate = Open-SwsdShortcut
        if (-not $duplicate.WaitForExit(5000) -or $duplicate.ExitCode -ne 0 -or $launch.HasExited) {
            throw 'A second launch did not exit quietly while the original startup dialog was open.'
        }
    }
    $pattern = $null
    if ($dialog.TryGetCurrentPattern([Windows.Automation.WindowPattern]::Pattern, [ref]$pattern)) { $pattern.Close() }
    elseif (-not [SwsdWindowProbe]::CloseDialog($handle)) { throw 'Could not dismiss the fixture startup dialog.' }
    if (-not $launch.WaitForExit(10000) -or $launch.ExitCode -eq 0) { throw 'The startup error did not exit with a failure.' }
    if ($message -notmatch $Expected -or $message.Contains('fake-SWSD-secret')) {
        throw ('Expected the dialog text to match "' + $Expected + '". Observed "' + $message.Replace('fake-SWSD-secret', '[REDACTED]') + '".')
    }
    if ($Category) {
        $entry = Get-Content -LiteralPath $log -Tail 1
        if ($entry -notmatch ('\[launcher\] ' + $Category) -or $entry -match 'fake-SWSD-secret|Manage-Swsd\.ps1|[A-Z]:\\') {
            throw 'The fresh launcher log entry did not contain only the expected diagnostic classification.'
        }
    }
    Write-Output "PASS: verified native startup guidance for $Expected."
}

try {
    [void][IO.Directory]::CreateDirectory($package)
    foreach ($folder in @('.codex-plugin', 'scripts', 'assets')) {
        Copy-Item -LiteralPath (Join-Path $root $folder) -Destination $package -Recurse
    }
    $recipe = Join-Path $package 'runtime'
    [void][IO.Directory]::CreateDirectory($recipe)
    Copy-Item -LiteralPath (Join-Path $root 'runtime/package.json'), (Join-Path $root 'runtime/package-lock.json') -Destination $recipe
    $common = Join-Path $package 'scripts\Common.ps1'
    $manage = Join-Path $package 'scripts\Manage-Swsd.ps1'
    $source = [IO.File]::ReadAllText($common)
    $homeLine = '$script:SwsdHome = Join-Path ([Environment]::GetFolderPath(''LocalApplicationData'')) ''swsd-mcp'''
    if (-not $source.Contains($homeLine)) { throw 'Cannot safely redirect the fixture SWSD home.' }
    $fixtureCredentials = @'
if (-not ('SwsdDesktop.Credentials' -as [type])) {
    Add-Type -TypeDefinition @"
namespace SwsdDesktop {
    public static class Credentials {
        public static bool Exists(string target) { return false; }
        public static string Read(string target) { throw new System.InvalidOperationException("Credential reads are forbidden."); }
        public static void Save(string target, string value) { throw new System.InvalidOperationException("Credential writes are forbidden."); }
        public static void Remove(string target) { throw new System.InvalidOperationException("Credential deletes are forbidden."); }
    }
}
"@
}
'@
    $fixtureHome = '$script:SwsdHome = ' + "'" + $homePath.Replace("'", "''") + "'"
    [IO.File]::WriteAllText($common, $fixtureCredentials + [Environment]::NewLine + $source.Replace($homeLine, $fixtureHome), [Text.UTF8Encoding]::new($true))
    $source = [IO.File]::ReadAllText($manage)
    $firstLine = $source.IndexOf([char]10) + 1
    $observe = "[IO.File]::WriteAllText('" + $observedSource.Replace("'", "''") + "', " + '$PSScriptRoot)' + [Environment]::NewLine
    $fixtureManage = $source.Insert($firstLine, $observe)
    $fixtureManage = $fixtureManage.Replace('if (-not ($isolatedUi -or $CheckOnly)) { Move-SwsdWorkingDirectory }',
        ('$script:SwsdShortcutDirectory = ''{0}''; $script:SwsdLauncherDirectory = ''{1}''; Move-SwsdWorkingDirectory' -f
            $shortcuts.Replace("'", "''"), $launcherDirectory.Replace("'", "''")))
    [IO.File]::WriteAllText($manage, $fixtureManage, [Text.UTF8Encoding]::new($true))
    . $common
    function Invoke-SwsdNpm { throw 'Fixture stopped before tool installation.' }
    try {
        Install-SwsdTools -SourceRoot $package -LauncherDirectory $launcherDirectory -ShortcutDirectory $shortcuts
        throw 'The fixture should stop before installing tools.'
    } catch { if ($_.Exception.Message -ne 'Fixture stopped before tool installation.') { throw } }

    $shell = New-Object -ComObject WScript.Shell
    $saved = $shell.CreateShortcut($shortcut)
    if ($saved.TargetPath -ne (Join-Path $launcherDirectory 'SwsdSetup.exe') -or
        $saved.WorkingDirectory -ne [Environment]::GetFolderPath('UserProfile') -or $saved.Arguments) { throw 'Installer did not save the compiled Start shortcut.' }
    $first = Open-SwsdShortcut
    $window = Wait-SwsdSetupWindow
    if (-not $first.WaitForExit(10000) -or $first.ExitCode) { throw 'Launcher did not receive the ready event.' }
    $clientRoot = Join-Path $homePath 'client'
    $client = Join-Path $clientRoot $script:SwsdClientVersion
    if ([IO.File]::ReadAllText($observedSource) -ne $client) { throw 'Setup did not launch the active client.' }
    $handle = [IntPtr]$window.Current.NativeWindowHandle
    [void][SwsdWindowProbe]::ShowWindowAsync($handle, 6) # SW_MINIMIZE
    $null = Wait-SwsdUi 'the fixture window to minimize' { [SwsdWindowProbe]::IsIconic($handle) } 5
    $second = Open-SwsdShortcut
    if (-not $second.WaitForExit(10000) -or $second.ExitCode) { throw 'Relaunch failed.' }
    $null = Wait-SwsdUi 'the existing setup window to restore' { -not [SwsdWindowProbe]::IsIconic($handle) } 5
    $windows = @(Get-SwsdMarkedWindows)
    if ($windows.Count -ne 1 -or [IntPtr]$windows[0].Current.NativeWindowHandle -ne $handle) { throw 'Relaunch opened a different setup window.' }
    $directStart = New-Object Diagnostics.ProcessStartInfo
    $directStart.FileName = Get-SwsdPowerShellPath
    $directStart.Arguments = '-NoProfile -STA -File "' + $manage + '"'
    $directStart.UseShellExecute = $false; $directStart.CreateNoWindow = $true
    $direct = [Diagnostics.Process]::Start($directStart)
    $processes.Add($direct)
    if (-not $direct.WaitForExit(10000) -or $direct.ExitCode -ne 0 -or @(Get-SwsdMarkedWindows).Count -ne 1) { throw 'Opening setup from the plugin did not recognize the existing Start menu instance.' }
    Close-SwsdSetupWindow $window

    foreach ($version in @('3.9.0', '3.10.0')) {
        $path = Join-Path $clientRoot $version
        Copy-Item -LiteralPath $client -Destination $path -Recurse
        Write-SwsdAtomicText (Join-Path $path 'client-version.txt') $version
    }
    [void][IO.Directory]::CreateDirectory((Join-Path $clientRoot '90.0.0'))
    Write-SwsdAtomicText (Join-Path $clientRoot 'active.txt') '..\..\other'
    $launch = Open-SwsdShortcut
    $window = Wait-SwsdSetupWindow
    if ([IO.File]::ReadAllText($observedSource) -ne (Join-Path $clientRoot '3.10.0')) { throw 'The launcher did not fall back in numeric version order.' }
    Close-SwsdSetupWindow $window
    if (-not $launch.WaitForExit(10000) -or $launch.ExitCode) { throw 'Fallback launch did not acknowledge readiness.' }

    Remove-SwsdOwnedTree ([IO.Path]::GetDirectoryName($homePath)) $homePath
    $env:PATH = [Environment]::SystemDirectory
    $launch = Open-SwsdShortcut
    $window = Wait-SwsdSetupWindow 'Install Node.js'
    $env:PATH = $originalPath
    if ([IO.File]::ReadAllText($observedSource) -ne (Join-Path $package 'scripts')) { throw 'Setup did not recover from the recorded plugin with the entire home missing.' }
    Close-SwsdSetupWindow $window
    if (-not $launch.WaitForExit(10000) -or $launch.ExitCode) { throw 'Recovery launch did not acknowledge readiness.' }

    $env:PSExecutionPolicyPreference = 'Restricted'
    Assert-SwsdLaunchError 'execution policy blocked SWSD Setup.*Ask IT' 'script-policy'
    $env:PSExecutionPolicyPreference = $originalPolicy
    $settings = Join-Path $homePath 'settings.json'
    [IO.File]::WriteAllText($settings, '{"baseUrl": "fake-SWSD-secret"')
    Assert-SwsdLaunchError 'closed before it could open' 'startup-error'
    [IO.File]::Delete($settings)
    [IO.File]::WriteAllText($manage, "throw 'fake-SWSD-secret'", [Text.UTF8Encoding]::new($true))
    Assert-SwsdLaunchError 'closed before it could open' 'early-exit'
    [IO.File]::Delete($manage)
    Assert-SwsdLaunchError 'could not find its files' 'missing-client'
    [IO.File]::Delete($log)
    [IO.Directory]::Delete((Split-Path $log))
    [IO.File]::WriteAllText((Split-Path $log), 'Block the log directory without touching permissions.')
    Assert-SwsdLaunchError 'could not find its files' ''
    [IO.File]::Delete((Split-Path $log))
    [IO.File]::WriteAllText($manage, $fixtureManage, [Text.UTF8Encoding]::new($true))
    [IO.File]::WriteAllText((Join-Path $package 'scripts\launcher\SwsdSetup.cs'), 'invalid C# fixture')
    try { Install-SwsdTools -SourceRoot $package -LauncherDirectory $launcherDirectory -ShortcutDirectory $shortcuts }
    catch { if ($_.Exception.Message -ne 'Fixture stopped before tool installation.') { throw } }
    $fallback = $shell.CreateShortcut($shortcut)
    if ($fallback.TargetPath -ne (Join-Path $launcherDirectory 'SwsdSetup.exe') -or $fallback.Arguments -or
        (Get-Content -LiteralPath $log -Tail 1) -notmatch 'launcher-deployment-failed compiler-exit=') {
        throw 'Compiler failure did not log the reason and preserve the verified launcher shortcut.'
    }
    Write-Output 'PASS: shell-opened Start shortcut, restored one WPF window, recovered by numeric client and plugin source without Node, dismissed redacted errors, and verified compiler fallback.'
} finally {
    $env:PSExecutionPolicyPreference = $originalPolicy
    $env:PATH = $originalPath
    if (Test-Path -LiteralPath $fixture) {
        foreach ($window in @(Get-SwsdMarkedWindows)) {
            try { $processes.Add([Diagnostics.Process]::GetProcessById($window.Current.ProcessId)) } catch {}
        }
        foreach ($process in $processes) {
            try { if (-not $process.HasExited) { $process.Kill(); [void]$process.WaitForExit(5000) } }
            finally { $process.Dispose() }
        }
        $temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
        if ([IO.Path]::GetDirectoryName($fixture) -ne $temp -or [IO.Path]::GetFileName($fixture) -notmatch '^swsd-start-[a-f0-9]{32}$') { throw 'Unsafe Start shortcut fixture cleanup path.' }
        Remove-Item -LiteralPath $fixture -Recurse -Force
    }
}
