$ErrorActionPreference = 'Stop'
# Make any accidental credential access fail; this check uses no native credentials.
Add-Type -TypeDefinition @'
namespace SwsdDesktop {
  public static class Credentials {
    public static string Read(string target) { throw new System.InvalidOperationException("Credential reads are forbidden in this test."); }
    public static void Save(string target, string secret) { throw new System.InvalidOperationException("Credential writes are forbidden in this test."); }
    public static bool Exists(string target) { return false; }
    public static int Removes;
    public static void Remove(string target) {
      if (target != "swsd-mcp/test-uninstall") throw new System.InvalidOperationException("Unexpected credential target.");
      Removes++;
    }
  }
}
'@
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../plugins/swsd')).Path
$temporary = Join-Path ([IO.Path]::GetTempPath()) ('swsd-install-test-' + [guid]::NewGuid().ToString('N'))
$originalLocalAppData = $env:LOCALAPPDATA
$env:LOCALAPPDATA = Join-Path $temporary 'local-app-data'
$shortcuts = Join-Path $temporary 'shortcuts'
$launcherDirectory = Join-Path $temporary 'programs\SWSD Setup'
try {
    . (Join-Path $root 'scripts/Common.ps1')
    # GetFolderPath('LocalApplicationData') does not follow the process env override.
    $script:SwsdHome = Join-Path $env:LOCALAPPDATA 'swsd-mcp'
    New-Item -ItemType Directory -Path $shortcuts -Force | Out-Null
    $manifest = Get-Content -LiteralPath (Join-Path $root '.codex-plugin/plugin.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $mcp = Get-Content -LiteralPath (Join-Path $root '.mcp.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($manifest.version -ne $script:SwsdClientVersion) { throw 'Plugin and client versions differ.' }
    if ($mcp.mcpServers.swsd.args[-1] -notlike "*client/$script:SwsdClientVersion/Start-Swsd.ps1*") { throw 'MCP manifest points to a different client version.' }

    # Reject an old recipe before creating any runtime/client files.
    $stale = Join-Path $temporary 'stale-source'
    New-Item -ItemType Directory -Path (Join-Path $stale 'runtime') -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $root 'runtime/package-lock.json') -Destination (Join-Path $stale 'runtime')
    '{"dependencies":{"swsd-mcp":"0.0.0-test-only"}}' | Set-Content -LiteralPath (Join-Path $stale 'runtime/package.json')
    $rejected = $false
    try { Install-SwsdTools -SourceRoot $stale -ShortcutDirectory $shortcuts -LauncherDirectory $launcherDirectory } catch {
        if ($_.Exception.Message -notlike 'The SWSD runtime recipe does not match*') { throw }
        $rejected = $true
    }
    if (-not $rejected -or (Test-Path -LiteralPath $script:SwsdHome)) { throw 'A stale recipe was not rejected before installation.' }

    $shell = New-Object -ComObject WScript.Shell
    $shortcutPath = Join-Path $shortcuts 'SWSD Setup.lnk'
    $legacyPath = Join-Path $shortcuts 'SolarWinds Service Desk Setup.lnk'
    $legacyClient = Join-Path (Split-Path $script:SwsdHome) 'GAIConsultants\SWSD-MCP\client\2.3.3'
    New-Item -ItemType Directory -Path $legacyClient -Force | Out-Null
    $legacyFile = Join-Path $legacyClient 'Manage-Swsd.ps1'
    Set-Content -LiteralPath $legacyFile 'Legacy installation fixture'
    foreach ($previousPath in @($shortcutPath, $legacyPath)) {
        $legacy = $shell.CreateShortcut($previousPath)
        $legacy.TargetPath = Get-SwsdPowerShellPath
        $legacyScript = if ($previousPath -eq $legacyPath) { $legacyFile } else { Join-Path $script:SwsdHome 'client\2.3.3\Manage-Swsd.ps1' }
        $legacy.Arguments = '-NoProfile -STA -WindowStyle Hidden -File "' + $legacyScript + '"'
        $legacy.Save()
    }
    Install-SwsdTools -SourceRoot $root -ShortcutDirectory $shortcuts -LauncherDirectory $launcherDirectory
    $client = Join-Path $script:SwsdHome "client/$script:SwsdClientVersion"
    $package = Get-Content -LiteralPath (Join-Path $script:SwsdHome "runtime/$script:SwsdPackageVersion/node_modules/swsd-mcp/package.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($package.version -ne $script:SwsdPackageVersion -or -not (Test-Path -LiteralPath (Get-SwsdEntryPoint))) { throw 'Pinned server was not installed.' }
    foreach ($name in @('Common.ps1','Manage-Swsd.ps1','Start-Swsd.ps1','Initialize-SwsdPowerShell.ps1','Get-SwsdVisibleUiSkipReason.ps1')) {
        if ((Get-FileHash -LiteralPath (Join-Path $root "scripts/$name")).Hash -ne (Get-FileHash -LiteralPath (Join-Path $client $name)).Hash) { throw "Installed $name differs from source." }
        $bytes = [IO.File]::ReadAllBytes((Join-Path $client $name))
        if ($bytes.Length -lt 3 -or $bytes[0] -ne 0xef -or $bytes[1] -ne 0xbb -or $bytes[2] -ne 0xbf) { throw "Installed $name lost its UTF-8 BOM." }
    }
    foreach ($name in @('package.json','package-lock.json')) {
        if ((Get-FileHash -LiteralPath (Join-Path $root "runtime/$name")).Hash -ne (Get-FileHash -LiteralPath (Join-Path $client "runtime/$name")).Hash) { throw "Repair recipe $name differs from source." }
    }
    foreach ($name in @('tool-catalog.json','CHANGELOG.md','jwt-help/jwt-help-profile-crop.png','jwt-help/jwt-help-actions-crop.png')) {
        if ((Get-FileHash -LiteralPath (Join-Path $root "assets/$name")).Hash -ne (Get-FileHash -LiteralPath (Join-Path $client "assets/$name")).Hash) { throw "Installed WPF asset $name differs from source." }
    }
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $exe = Join-Path $launcherDirectory 'SwsdSetup.exe'
    if ($shortcut.TargetPath -ne $exe -or $shortcut.WorkingDirectory -ne [Environment]::GetFolderPath('UserProfile') -or $shortcut.Arguments) { throw 'Shortcut target, working directory, or arguments differ from the stable launcher.' }
    if (-not [IO.File]::Exists($exe) -or (Test-Path -LiteralPath $legacyPath) -or -not [IO.File]::Exists($legacyFile)) { throw 'The launcher did not compile or legacy shortcut migration changed the wrong files.' }
    $desktop = Get-SwsdStatus -IncludeDesktop -ShortcutDirectory $shortcuts -LauncherDirectory $launcherDirectory
    if (-not ($desktop.clientReady -and $desktop.launcherReady)) { throw 'The installed client and Start launcher must both report ready.' }
    if ([IO.File]::ReadAllText((Join-Path $script:SwsdHome 'client\active.txt')).Trim() -ne $script:SwsdClientVersion) { throw 'Active client pointer was not published.' }

    # Repair from the installed generation with a damaged client, using the recorded package.
    $legacy = $shell.CreateShortcut($legacyPath)
    $legacy.TargetPath = Get-SwsdPowerShellPath
    $legacy.Arguments = '-NoProfile -STA -WindowStyle Hidden -File "' + (Join-Path $temporary 'unrelated.ps1') + '"'
    $legacy.Save()
    $unrelatedHash = (Get-FileHash -LiteralPath $legacyPath).Hash
    Save-SwsdSettings -BaseUrl 'https://apieu.samanage.com' -Profile 'knowledge'
    $settingsPath = Join-Path $script:SwsdHome 'settings.json'
    $settingsHash = (Get-FileHash -LiteralPath $settingsPath).Hash
    $helpImage = 'assets\jwt-help\jwt-help-profile-crop.png'
    $repairRecord = Join-Path $launcherDirectory 'plugin-source.txt'
    [IO.File]::Delete((Join-Path $client $helpImage))
    Write-SwsdAtomicText (Join-Path $script:SwsdHome 'client\active.txt') '99.0.0'
    $originalRecord = [IO.File]::ReadAllText($repairRecord).TrimEnd("`r", "`n")
    Write-SwsdAtomicText $repairRecord (Join-Path $temporary 'missing-package\scripts')
    try {
        Install-SwsdTools -SourceRoot $client -ShortcutDirectory $shortcuts -LauncherDirectory $launcherDirectory
        throw 'Repair returned success without an independent package.'
    } catch {
        if ($_.Exception.Message -notlike 'The SWSD repair package is missing*') { throw }
    }
    Write-SwsdAtomicText $repairRecord $originalRecord
    Install-SwsdTools -SourceRoot $client -ShortcutDirectory $shortcuts -LauncherDirectory $launcherDirectory
    if ((Get-FileHash -LiteralPath (Join-Path $client $helpImage)).Hash -ne (Get-FileHash -LiteralPath (Join-Path $root $helpImage)).Hash -or
        [IO.File]::ReadAllText((Join-Path $script:SwsdHome 'client\active.txt')).Trim() -ne $script:SwsdClientVersion) {
        throw 'Repair did not restore the help image from the package and replace the stale higher pointer.'
    }
    if ((Get-FileHash -LiteralPath $settingsPath).Hash -ne $settingsHash) { throw 'Repair changed saved settings.' }
    if ((Get-FileHash -LiteralPath $legacyPath).Hash -ne $unrelatedHash) { throw 'Repair modified an unrelated same-name link.' }

    # A compiler failure must preserve the verified launcher and its link bytes.
    $broken = Join-Path $temporary 'broken-package'
    New-Item -ItemType Directory -Path (Join-Path $broken 'runtime') -Force | Out-Null
    foreach ($name in @('.codex-plugin', 'scripts', 'assets')) {
        Copy-Item -LiteralPath (Join-Path $root $name) -Destination $broken -Recurse
    }
    foreach ($name in @('package.json', 'package-lock.json')) {
        Copy-Item -LiteralPath (Join-Path $root "runtime\$name") -Destination (Join-Path $broken 'runtime')
    }
    $brokenSource = Join-Path $broken 'scripts\launcher\SwsdSetup.cs'
    Add-Content -LiteralPath $brokenSource -Value "`n#error Test compiler failure"
    $launcherHash = (Get-FileHash -LiteralPath $exe).Hash
    $linkHash = (Get-FileHash -LiteralPath $shortcutPath).Hash
    $warnings = @()
    Install-SwsdTools -SourceRoot $broken -ShortcutDirectory $shortcuts -LauncherDirectory $launcherDirectory -WarningVariable warnings
    if ((Get-FileHash -LiteralPath $exe).Hash -ne $launcherHash -or (Get-FileHash -LiteralPath $shortcutPath).Hash -ne $linkHash -or
        ($warnings -join ' ') -notmatch 'existing launcher is still available') { throw 'A failed compile replaced the verified launcher or shortcut.' }
    $noLauncher = Join-Path $temporary 'fallback-programs\SWSD Setup'
    $fallbackLinks = Join-Path $temporary 'fallback-shortcuts'
    $warnings = @()
    Install-SwsdTools -SourceRoot $broken -ShortcutDirectory $fallbackLinks -LauncherDirectory $noLauncher -WarningVariable warnings
    $fallback = $shell.CreateShortcut((Join-Path $fallbackLinks 'SWSD Setup.lnk'))
    if ($fallback.TargetPath -ne (Get-SwsdPowerShellPath) -or $fallback.WorkingDirectory -ne [Environment]::GetFolderPath('UserProfile') -or
        $fallback.Arguments -cne ('-NoProfile -STA -WindowStyle Hidden -File "' + (Join-Path $broken 'scripts\Manage-Swsd.ps1') + '"') -or
        ($warnings -join ' ') -notmatch 'opens setup from the installed SWSD plugin') {
        throw 'First-time compiler failure did not provide a safe shortcut to the independent package.'
    }
    Install-SwsdTools -SourceRoot $root -ShortcutDirectory $shortcuts -LauncherDirectory $launcherDirectory
    # Exercise installed client validation separately from the shell-open test.
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = Get-SwsdPowerShellPath
    $start.Arguments = '-NoProfile -STA -File "' + (Join-Path $client 'Manage-Swsd.ps1') + '" -ValidateUi'
    $start.UseShellExecute = $false; $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
    # A direct start can inherit PowerShell 7 paths from its parent process.
    $start.EnvironmentVariables['PSModulePath'] = Join-Path $env:ProgramFiles 'PowerShell\7\Modules'
    $process = New-Object Diagnostics.Process
    $process.StartInfo = $start
    try {
        [void]$process.Start()
        $stdout = $process.StandardOutput.ReadToEndAsync(); $stderr = $process.StandardError.ReadToEndAsync()
        # The full companion suite now applies 25 themes, exercises the custom
        # profile builder, and measures six previews. Allow slower desktops to
        # finish those assertions; keep a bounded watchdog for actual hangs.
        if (-not $process.WaitForExit(300000)) { $process.Kill(); throw 'Installed WPF validation timed out.' }
        $uiOutput = $stdout.GetAwaiter().GetResult(); $uiErrors = $stderr.GetAwaiter().GetResult()
        if ($process.ExitCode -ne 0 -or $uiOutput -notmatch '(?m)^PASS:') { throw "Installed WPF validation failed: $uiErrors" }
        Write-Output $uiOutput.Trim()
    } finally { $process.Dispose() }
    $script:SwsdCredentialTarget='swsd-mcp/test-uninstall'
    $savedProfile = Save-SwsdCustomProfile ([pscustomobject]@{name='Keep on uninstall';version=1;tools=@('swsd_get_incident')})
    $uninstall = @{
        ShortcutDirectory=$shortcuts; LauncherDirectory=$launcherDirectory
        ConfirmSettings={ 'No' }; ConfirmCredential={ 'No' }
    }
    if (Uninstall-SwsdSetup @uninstall -ConfirmUninstall { 'No' }) { throw 'Cancelled uninstall reported success.' }
    if (-not (Test-Path -LiteralPath $exe)) { throw 'Cancelled uninstall modified the installation.' }
    $repairCopy = Join-Path $script:SwsdHome 'repair-source\keep.txt'
    New-Item -ItemType Directory -Path (Split-Path $repairCopy) -Force | Out-Null
    Set-Content -LiteralPath $repairCopy 'Keep this independent copy.'

    # Run the installed code from a process whose native cwd and PS location
    # point inside the client, as with a direct launch from an old shortcut.
    $scriptPath = Join-Path $client 'uninstall-test.ps1'
    @'
param($HomePath, $Shortcuts, $LauncherDirectory)
$ErrorActionPreference = 'Stop'
if ([Environment]::CurrentDirectory -ne $PSScriptRoot -or $PWD.Path -ne $PSScriptRoot) { throw 'The process did not start inside the installed client.' }
. "$PSScriptRoot\Common.ps1"
$script:SwsdHome = $HomePath
if (-not (Uninstall-SwsdSetup -ShortcutDirectory $Shortcuts -LauncherDirectory $LauncherDirectory -ConfirmUninstall { 'Yes' } -ConfirmSettings { 'No' } -ConfirmCredential { 'No' })) {
    throw 'Uninstall did not finish.'
}
if ([Environment]::CurrentDirectory -ne [Environment]::GetFolderPath('UserProfile') -or [IO.Directory]::Exists($PSScriptRoot)) {
    throw 'Uninstall returned before leaving and removing the installed client.'
}
'@ | Set-Content -LiteralPath $scriptPath -Encoding UTF8
    $start.Arguments = '-NoProfile -NonInteractive -File "' + $scriptPath + '" "' + $script:SwsdHome + '" "' + $shortcuts + '" "' + $launcherDirectory + '"'
    $start.WorkingDirectory = $client
    $process = [Diagnostics.Process]::Start($start)
    try {
        $stdout = $process.StandardOutput.ReadToEndAsync(); $stderr = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit(60000)) { $process.Kill(); throw 'Uninstall from the installed client timed out.' }
        if ($process.ExitCode -ne 0) { throw "Uninstall from the installed client failed: $($stderr.Result)" }
    } finally { $process.Dispose() }
    foreach ($removed in @($exe,$shortcutPath,(Join-Path $script:SwsdHome 'client'),(Join-Path $script:SwsdHome 'runtime'))) {
        if (Test-Path -LiteralPath $removed) { throw 'Uninstall left installed SWSD files or shortcuts.' }
    }
    if ([SwsdDesktop.Credentials]::Removes -ne 0 -or -not (Test-Path -LiteralPath $settingsPath) -or -not (Test-Path -LiteralPath $savedProfile.path) -or
        (Get-FileHash -LiteralPath $legacyPath).Hash -ne $unrelatedHash -or -not (Test-Path -LiteralPath $repairCopy)) { throw 'Uninstall did not preserve settings, profiles, credentials, unrelated shortcuts or the local repair copy by default.' }
    $legacy = $shell.CreateShortcut($legacyPath)
    $legacy.TargetPath = Get-SwsdPowerShellPath
    $legacy.Arguments = '-NoProfile -STA -WindowStyle Hidden -File "' + $legacyFile + '"'
    $legacy.Save()
    $uninstall.ConfirmSettings={ 'Yes' }; $uninstall.ConfirmCredential={ 'Yes' }
    if (-not (Uninstall-SwsdSetup @uninstall -ConfirmUninstall { 'Yes' }) -or [SwsdDesktop.Credentials]::Removes -ne 1 -or
        (Test-Path -LiteralPath $settingsPath) -or (Test-Path -LiteralPath $savedProfile.path) -or (Test-Path -LiteralPath $legacyPath) -or
        -not (Test-Path -LiteralPath $legacyFile) -or -not (Test-Path -LiteralPath $repairCopy)) { throw 'Explicit settings and credential cleanup or legacy shortcut removal failed.' }
    Write-Output "PASS: isolated install, repair, migration and uninstall consent for server $script:SwsdPackageVersion and client $script:SwsdClientVersion."
} finally {
    $env:LOCALAPPDATA = $originalLocalAppData
    $resolved = [IO.Path]::GetFullPath($temporary)
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if (-not $resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or
        [IO.Path]::GetFileName($resolved) -notmatch '^swsd-install-test-[a-f0-9]{32}$') { throw 'Unsafe temporary cleanup path.' }
    # npm dependencies can exceed Windows PowerShell 5.1's path limit. Node is
    # already required by this test and its native filesystem API handles them.
    # This only removes the unique fixture created by this invocation.
    & node --input-type=module -e "import { rmSync } from 'node:fs'; import { resolve, dirname, basename } from 'node:path'; const target = resolve(process.argv[1]); const fixtureRoot = resolve(process.argv[2]); if (dirname(target).toLowerCase() !== fixtureRoot.toLowerCase() || !/^swsd-install-test-[a-f0-9]{32}$/.test(basename(target))) throw new Error('Unsafe temporary cleanup path'); rmSync(target, { recursive: true, force: true });" $resolved $tempRoot
    if ($LASTEXITCODE -ne 0 -or (Test-Path -LiteralPath $resolved)) { throw "Temporary fixture cleanup failed: $resolved" }
}
