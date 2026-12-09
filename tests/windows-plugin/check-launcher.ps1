$ErrorActionPreference='Stop'
$temporary=Join-Path ([IO.Path]::GetTempPath()) ('swsd-launcher-test-'+[guid]::NewGuid().ToString('N'))
$originalProfileFile=$env:SWSD_PROFILE_FILE; $originalTools=$env:SWSD_TOOLS
try {
    New-Item -ItemType Directory -Path $temporary | Out-Null
    . (Join-Path $PSScriptRoot '../../plugins/swsd/scripts/Common.ps1')
    $script:SwsdHome=$temporary

    # Exercise only the guard, with no route into a desktop check.
    $visibleUiVariables = 'CI', 'GITHUB_ACTIONS', 'SWSD_ALLOW_VISIBLE_UI_TESTS'
    $visibleUiEnvironment = @{}
    try {
        foreach ($name in $visibleUiVariables) {
            $visibleUiEnvironment[$name] = [Environment]::GetEnvironmentVariable($name)
            [Environment]::SetEnvironmentVariable($name, $null)
        }
        $skip = & "$PSScriptRoot\..\..\plugins\swsd\scripts\Get-SwsdVisibleUiSkipReason.ps1"
        if ($skip -cne 'SKIPPED: this check opens real windows on the desktop. Set SWSD_ALLOW_VISIBLE_UI_TESTS=1 to run it deliberately.') {
            throw 'The shared visible UI guard did not skip a default local run.'
        }
    } finally {
        foreach ($name in $visibleUiEnvironment.Keys) { [Environment]::SetEnvironmentVariable($name, $visibleUiEnvironment[$name]) }
    }
    Write-Output 'PASS: the shared guard skips visible desktop checks by default.'

    # A fresh Repair runspace must find Get-FileHash even with an inherited PS7-only path.
    $commonPath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../plugins/swsd/scripts/Common.ps1'))
    $modulePath = $env:PSModulePath
    foreach ($component in @('PowerShell\7\Modules', 'PowerShell\Modules')) {
        $worker = [PowerShell]::Create()
        try {
            $env:PSModulePath = Join-Path $env:ProgramFiles $component
            [void]$worker.AddScript({
                param($CommonPath)
                . $CommonPath
                (Get-FileHash -LiteralPath $CommonPath).Hash
            }).AddArgument($commonPath)
            $hash = $worker.Invoke()
            if ($worker.HadErrors -or $hash.Count -ne 1 -or $hash[0] -cnotmatch '^[0-9A-F]{64}$' -or
                ($env:PSModulePath -split ';') -notcontains (Join-Path $PSHOME 'Modules')) {
                throw "A clean Windows PowerShell module path was not restored in the Repair runspace: $($worker.Streams.Error)"
            }
        } finally {
            $worker.Dispose()
            $env:PSModulePath = $modulePath
        }
    }
    Write-Output 'PASS: fresh Repair runspaces restore Windows PowerShell modules and run Get-FileHash.'

    # Compile the real Report method with its sole native dialog entry point replaced.
    $launcherSource = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '../../plugins/swsd/scripts/launcher/SwsdSetup.cs'))
    $messageBox = '(?m)^    \[DllImport\("user32\.dll", CharSet = CharSet\.Unicode\)\] private static extern int MessageBox\(IntPtr owner, string text, string title, uint flags\);\r?$'
    if ([regex]::Matches($launcherSource, $messageBox).Count -ne 1) { throw 'Cannot safely replace the native MessageBox in the launcher test.' }
    $launcherSource = [regex]::Replace($launcherSource, $messageBox, '    private static int MessageBox(IntPtr owner, string text, string title, uint flags) { return SwsdDialogProbe.Show(flags); }')
    $dialogProbe = @'
public static class SwsdDialogProbe {
    private static readonly ManualResetEventSlim shown = new ManualResetEventSlim(false);
    private static readonly ManualResetEventSlim dismissed = new ManualResetEventSlim(false);
    private static int calls;
    private static uint flags;

    public static int Show(uint options) {
        flags = options;
        Interlocked.Increment(ref calls);
        shown.Set();
        if (!dismissed.Wait(15000)) throw new TimeoutException("Dialog test was not released.");
        return 1;
    }

    private static int Report(string home) {
        var method = typeof(SwsdSetup).GetMethod("Report", System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic);
        return (int)method.Invoke(null, new object[] { home, "test-error", "fixture", null, null });
    }

    public static string Resolve(string home, string location, out string version) {
        var method = typeof(SwsdSetup).GetMethod("ResolveScript", System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic);
        object[] args = { home, location, null };
        string result = (string)method.Invoke(null, args);
        version = (string)args[2];
        return result;
    }

    public static int Open(string home, string script, string version) {
        var method = typeof(SwsdSetup).GetMethod("Open", System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic);
        return (int)method.Invoke(null, new object[] { home, script, version });
    }

    public static void Verify(string home) {
        var first = Task.Factory.StartNew(() => Report(home));
        try {
            if (!shown.Wait(5000) || first.IsCompleted || flags != 0x00010010)
                throw new InvalidOperationException("The first report did not stay in its modal error call.");
            var second = Task.Factory.StartNew(() => Report(home));
            if (!second.Wait(5000) || second.Result != 0 || calls != 1 || first.IsCompleted)
                throw new InvalidOperationException("A concurrent report failed to exit quietly while the first dialog was open.");
        }
        finally { dismissed.Set(); }
        if (!first.Wait(5000) || first.Result != 1 || Report(home) != 1 || calls != 2)
            throw new InvalidOperationException("The first report failed to exit or release its dialog mutex after dismissal.");
    }
}
'@
    Add-Type -ReferencedAssemblies System.Web.Extensions -TypeDefinition ($launcherSource + [Environment]::NewLine + $dialogProbe)
    [SwsdDialogProbe]::Verify($temporary)
    Write-Output 'PASS: one modal launcher error at a time, verified with a stubbed MessageBox.'

    $clientRoot = Join-Path $temporary 'client'
    $launcherDirectory = Join-Path $temporary 'launcher'
    [void][IO.Directory]::CreateDirectory($launcherDirectory)
    $package = Join-Path $temporary 'plugin'
    $packageScripts = Join-Path $package 'scripts'
    $workingClient = Join-Path $clientRoot '3.4.6'
    $brokenClient = Join-Path $clientRoot '99.0.0'
    function New-LauncherFixture([string]$Scripts, [string]$Assets, [string]$Version) {
        foreach ($name in @('Manage-Swsd.ps1', 'Common.ps1', 'Initialize-SwsdPowerShell.ps1', 'Start-Swsd.ps1', 'launcher\SwsdSetup.cs')) {
            $file = Join-Path $Scripts $name
            [void][IO.Directory]::CreateDirectory((Split-Path $file))
            Set-Content -LiteralPath $file '# Launcher fixture'
        }
        foreach ($name in @('assets\tool-catalog.json','assets\CHANGELOG.md','runtime\package.json','runtime\package-lock.json')) {
            $file = Join-Path $Assets $name
            [void][IO.Directory]::CreateDirectory((Split-Path $file))
            Set-Content -LiteralPath $file 'Launcher fixture'
        }
        if ($Scripts -eq $Assets) {
            Write-SwsdAtomicText (Join-Path $Scripts 'client-version.txt') $Version
        } else {
            $manifest = Join-Path $Assets '.codex-plugin\plugin.json'
            [void][IO.Directory]::CreateDirectory((Split-Path $manifest))
            @{ name='swsd'; version=$Version } | ConvertTo-Json | Set-Content -LiteralPath $manifest -Encoding UTF8
        }
    }
    New-LauncherFixture $workingClient $workingClient '3.4.6'
    New-LauncherFixture $brokenClient $brokenClient '99.0.0'
    New-LauncherFixture $packageScripts $package '3.4.6'
    Write-SwsdAtomicText (Join-Path $launcherDirectory 'plugin-source.txt') $packageScripts
    $pointer = Join-Path $clientRoot 'active.txt'
    Write-SwsdAtomicText $pointer '99.0.0'
    [IO.File]::Delete((Join-Path $brokenClient 'Initialize-SwsdPowerShell.ps1'))
    $version = $null
    $workingScript = Join-Path $workingClient 'Manage-Swsd.ps1'
    if ([SwsdDialogProbe]::Resolve($temporary, $launcherDirectory, [ref]$version) -ne $workingScript -or $version -ne '3.4.6') {
        throw 'An active client missing only Initialize-SwsdPowerShell.ps1 blocked fallback to the healthy client.'
    }
    $readyScript = @'
$ErrorActionPreference = 'Stop'
if ([Environment]::CurrentDirectory -ne [Environment]::GetFolderPath('UserProfile')) { exit 2 }
$ready = [Threading.EventWaitHandle]::OpenExisting($env:SWSD_SETUP_READY)
try { [void]$ready.Set() } finally { $ready.Dispose() }
'@
    Set-Content -LiteralPath $workingScript $readyScript -Encoding UTF8
    if ([SwsdDialogProbe]::Open($temporary, $workingScript, '3.4.6') -ne 0 -or [IO.File]::ReadAllText($pointer).Trim() -ne '3.4.6') {
        throw 'A ready fallback client did not start from a safe working directory and replace the stale pointer.'
    }
    Set-Content -LiteralPath (Join-Path $brokenClient 'Initialize-SwsdPowerShell.ps1') '# Restored'
    Write-SwsdAtomicText $pointer '99.0.0'
    if ([SwsdDialogProbe]::Open($temporary, $workingScript, '3.4.6') -ne 0 -or [IO.File]::ReadAllText($pointer).Trim() -ne '99.0.0') {
        throw 'Fallback startup overrode a newer pointer deployed since script resolution.'
    }
    [IO.File]::Delete((Join-Path $brokenClient 'Initialize-SwsdPowerShell.ps1'))
    [IO.File]::Delete((Join-Path $workingClient 'Initialize-SwsdPowerShell.ps1'))
    if ([SwsdDialogProbe]::Resolve($temporary, $launcherDirectory, [ref]$version) -ne (Join-Path $packageScripts 'Manage-Swsd.ps1')) { throw 'The recorded plugin package was not used.' }
    [IO.File]::Delete((Join-Path $packageScripts 'Initialize-SwsdPowerShell.ps1'))
    if ([SwsdDialogProbe]::Resolve($temporary, $launcherDirectory, [ref]$version)) { throw 'An incomplete recorded package was accepted.' }
    Set-Content -LiteralPath (Join-Path $packageScripts 'Initialize-SwsdPowerShell.ps1') '# Restored'
    [IO.File]::Delete((Join-Path $launcherDirectory 'plugin-source.txt'))
    Write-SwsdAtomicText (Join-Path $temporary 'plugin-source.txt') $packageScripts
    if ([SwsdDialogProbe]::Resolve($temporary, $launcherDirectory, [ref]$version) -ne (Join-Path $packageScripts 'Manage-Swsd.ps1')) {
        throw 'Launcher could not recover from the package record in the setup home.'
    }
    Write-Output 'PASS: headless launcher chooses complete clients and packages, starts outside the client, and repairs stale pointers after readiness.'

    $redirected = Join-Path $temporary 'redirected'
    $testHome = Join-Path $temporary 'runtime-home'
    $runtimeRoot = Join-Path $testHome 'runtime'
    $runtime = Join-Path $runtimeRoot "$script:SwsdPackageVersion\node_modules\swsd-mcp"
    $config = Join-Path $runtime 'dist\config'
    [void][IO.Directory]::CreateDirectory((Split-Path $config))
    [void][IO.Directory]::CreateDirectory($redirected)
    Set-Content -LiteralPath (Join-Path $redirected 'profiles.js') 'console.log("redirected profile module")'
    Set-Content -LiteralPath (Join-Path $runtime 'dist\cli.js') '// Fixture'
    @{ version=$script:SwsdPackageVersion } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runtime 'package.json')
    $script:SwsdHome = $testHome
    $bundled = @(Get-SwsdRuntimeCatalog)
    New-Item -ItemType Junction -Path $config -Target $redirected | Out-Null
    try {
        $actual = @(Get-SwsdRuntimeCatalog)
        if (-not $script:SwsdCatalogEstimated -or (Get-SwsdInstalledVersion) -or (Get-SwsdEntryPoint) -or
            ($actual.name -join ',') -cne ($bundled.name -join ',')) { throw 'Setup accepted a redirected profile module.' }
    } finally { [IO.Directory]::Delete($config) }
    $relocatedRuntime = Join-Path $temporary 'redirected-runtime'
    [IO.Directory]::Move($runtimeRoot, $relocatedRuntime)
    Set-Content -LiteralPath (Join-Path $relocatedRuntime 'active.txt') $script:SwsdPackageVersion
    New-Item -ItemType Junction -Path $runtimeRoot -Target $relocatedRuntime | Out-Null
    try {
        if ((Get-SwsdActiveVersion) -or (Get-SwsdEntryPoint) -or (Get-SwsdInstalledVersion)) { throw 'Setup accepted a redirected runtime pointer.' }
    } finally { [IO.Directory]::Delete($runtimeRoot) }
    $script:SwsdHome = $temporary
    Write-Output 'PASS: redirected runtime pointer and profile module leave the bundled catalog and require repair.'

    # Run the early startup logger in a fresh runspace with no Common functions,
    # then load Common and check that its component guard still rejects the log.
    $manage = Join-Path (Split-Path $commonPath) 'Manage-Swsd.ps1'
    $ast = [Management.Automation.Language.Parser]::ParseFile($manage, [ref]$null, [ref]$null)
    $logger = $ast.Find({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Get-SwsdStartupLog'}, $true)
    $worker = [PowerShell]::Create()
    $logs = Join-Path $testHome 'logs'
    New-Item -ItemType Junction -Path $logs -Target $redirected | Out-Null
    try {
        [void]$worker.AddScript([scriptblock]::Create($logger.Extent.Text)).AddScript({
            param($HomePath, $CommonPath)
            $script:SwsdStartupLogHome = $HomePath
            if (Get-SwsdStartupLog 'startup-error') { throw 'Early logging must skip an unverified destination.' }
            . $CommonPath
            $script:SwsdHome = $HomePath
            if (Get-SwsdStartupLog 'startup-error') { throw 'Guarded logging must skip a redirected destination.' }
        }).AddArgument($testHome).AddArgument($commonPath)
        $null = $worker.Invoke()
        if ($worker.HadErrors -or [IO.File]::Exists((Join-Path $redirected 'swsd-settings.log'))) {
            throw "Startup wrote to a redirected log or failed: $($worker.Streams.Error)"
        }
    } finally { $worker.Dispose(); [IO.Directory]::Delete($logs) }
    Write-Output 'PASS: early and initialized startup logging skip redirected destinations.'

    $common=(Resolve-Path (Join-Path $PSScriptRoot '../../plugins/swsd/scripts/Common.ps1')).Path.Replace("'","''")
    @"
Add-Type -TypeDefinition @'
namespace SwsdDesktop {
  public static class Credentials {
    public static string Read(string target) { return "synthetic-launcher-credential"; }
  }
}
'@
"@ | Set-Content -LiteralPath (Join-Path $temporary 'Common.ps1') -Encoding UTF8
    Add-Content -LiteralPath (Join-Path $temporary 'Common.ps1') -Value (". '$common'" + [Environment]::NewLine + '$script:SwsdHome=$PSScriptRoot') -Encoding UTF8
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot '../../plugins/swsd/scripts/Start-Swsd.ps1') -Destination $temporary
    $recipe=Get-Content (Join-Path $PSScriptRoot '../../plugins/swsd/runtime/package.json') -Raw | ConvertFrom-Json
    $runtime=Join-Path $temporary ('runtime/'+$recipe.dependencies.'swsd-mcp'+'/node_modules/swsd-mcp')
    New-Item -ItemType Directory -Path (Join-Path $runtime 'dist') -Force | Out-Null
    @{version=$recipe.dependencies.'swsd-mcp'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runtime 'package.json')
    # Save against the bundled catalog before creating the synthetic CLI fixture.
    $profilePath=(Save-SwsdCustomProfile ([pscustomobject]@{name='Launcher test';version=1;tools=@('swsd_get_incident')})).path
    @'
const custom = process.env.SWSD_PROFILE === 'custom'
  ? JSON.parse(require('node:fs').readFileSync(process.env.SWSD_PROFILE_FILE, 'utf8')) : null;
console.log(JSON.stringify({profile:process.env.SWSD_PROFILE, file:process.env.SWSD_PROFILE_FILE || null, tools:process.env.SWSD_TOOLS || null, name:custom?.name}));
'@ | Set-Content -LiteralPath (Join-Path $runtime 'dist/cli.js') -Encoding ASCII
    foreach ($profile in @('custom','triage','agent','knowledge','operations','full')) {
        $settings=@{baseUrl='https://api.samanage.com'; profile=$profile}
        if ($profile -eq 'custom') {$settings.profileFile=$profilePath}
        $settings | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $temporary 'settings.json')
        $env:SWSD_PROFILE_FILE='stale-profile-file'; $env:SWSD_TOOLS='stale-tool-override'
        $output=& powershell.exe -NoProfile -NonInteractive -File (Join-Path $temporary 'Start-Swsd.ps1') 2>&1
        if ($LASTEXITCODE -ne 0) {throw ('Launcher failed: '+$output)}
        $actual=$output | ConvertFrom-Json
        if ($actual.profile -ne $profile -or $actual.tools) {throw 'Launcher did not configure profile or clear SWSD_TOOLS.'}
        if (($profile -eq 'custom' -and $actual.file -ne $profilePath) -or ($profile -ne 'custom' -and $actual.file)) {throw 'Launcher retained or omitted SWSD_PROFILE_FILE.'}
        if ($profile -eq 'custom' -and $actual.name -ne 'Launcher test') {throw 'Node could not parse the saved profile.'}
        if (($output -join '') -match 'synthetic-launcher-credential') {throw 'Launcher leaked its credential.'}
    }
    function Assert-SwsdStdioFailure([string]$Expected) {
        $start = New-Object Diagnostics.ProcessStartInfo
        $start.FileName = Get-SwsdPowerShellPath
        $start.Arguments = '-NoProfile -NonInteractive -File "' + (Join-Path $temporary 'Start-Swsd.ps1') + '"'
        $start.UseShellExecute = $false; $start.CreateNoWindow = $true
        $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
        $process = [Diagnostics.Process]::Start($start)
        try {
            $stdout = $process.StandardOutput.ReadToEndAsync(); $stderr = $process.StandardError.ReadToEndAsync()
            if (-not $process.WaitForExit(10000)) { $process.Kill(); throw 'STDIO startup failure did not exit.' }
            if ($process.ExitCode -eq 0 -or $stdout.Result -or $stderr.Result -notmatch $Expected -or $stderr.Result -match 'synthetic-launcher-credential') {
                throw 'STDIO failure did not leave stdout empty and provide actionable stderr.'
            }
        } finally { $process.Dispose() }
    }
    [IO.File]::Delete((Join-Path $runtime 'dist/cli.js'))
    Assert-SwsdStdioFailure 'tools are not installed'
    Add-Content -LiteralPath (Join-Path $temporary 'Common.ps1') -Encoding UTF8 -Value "function Get-SwsdNode { throw 'Node.js is unsupported. Ask IT to install supported Node.js LTS.' }"
    Assert-SwsdStdioFailure 'Node.js is unsupported'
    Write-Output 'PASS: actual launcher sets custom profile/file and clears stale overrides for all built-in profiles; temporary home and fake credential reader only.'
} finally {
    $env:SWSD_PROFILE_FILE=$originalProfileFile; $env:SWSD_TOOLS=$originalTools
    $resolved=[IO.Path]::GetFullPath($temporary)
    $tempRoot=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
    if (-not $resolved.StartsWith($tempRoot,[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($resolved) -notmatch '^swsd-launcher-test-[a-f0-9]{32}$') {throw 'Unsafe launcher-test cleanup path.'}
    if (Test-Path -LiteralPath $resolved) {Remove-Item -LiteralPath $resolved -Recurse -Force}
}
