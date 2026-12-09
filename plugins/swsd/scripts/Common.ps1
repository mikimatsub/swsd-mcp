Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

& "$PSScriptRoot\Initialize-SwsdPowerShell.ps1"

# Named colors are transcribed from T-Tui src/themes.rs; keep source colors intact.
# Order is also the Appearance picker order. IDs remain stable independently of names.
$script:SwsdThemes = [ordered]@{
    system = @{ name='Match Windows' }
    light = @{ name='Light'; colors=@('#f3f3f4','#fcfcfd','#1a1a1e','#5c5f66','#e4e4e8','#0067c0','#ffffff','#eaf2fb','#107c10','#c42b1c') }
    dark = @{ name='Dark'; colors=@('#1d1d20','#28282d','#f5f5f7','#a3a3ad','#3c3c43','#5fc8ff','#3a3e48','#2d3a44','#7ad46e','#ff99a4') }
    'dracula' = @{ name='Dracula'; colors=@('#282a36','#21222c','#f8f8f2','#a0a9cf','#44475a','#bd93f9','#44475a','#373047','#50fa7b','#ff5555') }
    'catppuccin-mocha' = @{ name='Catppuccin Mocha'; colors=@('#1e1e2e','#181825','#cdd6f4','#a6adc8','#45475a','#cba6f7','#313244','#38304b','#a6e3a1','#f38ba8') }
    'catppuccin-macchiato' = @{ name='Catppuccin Macchiato'; colors=@('#24273a','#1e2030','#cad3f5','#a5adcb','#494d64','#c6a0f6','#363a4f','#3b3451','#a6da95','#ed8796') }
    'catppuccin-frappe' = @{ name='Catppuccin Frappe'; colors=@('#303446','#292c3c','#c6d0f5','#a5adce','#51576d','#ca9ee6','#414559','#48405b','#a6d189','#e78284') }
    'catppuccin-latte' = @{ name='Catppuccin Latte'; colors=@('#eff1f5','#e6e9ef','#4c4f69','#626880','#bcc0cc','#8839ef','#dce0e8','#e1d6f1','#407900','#d20f39') }
    'nord' = @{ name='Nord'; colors=@('#2e3440','#272c36','#eceff4','#b0baca','#4c566a','#88c0d0','#3b4252','#384956','#a3be8c','#bf616a') }
    'gruvbox' = @{ name='Gruvbox Dark'; colors=@('#282828','#1d2021','#ebdbb2','#bdae93','#504945','#fabd2f','#3c3836','#49402f','#b8bb26','#fb4934') }
    'gruvbox-light' = @{ name='Gruvbox Light'; colors=@('#fbf1c7','#f2e5bc','#3c3836','#665c54','#bdae93','#9d0006','#ebdbb2','#e4d5b1','#586400','#af3a03') }
    'tokyo-night' = @{ name='Tokyo Night'; colors=@('#1a1b26','#16161e','#c0caf5','#9aa5ce','#414868','#7aa2f7','#292e42','#263651','#9ece6a','#f7768e') }
    'tokyo-storm' = @{ name='Tokyo Night Storm'; colors=@('#24283b','#1f2335','#c0caf5','#a9b1d6','#414868','#bb9af7','#343b58','#3c3456','#9ece6a','#f7768e') }
    'tokyo-day' = @{ name='Tokyo Night Day'; colors=@('#e1e2e7','#d5d6db','#343b58','#565f89','#a1a6c5','#2e7de9','#c4c8da','#c2d3eb','#336c2c','#b52b50') }
    'one-dark' = @{ name='One Dark'; colors=@('#282c34','#21252b','#abb2bf','#9da5b4','#4b5263','#61afef','#3e4451','#303f50','#98c379','#e06c75') }
    'one-light' = @{ name='One Light'; colors=@('#fafafa','#f0f0f0','#383a42','#696c77','#c6c7cc','#4078f2','#e2e5ed','#dde7f7','#507a14','#e45649') }
    'solarized-dark' = @{ name='Solarized Dark'; colors=@('#002b36','#073642','#93a1a1','#839496','#586e75','#2aa198','#134753','#0b4547','#99a900','#dc322f') }
    'solarized-light' = @{ name='Solarized Light'; colors=@('#fdf6e3','#eee8d5','#586e75','#657b83','#93a1a1','#087f87','#e0ddca','#d8e4d8','#687900','#dc322f') }
    'rose-pine' = @{ name=('Ros'+[char]0xe9+' Pine'); colors=@('#191724','#1f1d2e','#e0def4','#aaa5c3','#403d52','#c4a7e7','#403d52','#383149','#9ccfd8','#eb6f92') }
    'rose-pine-moon' = @{ name=('Ros'+[char]0xe9+' Pine Moon'); colors=@('#232136','#2a273f','#e0def4','#aaa5c3','#44415a','#ea9a97','#44415a','#483549','#9ccfd8','#eb6f92') }
    'rose-pine-dawn' = @{ name=('Ros'+[char]0xe9+' Pine Dawn'); colors=@('#faf4ed','#fffaf3','#575279','#797593','#cecacd','#907aa9','#f2e9e1','#ece1eb','#286983','#b4637a') }
    'monokai' = @{ name='Monokai'; colors=@('#272822','#1e1f1c','#f8f8f2','#b0ad9e','#49483e','#f92672','#49483e','#47313c','#a6e22e','#fd971f') }
    'material-ocean' = @{ name='Material Ocean'; colors=@('#0f111a','#090b10','#eeffff','#8f9bb3','#3b4256','#82aaff','#292d3e','#22304a','#c3e88d','#f07178') }
    'github-dark' = @{ name='GitHub Dark'; colors=@('#0d1117','#161b22','#e6edf3','#8b949e','#30363d','#79c0ff','#21262d','#1c3049','#7ee787','#ff7b72') }
    'github-light' = @{ name='GitHub Light'; colors=@('#ffffff','#f6f8fa','#1f2328','#59636e','#d0d7de','#0969da','#ddf4ff','#ddeeff','#1a7f37','#cf222e') }
}
$script:SwsdThemePalettes = @{}

function Resolve-SwsdThemeId([string]$Id) {
    if ($Id -and $script:SwsdThemes.Contains($Id.ToLowerInvariant())) { return $Id.ToLowerInvariant() }
    return 'system'
}

function Get-SwsdColorLuminance([string]$Color) {
    # WCAG 2.2 sRGB relative luminance (opaque colors).
    $sum=0.0; $weights=@(0.2126,0.7152,0.0722)
    for ($i=0; $i -lt 3; $i++) {
        $c=[Convert]::ToInt32($Color.Substring(1+2*$i,2),16)/255.0
        $linear=if ($c -le 0.04045) {$c/12.92} else {[Math]::Pow(($c+0.055)/1.055,2.4)}
        $sum+=$linear*$weights[$i]
    }
    return $sum
}
function Get-SwsdColorContrast([string]$First,[string]$Second) {
    $a=Get-SwsdColorLuminance $First; $b=Get-SwsdColorLuminance $Second
    return ([Math]::Max($a,$b)+0.05)/([Math]::Min($a,$b)+0.05)
}
function Mix-SwsdColor([string]$From,[string]$To,[double]$Amount) {
    $parts=for ($i=0; $i -lt 3; $i++) {
        $a=[Convert]::ToInt32($From.Substring(1+2*$i,2),16)
        $b=[Convert]::ToInt32($To.Substring(1+2*$i,2),16)
        ([int][Math]::Round($a+($b-$a)*$Amount)).ToString('x2')
    }
    return '#'+($parts -join '')
}
function Get-SwsdReadableColor([string]$Color,[string[]]$Backgrounds,[double]$Minimum=4.5) {
    # Keep the source hue when possible. Move only derived text/border shades.
    $endpoint='#000000'; $best=0.0
    foreach ($candidate in @('#000000','#ffffff')) {
        $worst=21.0
        foreach ($bg in $Backgrounds) {$worst=[Math]::Min($worst,(Get-SwsdColorContrast $candidate $bg))}
        if ($worst -gt $best) {$endpoint=$candidate; $best=$worst}
    }
    for ($step=0; $step -le 100; $step++) {
        $shade=Mix-SwsdColor $Color $endpoint ($step/100.0)
        $passes=$true
        foreach ($bg in $Backgrounds) {if ((Get-SwsdColorContrast $shade $bg) -lt $Minimum) {$passes=$false; break}}
        if ($passes) {return $shade}
    }
    throw 'Appearance colors could not meet the required contrast.'
}
function Get-SwsdThemePalette([string]$Id) {
    $Id=Resolve-SwsdThemeId $Id
    if ($Id -eq 'system') {throw 'Resolve Match Windows to light or dark before requesting its palette.'}
    if ($script:SwsdThemePalettes.ContainsKey($Id)) {return $script:SwsdThemePalettes[$Id].Clone()}
    $c=$script:SwsdThemes[$Id].colors
    $p=@{
        Canvas=$c[0]; Card=$c[1]; Flyout=$c[1]; Text=$c[2]; Muted=$c[3]; Border=$c[4]
        Accent=$c[5]; Selected=$c[6]; Success=$c[8]; Error=$c[9]
        Control=(Mix-SwsdColor $c[1] $c[2] 0.035)
        IconBackground=$c[7]; AccentBackground=$c[7]; WashLeft=$c[0]; WashRight=$c[0]
    }
    $surfaces=@($p.Canvas,$p.Card,$p.Control)
    # Solarized Light's source fg is below 4.5:1 on its source panel.
    # Preserve it in the table, and derive the smallest readable body-text change.
    $p.Text=Get-SwsdReadableColor $p.Text $surfaces
    $surfaces+=@($p.Selected)
    # T-Tui's dim colors sometimes fall below AA on these WPF surfaces.
    $p.Muted=Get-SwsdReadableColor $p.Muted $surfaces
    $p.ControlBorder=Get-SwsdReadableColor $c[4] @($p.Card,$p.Control,$p.Canvas) 3
    $p.Divider=Mix-SwsdColor $c[4] $p.Card 0.25
    $p.AccentText=if ((Get-SwsdColorContrast '#ffffff' $p.Accent) -ge (Get-SwsdColorContrast '#101010' $p.Accent)) {'#ffffff'} else {'#101010'}
    $p.AccentForeground=Get-SwsdReadableColor $p.Accent $surfaces
    for ($tint=55; $tint -ge 0; $tint--) {
        $p.IconBackground=Mix-SwsdColor $p.Card $c[7] ($tint/100.0)
        if ((Get-SwsdColorContrast $p.Text $p.IconBackground) -ge 4.5) {break}
    }
    $p.AccentBackground=$p.IconBackground
    $p.SelectedText=Get-SwsdReadableColor $p.Text @($p.Selected)
    $p.AccentChipText=Get-SwsdReadableColor $p.Accent @($p.AccentBackground)
    $p.SuccessBackground=Mix-SwsdColor $p.Card $p.Success 0.07
    $p.ErrorBackground=Mix-SwsdColor $p.Card $p.Error 0.07
    $dark=(Get-SwsdColorLuminance $p.Canvas) -lt 0.5
    $p.Warning=if ($dark) {'#ffd25e'} else {'#8a5300'}
    $p.WarningBackground=Mix-SwsdColor $p.Card $p.Warning 0.07
    foreach ($kind in @('Success','Error','Warning')) {
        $p[$kind+'Text']=Get-SwsdReadableColor $p[$kind] @($p[$kind+'Background'])
        $p[$kind+'Foreground']=Get-SwsdReadableColor $p[$kind] $surfaces
    }
    if ($Id -eq 'light') {$p.WashLeft='#dde7f6'; $p.WashRight='#ece5f3'}
    elseif ($Id -eq 'dark') {$p.WashLeft='#26304a'; $p.WashRight='#2c2638'}
    $script:SwsdThemePalettes[$Id]=$p.Clone()
    return $p
}

$script:SwsdPackageVersion = '3.7.0'
$script:SwsdClientVersion = '3.4.6'
$script:SwsdCredentialTarget = 'swsd-mcp/api-token'
$script:SwsdHome = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'swsd-mcp'
$script:SwsdManifestPath = $null
$script:SwsdRuntimeProfiles = $null
$script:SwsdCatalogEstimated = $false

# Data-driven profile catalog. picker=$true rows appear in Home/Tools pickers.
# Hidden aliases (picker=$false) keep older saved settings working; aliasOf maps
# them onto a visible profile (full -> operations while Full merges into Operations).
$script:SwsdProfiles = @(
    @{ id = 'triage'; name = 'Triage'; description = 'Review incidents and catalog items, view tasks and problems, and add incident comments.'; picker = $true },
    @{ id = 'agent'; name = 'Agent'; description = 'Everyday ticket handling, tasks, problems, time entries, attachments, and knowledge searches.'; picker = $true },
    @{ id = 'knowledge'; name = 'Knowledge'; description = 'Search, create, and update knowledge articles, with incident and catalog context.'; picker = $true },
    @{ id = 'operations'; name = 'Operations'; description = 'All available tools. Your SWSD account permissions still apply.'; picker = $true },
    @{ id = 'full'; name = 'Full'; description = 'Hidden alias for Operations while older installs still store profile=full.'; picker = $false; aliasOf = 'operations' }
)

function Get-SwsdPickerProfiles {
    return @($script:SwsdProfiles | Where-Object { $_.picker }) + @(Get-SwsdCustomProfiles)
}

function Get-SwsdAssetRoot {
    if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'assets/tool-catalog.json')) { return Join-Path $PSScriptRoot 'assets' }
    return Join-Path (Split-Path $PSScriptRoot) 'assets'
}

function Get-SwsdRuntimeCatalog {
    $catalogPath = Join-Path (Get-SwsdAssetRoot) 'tool-catalog.json'
    Assert-SwsdSafePath $catalogPath
    $catalog = Get-Content -LiteralPath $catalogPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $version = Get-SwsdActiveVersion
    $runtime = if ($version) { Get-SwsdRuntimePaths (Join-Path $script:SwsdHome "runtime\$version") }
    $manifest = if ($runtime -and (Get-SwsdRuntimeVersion $runtime -RequireEntry) -eq $version) { $runtime.Profiles }
    $script:SwsdCatalogEstimated = -not $runtime
    if ($manifest -and [IO.File]::Exists($manifest)) {
        if ($script:SwsdManifestPath -ne $manifest) {
            $script:SwsdRuntimeProfiles = $null
            try {
                $node = Get-SwsdNode
                $json = Invoke-SwsdNodeProbe $node ('-e "import(require(''node:url'').pathToFileURL(process.argv[1]).href).then(m => console.log(JSON.stringify(m.PROFILE_TOOLS)))" "' + $manifest + '"')
                $metadata = $json | ConvertFrom-Json
                if (-not $metadata -or -not @($metadata.PSObject.Properties | Where-Object { $_.Value -is [array] -and $_.Value.Count }).Count) { throw 'Missing profile membership.' }
                $script:SwsdRuntimeProfiles = $metadata
            } catch { } # Show the bundled guide if the installed catalog cannot be read.
            $script:SwsdManifestPath = $manifest
        }
        if ($script:SwsdRuntimeProfiles) {
            $known = @(foreach ($tool in $catalog) {
                $profiles = @($script:SwsdRuntimeProfiles.PSObject.Properties | Where-Object { $_.Value -ccontains $tool.name } |
                    ForEach-Object { Resolve-SwsdProfileId $_.Name } | Select-Object -Unique)
                if ($profiles.Count) { $tool.profiles = $profiles; $tool }
            })
            if ($known.Count) { return $known }
        }
        $script:SwsdCatalogEstimated = $true
    } elseif ($runtime -and [IO.File]::Exists($runtime.Entry)) {
        $script:SwsdCatalogEstimated = $true
    }
    # Before installation, show the selections available in the bundled runtime.
    $version = [version]$script:SwsdPackageVersion
    return @($catalog | Where-Object {
        $minimum = $_.PSObject.Properties['minimumRuntimeVersion']
        -not $_.PSObject.Properties['unreleased'] -and (-not $minimum -or [version]$minimum.Value -le $version)
    })
}

function Read-SwsdProfileFile([string]$Path) {
    try {
        if (-not [IO.Path]::IsPathRooted($Path) -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw 'missing' }
        if ((Get-Item -LiteralPath $Path).Length -gt 256KB) { throw 'too large' }
        $value = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json
        return ConvertTo-SwsdValidatedProfile $value
    } catch {
        if ($_.Exception.Message -like 'Profile JSON:*') { throw }
        throw 'Profile JSON: Choose an existing, valid JSON profile file.'
    }
}

function ConvertTo-SwsdValidatedProfile($Value) {
    # Mirrors schemas/swsd-profile.schema.json (draft 2020-12), including exact key case.
    if ($null -eq $Value -or $Value -isnot [pscustomobject]) { throw 'Profile JSON: Expected an object with name, version, and tools.' }
    $keys = @($Value.PSObject.Properties.Name)
    foreach ($key in $keys) {
        if (@('name','version','tools','description') -cnotcontains $key) { throw 'Profile JSON: Only name, version, tools, and optional description are allowed.' }
    }
    foreach ($key in @('name','version','tools')) {
        if ($keys -cnotcontains $key) { throw "Profile JSON: The $key field is required." }
    }
    if ($Value.name -isnot [string] -or $Value.name.Length -gt 80 -or $Value.name -cnotmatch '^[A-Za-z0-9][A-Za-z0-9 _.-]*$') {
        throw 'Profile JSON: Use a name of 1 to 80 letters, numbers, spaces, underscores, dots, or hyphens, starting with a letter or number.'
    }
    if (($Value.version -isnot [int] -and $Value.version -isnot [long] -and $Value.version -isnot [double] -and $Value.version -isnot [decimal]) -or $Value.version -ne 1) { throw 'Profile JSON: version must be the number 1.' }
    if ($Value.tools -isnot [array] -or $Value.tools.Count -gt 512) { throw 'Profile JSON: tools must be an array with at most 512 names.' }
    foreach ($tool in $Value.tools) {
        if ($tool -isnot [string] -or $tool.Length -eq 0 -or [regex]::Matches($tool, '[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]').Count -gt 128) { throw 'Profile JSON: Each tool must be a string of 1 to 128 characters.' }
    }
    $result = [ordered]@{ name=$Value.name; version=1; tools=@($Value.tools) }
    if ($keys -ccontains 'description') {
        if ($Value.description -isnot [string] -or [regex]::Matches($Value.description, '[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]').Count -gt 2048) { throw 'Profile JSON: description must be a string of at most 2048 characters.' }
        $result.description=$Value.description
    }
    return [pscustomobject]$result
}

function Get-SwsdCustomProfiles {
    $directory = Join-Path $script:SwsdHome 'profiles'
    if (-not (Test-Path -LiteralPath $directory)) { return @() }
    return @(Get-ChildItem -LiteralPath $directory -Filter '*.json' -File | ForEach-Object {
        try {
            $value = Read-SwsdProfileFile $_.FullName
            # Built-in names are reserved, including the hidden legacy alias.
            if ($value.name -notin @($script:SwsdProfiles.name)) {
                @{ id=('custom:' + $_.BaseName); name=$value.name; description=$(if ($value.PSObject.Properties['description']) {$value.description} else {'Your selected tools'}); profileFile=$_.FullName; tools=@($value.tools); picker=$true }
            }
        } catch { # A damaged custom file must not prevent opening setup.
        }
    } | Sort-Object { $_.name })
}

function Save-SwsdCustomProfile {
    param([Parameter(Mandatory)]$Value, [string]$PreviousPath)
    $profile = ConvertTo-SwsdValidatedProfile $Value
    if ($profile.name -in @($script:SwsdProfiles.name)) { throw 'Profile JSON: Choose a name different from the built-in profiles.' }
    $catalog = @(Get-SwsdRuntimeCatalog)
    if ($script:SwsdCatalogEstimated -or -not $catalog.Count) { throw 'Profile JSON: Repair SWSD tools before changing tool membership.' }
    $unknown = @($profile.tools | Where-Object { @($catalog.name) -cnotcontains $_ } | Select-Object -Unique)
    $profile.tools = @($profile.tools | Where-Object { @($catalog.name) -ccontains $_ })
    $directory = Join-Path $script:SwsdHome 'profiles'
    Assert-SwsdSafePath $directory
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
    $hash = [Security.Cryptography.SHA256]::Create()
    try { $safe = [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($profile.name.ToLowerInvariant()))).Replace('-','').ToLowerInvariant() } finally { $hash.Dispose() }
    $path = Join-Path $directory ($safe + '.json')
    Assert-SwsdSafePath $path
    $sameName = @(Get-SwsdCustomProfiles | Where-Object { $_.name -eq $profile.name -and $_.profileFile -ne $PreviousPath })
    if ($sameName.Count -or ($PreviousPath -ne $path -and (Test-Path -LiteralPath $path))) { throw 'Profile JSON: A profile with that name already exists. Choose another name.' }
    $temporary = Join-Path $directory ([guid]::NewGuid().ToString('N') + '.tmp')
    try {
        $settings=Get-SwsdSettings
        if ($profile.tools.Count -eq 0 -and $settings.profile -eq 'custom' -and $settings.profileFile -eq $path) {throw 'Profile JSON: Select at least one known tool for your active custom profile.'}
        # Node's JSON.parse does not accept a UTF-8 BOM (PS 5.1's UTF8 encoding).
        [IO.File]::WriteAllText($temporary, ($profile | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding($false)))
        if ($PreviousPath -eq $path) { Move-Item -LiteralPath $temporary -Destination $path -Force }
        else { [IO.File]::Move($temporary, $path) }
    } finally { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force } }
    if ($PreviousPath -and $PreviousPath -ne $path -and
        [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($PreviousPath)) -eq $directory) {
        $settings = Get-SwsdSettings
        if ($settings.profile -eq 'custom' -and $settings.profileFile -eq $PreviousPath) {
            try { Save-SwsdSettings -BaseUrl $settings.baseUrl -Profile custom -ProfileFile $path }
            catch { [IO.File]::Delete($path); throw }
        }
        Remove-SwsdCustomProfile -Path $PreviousPath
    }
    return @{ path=$path; profile=$profile; skipped=$unknown; notice=$(if ($unknown.Count) {'Unknown tools skipped: ' + ($unknown -join ', ')} else {''}) }
}

function Import-SwsdCustomProfile([string]$Path) { return Save-SwsdCustomProfile -Value (Read-SwsdProfileFile $Path) }
function Export-SwsdCustomProfile([string]$Path, [string]$Destination, $Value) {
    $value = if ($Value) { ConvertTo-SwsdValidatedProfile $Value } else { Read-SwsdProfileFile $Path }
    [IO.File]::WriteAllText($Destination, ($value | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding($false)))
}
function Remove-SwsdCustomProfile([string]$Path) {
    $directory = [IO.Path]::GetFullPath((Join-Path $script:SwsdHome 'profiles'))
    if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($Path)) -ne $directory -or [IO.Path]::GetExtension($Path) -ne '.json') { throw 'Profile JSON: Choose a saved custom profile.' }
    $settings = Get-SwsdSettings
    if ($settings.profile -eq 'custom' -and $settings.profileFile -eq $Path) { Save-SwsdSettings -BaseUrl $settings.baseUrl -Profile agent }
    Remove-Item -LiteralPath $Path -Force
}

function Resolve-SwsdProfileId([string]$Id) {
    $row = $script:SwsdProfiles | Where-Object { $_.id -eq $Id } | Select-Object -First 1
    if (-not $row) { return $Id }
    if ($row -is [hashtable]) {
        if ($row.ContainsKey('aliasOf') -and $row['aliasOf']) { return [string]$row['aliasOf'] }
        return $Id
    }
    $prop = $row.PSObject.Properties['aliasOf']
    if ($prop -and $prop.Value) { return [string]$prop.Value }
    return $Id
}

function Get-SwsdProfileRow([string]$Id) {
    if ($Id -eq 'custom' -or $Id.StartsWith('custom:')) {
        $path = if ($Id -eq 'custom') {(Get-SwsdSettings).profileFile} else {''}
        $row=Get-SwsdCustomProfiles | Where-Object { $_.id -eq $Id -or ($path -and $_.profileFile -eq $path) } | Select-Object -First 1
        if ($row) {return $row}
        if ($path) {
            $value=Read-SwsdProfileFile $path
            return @{id='custom'; name=$(if ($value.name -eq 'full') {'Operations'} else {$value.name}); description=$(if ($value.PSObject.Properties['description']) {$value.description} else {'Your selected tools'}); profileFile=$path; tools=@($value.tools)}
        }
        return $null
    }
    $resolved = Resolve-SwsdProfileId $Id
    return $script:SwsdProfiles | Where-Object { $_.id -eq $resolved } | Select-Object -First 1
}

function Get-SwsdProfileDisplayName([string]$Id) {
    $row = Get-SwsdProfileRow $Id
    if ($row) { return [string]$row.name }
    return (Get-Culture).TextInfo.ToTitleCase($Id)
}
# Credential values never travel through command arguments, stdout, or configuration files.
if (-not ('SwsdDesktop.Credentials' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
namespace SwsdDesktop {
  public static class Credentials {
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    private struct Credential {
      public uint Flags, Type;
      public string TargetName, Comment;
      public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
      public uint CredentialBlobSize;
      public IntPtr CredentialBlob;
      public uint Persist, AttributeCount;
      public IntPtr Attributes;
      public string TargetAlias, UserName;
    }
    [DllImport("advapi32.dll", EntryPoint="CredReadW", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool ReadNative(string target, uint type, uint flags, out IntPtr credential);
    [DllImport("advapi32.dll", EntryPoint="CredWriteW", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool WriteNative(ref Credential credential, uint flags);
    [DllImport("advapi32.dll", EntryPoint="CredDeleteW", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool DeleteNative(string target, uint type, uint flags);
    [DllImport("advapi32.dll")] private static extern void CredFree(IntPtr pointer);
    // Presence-only dashboard probe. Never dereference CredentialBlob or materialize a secret.
    // CredEnumerateW returns a prefix-filtered array; check the exact target and generic type.
    [DllImport("advapi32.dll", EntryPoint="CredEnumerateW", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool EnumerateNative(string filter, uint flags, out uint count, out IntPtr credentials);
    public static bool Exists(string target) {
      uint count;
      IntPtr pointers;
      if (!EnumerateNative(target + "*", 0, out count, out pointers)) {
        int error = Marshal.GetLastWin32Error();
        if (error == 1168) return false;
        throw new Win32Exception(error);
      }
      try {
        for (int i = 0; i < count; i++) {
          IntPtr pointer = Marshal.ReadIntPtr(pointers, i * IntPtr.Size);
          Credential metadata = (Credential)Marshal.PtrToStructure(pointer, typeof(Credential));
          if (metadata.Type == 1 && String.Equals(metadata.TargetName, target, StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
      } finally { CredFree(pointers); }
    }
    public static string Read(string target) {
      IntPtr pointer;
      if (!ReadNative(target, 1, 0, out pointer)) {
        int error = Marshal.GetLastWin32Error();
        if (error == 1168) return null;
        throw new Win32Exception(error);
      }
      try {
        Credential value = (Credential)Marshal.PtrToStructure(pointer, typeof(Credential));
        return Marshal.PtrToStringUni(value.CredentialBlob, (int)value.CredentialBlobSize / 2);
      } finally { CredFree(pointer); }
    }
    public static void Save(string target, string secret) {
      if (String.IsNullOrWhiteSpace(secret) || secret.Length * 2 > 2560)
        throw new ArgumentException("Token is empty or exceeds Windows Credential Manager's supported size.");
      IntPtr blob = Marshal.StringToCoTaskMemUni(secret);
      try {
        Credential value = new Credential();
        value.Type = 1; value.TargetName = target;
        value.UserName = Environment.UserName;
        value.Comment = "SWSD JSON Web Token";
        value.CredentialBlob = blob; value.CredentialBlobSize = (uint)secret.Length * 2;
        value.Persist = 2;
        if (!WriteNative(ref value, 0)) throw new Win32Exception(Marshal.GetLastWin32Error());
      } finally { Marshal.ZeroFreeCoTaskMemUnicode(blob); }
    }
    public static void Remove(string target) {
      if (!DeleteNative(target, 1, 0)) {
        int error = Marshal.GetLastWin32Error();
        if (error != 1168) throw new Win32Exception(error);
      }
    }
  }
}
'@
}

function Get-SwsdSettings {
    $path = Join-Path $script:SwsdHome 'settings.json'
    $settings = @{ baseUrl = 'https://api.samanage.com'; profile = 'agent'; profileFile = $null; profileError = $null; theme = 'system' }
    if (Test-Path -LiteralPath $path) {
        $saved = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($saved.baseUrl -notin @('https://api.samanage.com', 'https://apieu.samanage.com')) {
            throw 'Invalid SWSD region in settings. Open SWSD setup and save the correct region.'
        }
        $settings.baseUrl = $saved.baseUrl
        if ($saved.PSObject.Properties['profile']) {
            if ($saved.profile -notin @('triage','agent','knowledge','operations','full','custom')) {
                throw 'Invalid saved SWSD profile. Open SWSD setup and save a supported profile.'
            }
            $settings.profile = $saved.profile
            if ($saved.profile -eq 'custom') {
                try {
                    if (-not $saved.PSObject.Properties['profileFile']) { throw 'missing' }
                    $null = Read-SwsdProfileFile $saved.profileFile
                    $settings.profileFile = [IO.Path]::GetFullPath($saved.profileFile)
                } catch {
                    $settings.profile = 'agent'
                    $settings.profileError = 'Your custom profile could not be opened. Choose or import a valid profile on Tools, then select it again.'
                }
            }
        }
        if ($saved.PSObject.Properties['theme']) { $settings.theme = Resolve-SwsdThemeId $saved.theme }
    }
    return $settings
}

function Save-SwsdSettings {
    param(
        [Parameter(Mandatory)][ValidateSet('https://api.samanage.com','https://apieu.samanage.com')][string]$BaseUrl,
        [Parameter(Mandatory)][ValidateSet('triage','agent','knowledge','operations','full','custom')][string]$Profile,
        [string]$ProfileFile,
        [string]$Theme
    )
    New-Item -ItemType Directory -Path $script:SwsdHome -Force | Out-Null
    $temporary = Join-Path $script:SwsdHome ('settings-' + [guid]::NewGuid().ToString('N') + '.tmp')
    try {
        if (-not $Theme) { $Theme = (Get-SwsdSettings).theme }
        $Theme = Resolve-SwsdThemeId $Theme
        $value = @{ baseUrl = $BaseUrl; profile = $Profile; theme = $Theme }
        if ($Profile -eq 'custom') {
            if (-not $ProfileFile) { $ProfileFile = (Get-SwsdSettings).profileFile }
            $null = Read-SwsdProfileFile $ProfileFile
            $value.profileFile = [IO.Path]::GetFullPath($ProfileFile)
        }
        $value | ConvertTo-Json | Set-Content -LiteralPath $temporary -Encoding UTF8
        Move-Item -LiteralPath $temporary -Destination (Join-Path $script:SwsdHome 'settings.json') -Force
    } finally {
        if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
    }
}

function Save-SwsdProfile {
    param([Parameter(Mandatory)][ValidateSet('triage','agent','knowledge','operations','full','custom')][string]$Profile, [string]$ProfileFile)
    $settings = Get-SwsdSettings
    if ($Profile -eq 'custom') {
        $value=Read-SwsdProfileFile $ProfileFile
        $catalog=@(Get-SwsdRuntimeCatalog)
        if ($script:SwsdCatalogEstimated -or -not $catalog.Count) { throw 'Profile JSON: Repair SWSD tools before changing tool membership.' }
        if (-not @($value.tools | Where-Object {@($catalog.name) -ccontains $_}).Count) {throw 'Profile JSON: Select at least one known tool before using this profile.'}
    }
    Save-SwsdSettings -BaseUrl $settings.baseUrl -Profile $Profile -ProfileFile $ProfileFile
}

function Invoke-SwsdNodeProbe([string]$Node, [string]$Arguments) {
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = $Node; $start.Arguments = $Arguments
    $start.UseShellExecute = $false; $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
    $start.EnvironmentVariables.Remove('SWSD_TOKEN')
    $process = [Diagnostics.Process]::Start($start)
    try {
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null)
        if (-not $process.WaitForExit(3000)) { $process.Kill(); throw 'Node.js did not respond.' }
        if ($process.ExitCode -ne 0 -or -not $stdout.Wait(100)) { throw 'Node.js did not return its setup data.' }
        return $stdout.Result.Trim()
    } finally { $process.Dispose() }
}

$script:SwsdNodeProbe = $null
function Get-SwsdNodeInfo {
    $command = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $path = if ($command) { $command.Source }
    $version = $null
    if ($path) {
        if ($script:SwsdNodeProbe -and $script:SwsdNodeProbe.path -eq $path -and $script:SwsdNodeProbe.until -gt [DateTime]::UtcNow) {
            return $script:SwsdNodeProbe
        }
        try { $version = [version](Invoke-SwsdNodeProbe $path '--version').TrimStart('v') } catch {}
    }
    $script:SwsdNodeProbe = @{
        path=$path; version=$version; until=[DateTime]::UtcNow.AddSeconds(5)
        supported=($version -and (($version.Major -eq 24 -and $version -ge [version]'24.15.0') -or $version.Major -ge 26))
    }
    return $script:SwsdNodeProbe
}

function Get-SwsdNode {
    $node = Get-SwsdNodeInfo
    if (-not $node.supported) {
        throw 'Node.js 24.15+ within version 24 or Node.js 26+ is required. Node 25 is not supported. Ask IT to install supported Node.js LTS, then reopen this window.'
    }
    return $node.path
}

function Get-SwsdEntryPoint {
    $version = Get-SwsdActiveVersion
    if ($version) {
        $runtime = Get-SwsdRuntimePaths (Join-Path $script:SwsdHome "runtime\$version")
        if ($runtime) { return $runtime.Entry }
    }
}

function Get-SwsdActiveVersion {
    $path = Join-Path $script:SwsdHome 'runtime\active.txt'
    try {
        Assert-SwsdSafePath $path
        if ([IO.File]::Exists($path)) {
            $value = [IO.File]::ReadAllText($path).Trim()
            $version = $null
            if ($value -match '^\d+\.\d+\.\d+$' -and [version]::TryParse($value, [ref]$version)) { return $value }
            return $null
        }
        if ([IO.Directory]::Exists($path)) { return $null }
    } catch { return $null }
    return $script:SwsdPackageVersion
}

function Get-SwsdRuntimePaths([string]$Directory) {
    try {
        $module = Join-Path $Directory 'node_modules\swsd-mcp'
        $paths = @{
            Manifest = Join-Path $module 'package.json'
            Entry = Join-Path $module 'dist\cli.js'
            Profiles = Join-Path $module 'dist\config\profiles.js'
        }
        foreach ($path in $paths.Values) { Assert-SwsdSafePath $path }
        return $paths
    } catch { return $null }
}

function Get-SwsdRuntimeVersion($Paths, [switch]$RequireEntry) {
    if (-not $Paths -or ($RequireEntry -and -not [IO.File]::Exists($Paths.Entry))) { return $null }
    try {
        $package = [IO.File]::ReadAllText($Paths.Manifest) | ConvertFrom-Json
        $version = $null
        if ($package.version -match '^\d+\.\d+\.\d+$' -and [version]::TryParse($package.version, [ref]$version)) { return $package.version }
    } catch { return $null }
}

function Assert-SwsdRuntimePointer {
    foreach ($file in 'active.txt', 'previous.txt') {
        $path = Join-Path $script:SwsdHome "runtime\$file"
        Assert-SwsdSafePath $path
        if ([IO.Directory]::Exists($path)) { throw 'SWSD setup could not update the installed tools. Ask IT to review the installation.' }
    }
}

function Set-SwsdActiveVersion([string]$Version) {
    if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Tool installation failed: The requested version is invalid.' }
    $runtime = Join-Path $script:SwsdHome "runtime\$Version"
    if ((Get-SwsdRuntimeVersion (Get-SwsdRuntimePaths $runtime) -RequireEntry) -ne $Version) { throw 'The SWSD server installation is incomplete.' }
    Assert-SwsdRuntimePointer
    $temporary = Join-Path $script:SwsdHome ('runtime\active-' + [guid]::NewGuid().ToString('N') + '.tmp')
    try {
        Set-Content -LiteralPath $temporary -Value $Version -Encoding ASCII
        $active=Join-Path $script:SwsdHome 'runtime\active.txt'
        if (Test-Path -LiteralPath $active -PathType Leaf) { [IO.File]::Replace($temporary,$active,(Join-Path $script:SwsdHome 'runtime\previous.txt')) }
        else { [IO.File]::Move($temporary,$active) }
    } finally { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force } }
}

function Test-SwsdToken {
    param([Parameter(Mandatory)][string]$Token, [Parameter(Mandatory)][string]$BaseUrl)
    if ($BaseUrl -notin @('https://api.samanage.com', 'https://apieu.samanage.com')) { throw 'Unsupported API region.' }
    Add-Type -AssemblyName System.Net.Http
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $handler = New-Object Net.Http.HttpClientHandler
    $handler.AllowAutoRedirect = $false
    $client = New-Object Net.Http.HttpClient($handler)
    $client.Timeout = [TimeSpan]::FromSeconds(20)
    try {
        $client.DefaultRequestHeaders.Add('X-Samanage-Authorization', "Bearer $Token")
        $client.DefaultRequestHeaders.Add('Accept', 'application/vnd.samanage.v2.1+json')
        $response = $client.GetAsync("$BaseUrl/incidents.json?per_page=1").GetAwaiter().GetResult()
        try {
            if (-not $response.IsSuccessStatusCode) {
                $status = [int]$response.StatusCode
                if ($status -eq 401) { throw 'SWSD rejected this token (401). Supply a valid JSON Web Token.' }
                if ($status -eq 403) { throw 'SWSD denied incident access (403). Ask your SWSD administrator to review your account permissions.' }
                throw "SWSD returned HTTP $status. Check the region and service availability."
            }
        } finally { $response.Dispose() }
    } catch {
        # Never surface request headers, response bodies, or arbitrary exception text.
        if ($_.Exception.Message -match '^SWSD ') { throw $_.Exception.Message }
        throw 'Connection failed. Check network access, proxy settings, and the selected SWSD region.'
    } finally { $client.Dispose(); $handler.Dispose() }
}

function Get-SwsdVerifiedIdentity {
    param([Parameter(Mandatory)][string]$Token, [Parameter(Mandatory)][string]$BaseUrl)
    # Called only after Test-SwsdToken succeeds. This is display metadata, never proof
    # of authentication. Endpoint/claims/shape match src/tools/utility/getMe.ts and
    # src/swsd/{jwt.ts,mappers/me.ts}. Site is optional; no organization is invented.
    if ($BaseUrl -notin @('https://api.samanage.com','https://apieu.samanage.com')) { return $null }
    $client=$null; $handler=$null; $response=$null
    try {
        $parts=$Token.Split('.')
        if ($parts.Count -ne 3) { return $null }
        $payload=$parts[1].Replace('-','+').Replace('_','/')
        $payload=$payload.PadRight($payload.Length + ((4-$payload.Length%4)%4),'=')
        $claims=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
        $userId=$null
        foreach ($field in @('user_id','user_ic')) {
            if ($claims.PSObject.Properties[$field] -and [string]$claims.$field -match '^\d+$') { $userId=[string]$claims.$field; break }
        }
        if (-not $userId) { return $null }
        Add-Type -AssemblyName System.Net.Http
        $handler=New-Object Net.Http.HttpClientHandler; $handler.AllowAutoRedirect=$false
        $client=New-Object Net.Http.HttpClient($handler); $client.Timeout=[TimeSpan]::FromSeconds(5)
        $client.DefaultRequestHeaders.Add('X-Samanage-Authorization',"Bearer $Token")
        $client.DefaultRequestHeaders.Add('Accept','application/vnd.samanage.v2.1+json')
        $response=$client.GetAsync("$BaseUrl/users/$userId.json").GetAwaiter().GetResult()
        if (-not $response.IsSuccessStatusCode) { return $null }
        $user=$response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
        if ($user.PSObject.Properties['name'] -and $user.name -is [string] -and $user.name) {
            $display=$user.name
            if ($user.PSObject.Properties['site'] -and $user.site -and $user.site.PSObject.Properties['name'] -and $user.site.name -is [string] -and $user.site.name) { $display+=' · ' + $user.site.name }
            return $display
        }
    } catch { return $null }
    finally { if ($response) {$response.Dispose()}; if ($client) {$client.Dispose()}; if ($handler) {$handler.Dispose()} }
    return $null
}

function Get-SwsdInstalledVersion {
    $version = Get-SwsdActiveVersion
    if ($version -and (Get-SwsdRuntimeVersion (Get-SwsdRuntimePaths (Join-Path $script:SwsdHome "runtime\$version"))) -eq $version) {
        return $version
    }
}

function Get-SwsdLatestVersion {
    param([ValidateRange(1, 60)][int]$TimeoutSeconds = 10)
    $process = $null
    try {
        $node = Get-SwsdNode
        $npmCli = $env:SWSD_NPM
        if (-not $npmCli) { $npmCli = Join-Path (Split-Path $node) 'node_modules\npm\bin\npm-cli.js' }
        if (-not (Test-Path -LiteralPath $npmCli -PathType Leaf)) { return $null }
        $start = New-Object Diagnostics.ProcessStartInfo
        $start.FileName = $node
        $start.Arguments = '"' + $npmCli + '" view swsd-mcp version --registry=https://registry.npmjs.org'
        $start.EnvironmentVariables.Remove('SWSD_TOKEN')
        $start.UseShellExecute = $false
        $start.CreateNoWindow = $true
        $start.RedirectStandardOutput = $true
        $start.RedirectStandardError = $true
        $process = New-Object Diagnostics.Process
        $process.StartInfo = $start
        [void]$process.Start()
        $stdoutTask = $process.StandardOutput.ReadToEndAsync()
        $stderrTask = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
            # Framework's Process has only Kill(). npm is launched directly as this
            # owned Node child, so no taskkill process-tree fallback is necessary.
            $process.Kill()
            $process.WaitForExit()
            return $null
        }
        $stdout = $stdoutTask.GetAwaiter().GetResult().Trim()
        [void]$stderrTask.GetAwaiter().GetResult()
        if ($process.ExitCode -ne 0) { return $null }
        if ($stdout -match '^\d+\.\d+\.\d+$') { return $Matches[0] }
        return $null
    } catch { return $null } finally {
        if ($process) { try { $process.Dispose() } catch {} }
    }
}

function Compare-SwsdVersion {
    param([string]$Installed, [string]$Latest)
    if ([string]::IsNullOrWhiteSpace($Installed) -or [string]::IsNullOrWhiteSpace($Latest)) { return 'unknown' }
    try {
        $iv = [version]$Installed
        $lv = [version]$Latest
        if ($iv -eq $lv) { return 'current' }
        if ($iv -lt $lv) { return 'update' }
        return 'newer'
    } catch { return 'unknown' }
}

function Get-SwsdNodeInstallCommand {
    # The current LTS line is Node 26, which is supported alongside Node 24.15+.
    return 'winget install --id OpenJS.NodeJS.LTS --exact --silent --accept-package-agreements --accept-source-agreements'
}

function Get-SwsdWinget {
    # Explicit overrides never fall back to a real executable (including missing test doubles).
    if ($env:SWSD_WINGET) {
        if (Test-Path -LiteralPath $env:SWSD_WINGET -PathType Leaf) { return $env:SWSD_WINGET }
        return $null
    }
    $command = Get-Command winget.exe -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }
    return $null
}

function Install-SwsdNode {
    param([ValidateRange(1, 600)][int]$TimeoutSeconds = 300)
    $winget = Get-SwsdWinget
    if (-not $winget) { throw 'Windows Package Manager is unavailable. Ask IT to install supported Node.js LTS, then reopen setup.' }
    $process = $null
    try {
        $start = New-Object Diagnostics.ProcessStartInfo
        $start.FileName = $winget
        $start.Arguments = (Get-SwsdNodeInstallCommand) -replace '^winget\s+', ''
        $start.UseShellExecute = $false
        $start.CreateNoWindow = $true
        $start.RedirectStandardOutput = $true
        $start.RedirectStandardError = $true
        $start.EnvironmentVariables.Remove('SWSD_TOKEN')
        $process = New-Object Diagnostics.Process
        $process.StartInfo = $start
        [void]$process.Start()
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
            $process.Kill()
            throw 'Node.js installation timed out. Ask IT to check Windows Package Manager, then reopen setup.'
        }
        [void]$stdout.GetAwaiter().GetResult()
        [void]$stderr.GetAwaiter().GetResult()
        if ($process.ExitCode -ne 0) { throw 'Node.js installation failed. Ask IT to install supported Node.js LTS, then reopen setup.' }
    } finally {
        if ($process) { $process.Dispose() }
    }
}

function Get-SwsdStatus {
    param([switch]$IncludeDesktop, [string]$ShortcutDirectory, [string]$LauncherDirectory)
    $node = Get-SwsdNodeInfo
    $entryPoint = Get-SwsdEntryPoint
    $installedVersion = Get-SwsdInstalledVersion
    $toolsInstalled = [bool]($installedVersion -and [IO.File]::Exists($entryPoint))
    if (-not $installedVersion) {
        # An older or newer runtime may be installed side by side; report it as needing repair, not missing.
        try {
            $runtimeRoot = Join-Path $script:SwsdHome 'runtime'
            Assert-SwsdSafePath $runtimeRoot
            foreach ($other in Get-ChildItem -LiteralPath $runtimeRoot -Directory -ErrorAction Stop) {
                $reported = Get-SwsdRuntimeVersion (Get-SwsdRuntimePaths $other.FullName) -RequireEntry
                if ($reported -and $reported -eq $other.Name) { $installedVersion = $reported; break }
            }
        } catch {}
    }
    $desktop = if ($IncludeDesktop) { Get-SwsdDesktopStatus $ShortcutDirectory $LauncherDirectory }
    $credentialSaved = $false
    $credentialAvailable = $true
    try { $credentialSaved = [SwsdDesktop.Credentials]::Exists($script:SwsdCredentialTarget) }
    catch { $credentialAvailable = $false }
    $settings = Get-SwsdSettings
    $regionLabel = if ($settings.baseUrl -eq 'https://apieu.samanage.com') { 'EU' } else { 'US' }
    return [pscustomobject]@{
        nodePath        = $node.path
        nodeSupported   = $node.supported
        nodeVersion     = [string]$node.version
        toolsInstalled  = $toolsInstalled
        runtimeNeedsRepair = -not $entryPoint
        clientReady     = $IncludeDesktop -and $desktop.ClientReady
        launcherReady   = $IncludeDesktop -and $desktop.LauncherReady
        repairSourceReady = $IncludeDesktop -and $desktop.RepairSourceReady
        credentialSaved = $credentialSaved
        credentialAvailable = $credentialAvailable
        packageVersion  = $script:SwsdPackageVersion
        installedVersion = $installedVersion
        profile         = $settings.profile
        region          = $regionLabel
        baseUrl         = $settings.baseUrl
    }
}

function Protect-SwsdDiagnosticText {
    param([AllowEmptyString()][string]$Text)
    # No saved secret is needed for redaction. Drop sensitive fields (including
    # short/spaced values), then conservatively redact ALL long non-space runs.
    # This catches bare tokens, JWTs, URLs and partial tokens, at the cost of
    # hiding some ordinary long words in the log. Never retain token suffixes.
    $redacted = $Text -replace '(?i)\b(?:authorization|bearer|[\w-]*token|api[_ -]?key|secret|password)\b[^\r\n]*', '[REDACTED]'
    return ($redacted -replace '\S{8,}', '[REDACTED]')
}

function Get-SwsdDiagnostics {
    param(
        [string]$LogPath,
        [ValidateRange(0, 1536)][double]$Dpi = 0,
        [ValidateRange(0, 16)][double]$Scale = 0,
        [ValidateSet('light', 'dark', 'unknown')][string]$Theme = 'unknown'
    )
    # Get-SwsdStatus uses Credentials.Exists only; never Read, tokenBox, or SWSD_TOKEN.
    # Display measurements are supplied by the caller; this function needs no UI.
    $s = Get-SwsdStatus
    $windowsVersion = [Environment]::OSVersion.Version.ToString()
    $windowsBuild = [string][Environment]::OSVersion.Version.Build
    try {
        $os = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
        $windowsBuild = '{0}.{1}' -f [int]$os.CurrentBuildNumber, [int]$os.UBR
        if ($os.DisplayVersion -match '^\d{2}H[12]$') { $windowsVersion += ' (' + $os.DisplayVersion + ')' }
    } catch {} # Preserve the OS API fallback, never arbitrary exception text.
    $nodePath = if ($s.nodePath) { [string]$s.nodePath -replace '[\x00-\x1f]', '?' } else { 'Not found' }
    $nodeVersion = if ($s.nodeVersion -match '^\d+\.\d+\.\d+$') { $s.nodeVersion } else { 'Unavailable' }
    $toolsVersion = if ($s.installedVersion -match '^\d+\.\d+\.\d+$') { $s.installedVersion } else { 'Not installed / unavailable' }
    $toolsInstalled = if ($s.toolsInstalled) { 'yes' } else { 'no' }
    $credential = if (-not $s.credentialAvailable) { 'unavailable' } elseif ($s.credentialSaved) { 'yes' } else { 'no' }
    $dpiText = if ($Dpi -gt 0) { $Dpi.ToString('0.##', [Globalization.CultureInfo]::InvariantCulture) } else { 'Unavailable (no window supplied)' }
    $displayScaleText = if ($Dpi -gt 0) { ($Dpi / 96 * 100).ToString('0.##', [Globalization.CultureInfo]::InvariantCulture) + '%' } else { 'Unavailable (no window supplied)' }
    $scaleText = if ($Scale -gt 0) { ($Scale * 100).ToString('0.##', [Globalization.CultureInfo]::InvariantCulture) + '%' } else { 'Unavailable (no window supplied)' }
    if (-not $LogPath) {
        $LogPath = Get-SwsdDiagnosticsLogPath
        if (-not (Test-Path -LiteralPath $LogPath -PathType Leaf)) { $LogPath = Join-Path $env:TEMP 'swsd-settings.log' }
    }
    $logLines = @('No log file found.')
    try {
        if (Test-Path -LiteralPath $LogPath -PathType Leaf) {
            $logLines = @(Get-Content -LiteralPath $LogPath -Tail 20 -Encoding UTF8 | ForEach-Object { Protect-SwsdDiagnosticText $_ })
            if ($logLines.Count -eq 0) { $logLines = @('Log file is empty.') }
        }
    } catch { $logLines = @('Log file unavailable.') }
    return (@(
        'SWSD settings diagnostics'
        ''
        '[Application]'
        "App version: $script:SwsdClientVersion"
        "Package version: $script:SwsdPackageVersion"
        ''
        '[Windows]'
        "Version: $windowsVersion"
        "Build: $windowsBuild"
        ''
        '[PowerShell]'
        "Version: $($PSVersionTable.PSVersion)"
        ''
        '[Node.js]'
        "Path: $nodePath"
        "Version: $nodeVersion"
        ''
        '[Tools]'
        "Installed: $toolsInstalled"
        "Version: $toolsVersion"
        ''
        '[Connection]'
        "Profile: $($s.profile)"
        "Region base URL: $($s.baseUrl)"
        "Credential PRESENT: $credential"
        ''
        '[Display]'
        "DPI: $dpiText"
        "Display scale: $displayScaleText"
        "UI scale: $scaleText"
        "Theme: $Theme"
        ''
        '[Recent log (last 20 lines; redacted)]'
    ) + $logLines) -join [Environment]::NewLine
}

function Set-SwsdClipboard {
    param([Parameter(Mandatory)][string]$Text)
    Add-Type -AssemblyName System.Windows.Forms
    [Windows.Forms.Clipboard]::SetText($Text, [Windows.Forms.TextDataFormat]::UnicodeText)
}

function New-SwsdIssueUrl {
    param(
        [ValidateSet('bug','feature')][string]$Kind = 'bug',
        [string]$AppVersion = $script:SwsdClientVersion,
        [string]$ServerVersion = (Get-SwsdInstalledVersion),
        [string]$WindowsVersion = ([Environment]::OSVersion.Version.ToString()),
        [string]$Profile = (Get-SwsdSettings).profile
    )
    # Allowlist values as well as fields: no caller-supplied free text, settings
    # object, credential, base URL, or custom profile path can enter a report URL.
    if ($AppVersion -notmatch '^\d+\.\d+\.\d+$') { $AppVersion = 'unknown' }
    if ($ServerVersion -notmatch '^\d+\.\d+\.\d+$') { $ServerVersion = 'unknown' }
    if ($WindowsVersion -notmatch '^\d+\.\d+\.\d+(\.\d+)?$') { $WindowsVersion = 'unknown' }
    if ($Profile -eq 'full') { $Profile='operations' }
    if ($Profile -notin @('triage','agent','knowledge','operations')) { $Profile='custom' }
    $template = if ($Kind -eq 'bug') {'bug_report.yml'} else {'feature_request.yml'}
    $values = [ordered]@{template=$template; app_version=$AppVersion; server_version=$ServerVersion; windows_version=$WindowsVersion; profile=$Profile}
    if ($Kind -eq 'bug' -and $ServerVersion -ne 'unknown') { $values.version = $ServerVersion }
    return 'https://github.com/mikimatsub/swsd-mcp/issues/new?' + ((@($values.Keys | ForEach-Object { $_ + '=' + [Uri]::EscapeDataString($values[$_]) })) -join '&')
}

function Get-SwsdReleaseNotes([string]$AssetRoot = (Get-SwsdAssetRoot), [switch]$ForDisplay) {
    # Bundled content only: opening What's new never depends on a network request.
    $path = Join-Path $AssetRoot 'CHANGELOG.md'
    if (-not (Test-Path -LiteralPath $path)) { return @(@{kind='text'; text='Release notes are unavailable. Repair SWSD tools to restore them.'}) }
    $result = @()
    $version = $section = $subheading = $item = $null
    foreach ($line in (Get-Content -LiteralPath $path -Encoding UTF8)) {
        if ($line -match '^## \[([^\]]+)\](.*)$') {
            $version = @{kind='version'; text=($Matches[1] + $Matches[2])}
            $section = $subheading = $item = $null
        } elseif ($line -match '^### (Added|Changed|Deprecated|Removed|Fixed|Security)$') {
            $section = @{kind='section'; text=$Matches[1]}
            $subheading = $item = $null
        } elseif ($line -match '^\*\*(.+?)\*\*$') {
            $subheading = @{kind='subheading'; text=$Matches[1]}
            $item = $null
        } elseif ($line -match '^\s*[-*+] (.+)$') {
            if ($version) { $result += $version; $version = $null }
            if ($section) { $result += $section; $section = $null }
            if ($subheading) { $result += $subheading; $subheading = $null }
            $body = $Matches[1]
            $tag = ' <!-- swsd-setup -->'
            $item = @{kind='item'; text=$body; display=$body.EndsWith($tag)}
            if ($item.display) { $item.text = $body.Substring(0, $body.Length - $tag.Length) }
            $result += $item
        } elseif ($item -and $line -match '^\s{2,}(\S.*)$') {
            $item.text += ' ' + $Matches[1]
        }
    }
    if (-not $ForDisplay) { return $result }
    $version = $section = $subheading = $null
    foreach ($part in $result) {
        switch ($part.kind) {
            version { $version=$part; $section=$subheading=$null }
            section { $section=$part; $subheading=$null }
            subheading { $subheading=$part }
            item {
                if (-not $part.display) { continue }
                if ($version) { $version; $version=$null }
                if ($section) { $section; $section=$null }
                if ($subheading) { $subheading; $subheading=$null }
                $part
            }
        }
    }
}

function Invoke-SwsdNpm {
    param([string]$Arguments, [string]$WorkingDirectory)
    $node = Get-SwsdNode
    $npmCli = $env:SWSD_NPM
    if (-not $npmCli) { $npmCli = Join-Path (Split-Path $node) 'node_modules\npm\bin\npm-cli.js' }
    if (-not (Test-Path -LiteralPath $npmCli -PathType Leaf)) { throw 'npm is missing from this Node.js installation.' }
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName=$node
    $start.Arguments='"' + $npmCli + '" ' + $Arguments + ' --registry=https://registry.npmjs.org'
    $start.WorkingDirectory=$WorkingDirectory
    $start.UseShellExecute=$false; $start.CreateNoWindow=$true
    $start.RedirectStandardOutput=$true; $start.RedirectStandardError=$true
    $start.EnvironmentVariables.Remove('SWSD_TOKEN')
    $process = New-Object Diagnostics.Process
    $process.StartInfo=$start
    try {
        [void]$process.Start()
        $stdout=$process.StandardOutput.ReadToEndAsync(); $stderr=$process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit(240000)) { $process.Kill(); throw 'Tool installation timed out. Your previous tools remain available. Retry after npm finishes.' }
        $output=$stdout.GetAwaiter().GetResult(); [void]$stderr.GetAwaiter().GetResult()
        if ($process.ExitCode -ne 0) { throw 'Tool installation failed. Check access to the npm registry and retry. Your previous tools remain available.' }
        return $output.Trim()
    } finally { $process.Dispose() }
}

function Update-SwsdRuntime {
    Invoke-SwsdDeployment { Update-SwsdRuntimeInstallation }
}

function Update-SwsdRuntimeInstallation {
    $latest = Get-SwsdLatestVersion
    if (-not $latest -or $latest -notmatch '^\d+\.\d+\.\d+$') { throw 'Tool installation failed: Could not check the latest published version. Try again.' }
    $runtimeRoot = Join-Path $script:SwsdHome 'runtime'
    Assert-SwsdRuntimePointer
    New-Item -ItemType Directory -Path $runtimeRoot -Force | Out-Null
    $integrity = Invoke-SwsdNpm -Arguments ("view swsd-mcp@$latest dist.integrity") -WorkingDirectory $runtimeRoot
    if ($integrity -notmatch '^sha512-[A-Za-z0-9+/]+={0,2}$') { throw 'Tool installation failed: The npm registry did not supply valid package integrity. Try again later.' }
    $runtime = Join-Path $runtimeRoot $latest
    if (Test-Path -LiteralPath $runtime) {
        if ((Get-SwsdInstalledVersion) -eq $latest -and [IO.File]::Exists((Get-SwsdEntryPoint))) { return }
        throw 'Tool installation failed: That version already has an incomplete or inactive installation. Your current tools remain available.'
    }
    # Install in isolation, then rename into the exact version directory. No
    # existing runtime is deleted or overwritten, including on validation failure.
    $stage = Join-Path $runtimeRoot ('install-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $stage | Out-Null
    $recipe=@{name='swsd-local-runtime'; private=$true; dependencies=@{'swsd-mcp'=$latest}} | ConvertTo-Json
    [IO.File]::WriteAllText((Join-Path $stage 'package.json'), $recipe, (New-Object Text.UTF8Encoding($false)))
    # Resolve and inspect every source before npm downloads package tarballs.
    $null = Invoke-SwsdNpm -Arguments 'install --package-lock-only --ignore-scripts --strict-peer-deps --no-audit --no-fund' -WorkingDirectory $stage
    try {
        Add-Type -AssemblyName System.Web.Extensions
        $parser = New-Object Web.Script.Serialization.JavaScriptSerializer
        $lock = $parser.DeserializeObject((Get-Content -LiteralPath (Join-Path $stage 'package-lock.json') -Raw -Encoding UTF8))
        $installed = $lock['packages']['node_modules/swsd-mcp']
        if ($lock['packages']['']['dependencies']['swsd-mcp'] -ne $latest -or $installed['version'] -ne $latest -or $installed['integrity'] -cne $integrity) { throw 'invalid package' }
        foreach ($key in $lock['packages'].Keys) {
            $item=$lock['packages'][$key]
            if ($key -and (-not $item['resolved'] -or $item['resolved'] -cnotmatch '^https://registry\.npmjs\.org/' -or -not $item['integrity'])) { throw 'invalid source' }
        }
    } catch { throw 'Tool installation failed: The downloaded tools did not pass version and integrity checks. Your previous tools remain available.' }
    $lockHash=(Get-FileHash -LiteralPath (Join-Path $stage 'package-lock.json') -Algorithm SHA256).Hash
    $null = Invoke-SwsdNpm -Arguments 'ci --ignore-scripts --strict-peer-deps --no-audit --no-fund' -WorkingDirectory $stage
    try {
        if ((Get-SwsdRuntimeVersion (Get-SwsdRuntimePaths $stage) -RequireEntry) -ne $latest -or
            $lockHash -ne (Get-FileHash -LiteralPath (Join-Path $stage 'package-lock.json') -Algorithm SHA256).Hash) { throw 'invalid installation' }
    } catch { throw 'Tool installation failed: The installed tools did not pass version and integrity checks. Your previous tools remain available.' }
    try {
        Move-Item -LiteralPath $stage -Destination $runtime
        Set-SwsdActiveVersion $latest
    } catch {
        # A failed pointer replacement must also leave a fresh retry possible.
        if ((Get-SwsdActiveVersion) -ne $latest -and (Test-Path -LiteralPath $runtime) -and -not (Test-Path -LiteralPath $stage)) {
            try { Move-Item -LiteralPath $runtime -Destination $stage } catch {}
        }
        throw 'Tool installation failed: The new tools could not be activated. Your previous tools remain available. Try again.'
    }
}


function Get-SwsdLauncherDirectory {
    if (-not ('SwsdDesktop.KnownFolders' -as [type])) {
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
namespace SwsdDesktop {
    public static class KnownFolders {
        [DllImport("shell32.dll")]
        private static extern int SHGetKnownFolderPath(ref Guid folder, uint flags, IntPtr token, out IntPtr path);
        public static string UserPrograms() {
            var id = new Guid("5CD7AEE2-2219-4A67-B85D-6C9CE15660CB");
            IntPtr path;
            int result = SHGetKnownFolderPath(ref id, 0x4000, IntPtr.Zero, out path); // KF_FLAG_DONT_VERIFY
            try {
                Marshal.ThrowExceptionForHR(result);
                return Marshal.PtrToStringUni(path);
            } finally { Marshal.FreeCoTaskMem(path); }
        }
    }
}
"@
    }
    return Join-Path ([SwsdDesktop.KnownFolders]::UserPrograms()) 'SWSD Setup'
}

function Assert-SwsdSafePath([string]$Path) {
    if ($Path -notmatch '^[a-z]:\\[^:]+' -or $Path -match '^.{2}.*:' -or
        [IO.Path]::GetFullPath($Path).TrimEnd('\') -ne $Path.TrimEnd('\')) {
        throw 'SWSD setup requires a local path.'
    }
    $root = [IO.Path]::GetPathRoot($Path)
    $current = $root
    foreach ($part in $Path.Substring($root.Length).Split('\')) {
        if (-not $part -or $part.TrimEnd(' ', '.') -ne $part) { throw 'SWSD setup requires a local path.' }
        $current = [IO.Path]::Combine($current, $part)
        try { $attributes = [IO.File]::GetAttributes($current) }
        catch [IO.FileNotFoundException] { continue }
        catch [IO.DirectoryNotFoundException] { continue }
        if ($attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'SWSD setup cannot use a redirected file or folder at this location.' }
    }
}

function Assert-SwsdOwnedTree([string]$Parent, [string]$Path) {
    Assert-SwsdSafePath $Parent
    Assert-SwsdSafePath $Path
    if ([IO.Path]::GetDirectoryName($Path) -ne $Parent) { throw 'SWSD setup cannot remove a folder outside its installation.' }
    if (-not [IO.Directory]::Exists($Path)) { return }
    $pending = New-Object 'Collections.Generic.Stack[string]'
    $pending.Push($Path)
    while ($pending.Count) {
        foreach ($entry in [IO.Directory]::EnumerateFileSystemEntries($pending.Pop())) {
            $attributes = [IO.File]::GetAttributes($entry)
            if ($attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'SWSD setup could not remove a redirected file or folder. Ask IT to review the installation.' }
            if ($attributes -band [IO.FileAttributes]::Directory) { $pending.Push($entry) }
        }
    }
}

function Remove-SwsdOwnedTree([string]$Parent, [string]$Path) {
    Assert-SwsdOwnedTree $Parent $Path
    if ([IO.Directory]::Exists($Path)) { Remove-Item -LiteralPath $Path -Recurse -Force }
}

function Write-SwsdAtomicText([string]$Path, [string]$Value) {
    Assert-SwsdSafePath $Path
    $temporary = Join-Path ([IO.Path]::GetDirectoryName($Path)) ('write-' + [guid]::NewGuid().ToString('N') + '.tmp')
    try {
        [IO.File]::WriteAllText($temporary, $Value + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
        if ([IO.File]::Exists($Path)) { [IO.File]::Replace($temporary, $Path, ($temporary + ".bak")); [IO.File]::Delete($temporary + ".bak") }
        else { [IO.File]::Move($temporary, $Path) }
    } finally { [IO.File]::Delete($temporary) }
}

function Get-SwsdDiagnosticsLogPath {
    return Join-Path $script:SwsdHome 'logs\swsd-settings.log'
}

function Write-SwsdSetupLog([string]$Stage, [string]$Category) {
    try {
        $path = Get-SwsdDiagnosticsLogPath
        Assert-SwsdSafePath $path
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))
        [IO.File]::AppendAllText($path, ('{0:o} [{1}] {2} client={3}' -f [DateTime]::UtcNow, $Stage, $Category, $script:SwsdClientVersion) + [Environment]::NewLine)
        return $path
    } catch { return $null }
}

function Invoke-SwsdDeployment([scriptblock]$Body) {
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $mutex = New-Object Threading.Mutex($false, "Local\Swsd.Setup.Deployment.$sid")
    $owned = $false
    try {
        try { $owned = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned = $true }
        if (-not $owned) { throw 'SWSD setup is already changing this installation. Wait for it to finish and try again.' }
        & $Body
    } finally {
        if ($owned) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}

function Get-SwsdPowerShellPath {
    return Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
}

function Get-SwsdLauncherInstallDirectory {
    try { return Get-SwsdLauncherDirectory }
    catch { return Join-Path (Split-Path $script:SwsdHome) 'Programs\SWSD Setup' }
}

function Move-SwsdWorkingDirectory {
    # PowerShell's provider location and the process's Win32 directory can differ.
    $profileDirectory = [Environment]::GetFolderPath('UserProfile')
    Set-Location -LiteralPath $profileDirectory
    [Environment]::CurrentDirectory = $profileDirectory
}

function Test-SwsdOwnedShortcut($Link, [string]$Launcher, [switch]$LegacyName) {
    try {
        $target = [IO.Path]::GetFullPath($Link.TargetPath)
        if ($target -eq $Launcher -and -not $Link.Arguments) { return $true }
        if ($target -ne (Get-SwsdPowerShellPath) -or
            $Link.Arguments -notmatch '^\s*-NoProfile\s+-STA\s+-WindowStyle\s+Hidden\s+-File\s+"([^"]+)"\s*$') { return $false }
        $scriptPath = [IO.Path]::GetFullPath($Matches[1])
        $clientRoot = Join-Path $script:SwsdHome 'client'
        $legacyScript = Join-Path (Split-Path $script:SwsdHome) 'GAIConsultants\SWSD-MCP\client\2.3.3\Manage-Swsd.ps1'
        if ($LegacyName -and $Link.Arguments -eq ('-NoProfile -STA -WindowStyle Hidden -File "' + $legacyScript + '"')) {
            return $true
        }
        return $scriptPath -match ('^' + [regex]::Escape($clientRoot) + '\\\d+\.\d+\.\d+\\Manage-Swsd\.ps1$')
    } catch { return $false }
}

function Set-SwsdShortcut {
    param([string]$Directory, [string]$Launcher, [string]$LauncherDirectory, [string]$PackageScript, [string[]]$PreviousPackageScripts)
    Assert-SwsdSafePath $Directory
    [void][IO.Directory]::CreateDirectory($Directory)
    $powerShell = Get-SwsdPowerShellPath
    $target = if ($Launcher) { $Launcher } else { $powerShell }
    $working = [Environment]::GetFolderPath('UserProfile')
    $arguments = if ($Launcher) { '' } else { '-NoProfile -STA -WindowStyle Hidden -File "' + $PackageScript + '"' }
    $shell = New-Object -ComObject WScript.Shell
    $path = Join-Path $Directory 'SWSD Setup.lnk'
    Assert-SwsdSafePath $path
    $ownerTarget = if ($Launcher) { $Launcher } else { Join-Path $LauncherDirectory 'SwsdSetup.exe' }
    if ([IO.File]::Exists($path)) {
        $existing = $shell.CreateShortcut($path)
        $packageOwned = $existing.TargetPath -eq $powerShell -and (@($PackageScript) + $PreviousPackageScripts).Where({
            $_ -and $existing.Arguments -ceq ('-NoProfile -STA -WindowStyle Hidden -File "' + $_ + '"')
        }).Count
        if (-not (Test-SwsdOwnedShortcut $existing $ownerTarget) -and
            -not $packageOwned) {
            throw 'An existing Start shortcut named SWSD Setup belongs to another app. Rename it and try again.'
        }
        $linkCurrent = $existing.TargetPath -eq $target -and $existing.WorkingDirectory -eq $working -and
            $existing.Arguments -ceq $arguments -and $existing.IconLocation -eq "$powerShell,0"
    }
    if (-not [IO.File]::Exists($path) -or -not $linkCurrent) {
        $stage = Join-Path $Directory ('swsd-' + [guid]::NewGuid().ToString('N') + '.lnk')
        try {
            $link = $shell.CreateShortcut($stage)
            $link.TargetPath = $target
            $link.WorkingDirectory = $working
            $link.Arguments = $arguments
            $link.IconLocation = "$powerShell,0"
            $link.Description = 'Set up, test, replace, or remove your SWSD connection'
            $link.Save()
            foreach ($check in @($stage, $path)) {
                if ($check -eq $path) {
                    if ([IO.File]::Exists($path)) { [IO.File]::Replace($stage, $path, ($stage + ".bak")); [IO.File]::Delete($stage + ".bak") }
                    else { [IO.File]::Move($stage, $path) }
                }
                $saved = $shell.CreateShortcut($check)
                if (-not [IO.File]::Exists($check) -or $saved.TargetPath -ne $target -or $saved.WorkingDirectory -ne $working -or
                    $saved.Arguments -cne $arguments -or $saved.IconLocation -ne "$powerShell,0") {
                    throw 'SWSD setup could not verify its Start shortcut. Ask IT to check the per-user Programs folder.'
                }
            }
        } finally { [IO.File]::Delete($stage) }
    }
    $legacy = Join-Path $Directory 'SolarWinds Service Desk Setup.lnk'
    if ([IO.File]::Exists($legacy)) {
        try { Assert-SwsdSafePath $legacy } catch { return }
        if (Test-SwsdOwnedShortcut ($shell.CreateShortcut($legacy)) $ownerTarget -LegacyName) { [IO.File]::Delete($legacy) }
    }
}

function Get-SwsdVerifiedLauncher([string]$Directory, [string]$Source) {
    try {
        $launcher = Join-Path $Directory 'SwsdSetup.exe'
        $hashFile = Join-Path $Directory 'launcher.sha256'
        $homeFile = Join-Path $Directory 'setup-home.txt'
        foreach ($file in @($launcher, $hashFile, $homeFile)) { Assert-SwsdSafePath $file }
        if ([IO.File]::ReadAllText($homeFile).TrimEnd("`r", "`n") -ne $script:SwsdHome) { return $null }
        $hashes = [IO.File]::ReadAllText($hashFile).Trim() -split ' '
        if ($hashes.Count -ne 2 -or $hashes[0] -notmatch '^[A-F0-9]{64}$' -or
            $hashes[1] -ne (Get-FileHash -LiteralPath $launcher).Hash) { return $null }
        if ($Source -and $hashes[0] -ne (Get-FileHash -LiteralPath $Source).Hash) { return $null }
        return $launcher
    } catch { return $null }
}

function Install-SwsdLauncher([string]$Directory, [string]$Scripts) {
    Assert-SwsdSafePath $Directory
    [void][IO.Directory]::CreateDirectory($Directory)
    $launcher = Join-Path $Directory 'SwsdSetup.exe'
    $source = Join-Path $Scripts 'launcher\SwsdSetup.cs'
    $hashFile = Join-Path $Directory 'launcher.sha256'
    Assert-SwsdSafePath $launcher
    Assert-SwsdSafePath $hashFile
    Write-SwsdAtomicText (Join-Path $Directory 'setup-home.txt') $script:SwsdHome
    $hash = (Get-FileHash -LiteralPath $source).Hash
    if (-not ([IO.File]::Exists($launcher) -and [IO.File]::Exists($hashFile) -and
        [IO.File]::ReadAllText($hashFile).Trim() -eq "$hash $((Get-FileHash -LiteralPath $launcher).Hash)")) {
        $stage = Join-Path $Directory ('compile-' + [guid]::NewGuid().ToString('N') + '.exe')
        $backup = $stage + '.bak'
        try {
            $compiler = Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'
            $start = New-Object Diagnostics.ProcessStartInfo
            $start.FileName = $compiler
            $start.Arguments = '/nologo /target:winexe /r:System.Web.Extensions.dll /out:"' + $stage + '" "' + $source + '"'
            $start.UseShellExecute = $false; $start.CreateNoWindow = $true
            $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
            $process = [Diagnostics.Process]::Start($start)
            try {
                $stdout = $process.StandardOutput.BaseStream.CopyToAsync([IO.Stream]::Null)
                $stderr = $process.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null)
                if (-not $process.WaitForExit(30000)) { $process.Kill(); throw 'Compiler timed out.' }
                if ($process.ExitCode -ne 0 -or -not [IO.File]::Exists($stage)) { throw "Compiler did not produce a Windows application (exit $($process.ExitCode))." }
            } finally { $process.Dispose() }
            $binaryHash = (Get-FileHash -LiteralPath $stage).Hash
            if ([IO.File]::Exists($launcher)) { [IO.File]::Replace($stage, $launcher, $backup) }
            else { [IO.File]::Move($stage, $launcher) }
            try { Write-SwsdAtomicText $hashFile "$hash $binaryHash" }
            catch {
                if ([IO.File]::Exists($backup)) { [IO.File]::Replace($backup, $launcher, $stage) }
                else { [IO.File]::Delete($launcher) }
                throw
            }
            [IO.File]::Delete($backup)
        } finally { [IO.File]::Delete($stage) }
    }
    return $launcher
}

function Get-SwsdPackageRecords([string]$LauncherDirectory) {
    Join-Path $script:SwsdHome 'plugin-sources.txt'
    Join-Path $script:SwsdHome 'plugin-source.txt'
    Join-Path $LauncherDirectory 'plugin-source.txt'
}

function Assert-SwsdPackageRecord([string]$Path) {
    Assert-SwsdSafePath $Path
    if ([IO.Directory]::Exists($Path)) {
        throw 'SWSD Setup found a folder where it stores a repair package record. Ask IT to review the installation.'
    }
}

function Get-SwsdRecordedSetupScripts([string]$Path) {
    Assert-SwsdPackageRecord $Path
    if (-not [IO.File]::Exists($Path)) { return }
    $value = [IO.File]::ReadAllText($Path).TrimEnd("`r", "`n")
    $sources = if ([IO.Path]::GetFileName($Path) -eq 'plugin-sources.txt') { $value -split '\r?\n' } else { $value }
    foreach ($scripts in $sources) {
        Assert-SwsdSafePath $scripts
        if ([IO.Path]::GetFileName($scripts) -ne 'scripts') { throw 'SWSD setup could not verify its repair package path.' }
        $setup = Join-Path $scripts 'Manage-Swsd.ps1'
        Assert-SwsdSafePath $setup
        $setup
    }
}

function Get-SwsdRecordedPackageRoot([string]$Setup) {
    $root = Split-Path (Split-Path $Setup)
    foreach ($name in 'client', 'runtime') {
        if (($root + '\').StartsWith((Join-Path $script:SwsdHome $name) + '\', [StringComparison]::OrdinalIgnoreCase)) { return }
    }
    return $root
}

function Get-SwsdRepairLayout([string]$LauncherDirectory) {
    foreach ($record in Get-SwsdPackageRecords $LauncherDirectory) {
        $sources = @(try { Get-SwsdRecordedSetupScripts $record } catch {})
        foreach ($setup in $sources) {
            try {
                $root = Get-SwsdRecordedPackageRoot $setup
                if (-not $root) { continue }
                $layout = Get-SwsdInstallLayout $root
                if ($layout.Package) { return $layout }
            } catch {}
        }
    }
    throw 'The SWSD repair package is missing, incomplete, or the wrong version. Close this SWSD Setup window, then open setup from the matching installed SWSD plugin and select Repair. Ask IT to restore the plugin if needed.'
}

function Test-SwsdStartupClient([string]$Directory, [string]$Version) {
    try {
        foreach ($name in 'Manage-Swsd.ps1', 'Common.ps1', 'Start-Swsd.ps1', 'Initialize-SwsdPowerShell.ps1', 'launcher\SwsdSetup.cs',
            'assets\tool-catalog.json', 'assets\CHANGELOG.md', 'runtime\package.json', 'runtime\package-lock.json', 'client-version.txt') {
            $file = Join-Path $Directory $name
            Assert-SwsdSafePath $file
            if (-not [IO.File]::Exists($file)) { return $false }
        }
        return [IO.File]::ReadAllText((Join-Path $Directory 'client-version.txt')).TrimEnd("`r", "`n") -ceq $Version
    } catch { return $false }
}

function Get-SwsdDesktopStatus([string]$ShortcutDirectory, [string]$LauncherDirectory) {
    $result = @{ClientReady=$false; LauncherReady=$false; RepairSourceReady=$false}
    $source = Join-Path $PSScriptRoot 'launcher\SwsdSetup.cs'
    $root = Join-Path $script:SwsdHome 'client'
    $pinnedClient = Join-Path $root $script:SwsdClientVersion
    $activeReady = $false
    try {
        $pointer = Join-Path $root 'active.txt'
        Assert-SwsdSafePath $pointer
        $active = [IO.File]::ReadAllText($pointer).TrimEnd("`r", "`n")
        $version = $null
        if ($active -match '^\d+\.\d+\.\d+$' -and [version]::TryParse($active, [ref]$version) -and
            $version -ge [version]$script:SwsdClientVersion) {
            $client = Join-Path $root $active
            $activeReady = Test-SwsdStartupClient $client $active
            if ($activeReady) { $source = Join-Path $client 'launcher\SwsdSetup.cs' }
        }
    } catch {}
    if ($activeReady) {
        try {
            # The MCP manifest invokes the bundled generation directly, independently of the desktop pointer.
            $pinnedLayout = Get-SwsdInstallLayout $pinnedClient
            $result.ClientReady = -not $pinnedLayout.Package
        } catch {}
    }
    if (-not $LauncherDirectory) { $LauncherDirectory = Get-SwsdLauncherInstallDirectory }
    try { $result.RepairSourceReady = [bool](Get-SwsdRepairLayout $LauncherDirectory) } catch {}
    try {
        if (-not $ShortcutDirectory) { $ShortcutDirectory = [Environment]::GetFolderPath('Programs') }
        $launcher = Get-SwsdVerifiedLauncher $LauncherDirectory $source
        $path = Join-Path $ShortcutDirectory 'SWSD Setup.lnk'
        Assert-SwsdSafePath $path
        if ($launcher -and [IO.File]::Exists($path)) {
            $shell = New-Object -ComObject WScript.Shell
            $link = $shell.CreateShortcut($path)
            $result.LauncherReady = $link.TargetPath -eq $launcher -and -not $link.Arguments -and
                $link.WorkingDirectory -eq [Environment]::GetFolderPath('UserProfile')
        }
    } catch {}
    return $result
}

function Get-SwsdInstallLayout([string]$Root) {
    Assert-SwsdSafePath $Root
    $manifestPath = Join-Path $Root '.codex-plugin\plugin.json'
    Assert-SwsdSafePath $manifestPath
    $package = [IO.File]::Exists($manifestPath)
    $scripts = if ($package) { Join-Path $Root 'scripts' } else { $Root }
    # Reject mismatched recipes before changing any deployed files.
    try {
        foreach ($name in @('runtime\package.json', 'runtime\package-lock.json')) { Assert-SwsdSafePath (Join-Path $Root $name) }
        $recipe = Get-Content -LiteralPath (Join-Path $Root 'runtime\package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        Add-Type -AssemblyName System.Web.Extensions
        $parser = New-Object Web.Script.Serialization.JavaScriptSerializer
        $lock = $parser.DeserializeObject([IO.File]::ReadAllText((Join-Path $Root 'runtime\package-lock.json')))
        if ($recipe.dependencies.'swsd-mcp' -ne $script:SwsdPackageVersion -or
            $lock['packages']['']['dependencies']['swsd-mcp'] -ne $script:SwsdPackageVersion -or
            $lock['packages']['node_modules/swsd-mcp']['version'] -ne $script:SwsdPackageVersion) { throw 'Pin mismatch.' }
    } catch { throw 'The SWSD runtime recipe does not match this setup version. Ask IT to sync the reviewed plugin package.' }

    if ($package) {
        $manifest = [IO.File]::ReadAllText($manifestPath) | ConvertFrom-Json
        if ($manifest.name -cne 'swsd' -or $manifest.version -cne $script:SwsdClientVersion) { throw 'The SWSD setup package version does not match. Ask IT to sync the reviewed plugin package.' }
    } else {
        $marker = Join-Path $Root 'client-version.txt'
        Assert-SwsdSafePath $marker
        if (-not [IO.File]::Exists($marker) -or [IO.File]::ReadAllText($marker).Trim() -cne $script:SwsdClientVersion) { throw 'The SWSD client needs repair from the installed plugin.' }
    }
    $files = [ordered]@{}
    foreach ($name in @('Common.ps1', 'Start-Swsd.ps1', 'Manage-Swsd.ps1', 'Initialize-SwsdPowerShell.ps1',
        'Get-SwsdVisibleUiSkipReason.ps1', 'launcher\SwsdSetup.cs')) { $files[$name] = Join-Path $scripts $name }
    foreach ($name in @('runtime\package.json', 'runtime\package-lock.json', 'assets\tool-catalog.json', 'assets\CHANGELOG.md',
        'assets\jwt-help\jwt-help-profile-crop.png', 'assets\jwt-help\jwt-help-actions-crop.png')) { $files[$name] = Join-Path $Root $name }
    foreach ($file in $files.Values) {
        Assert-SwsdSafePath $file
        if (-not [IO.File]::Exists($file)) { throw 'The SWSD setup package is incomplete. Ask IT to sync the reviewed plugin package.' }
    }
    return @{ Scripts=$scripts; Package=$package; Files=$files }
}

function Publish-SwsdClient([hashtable]$Layout) {
    $root = Join-Path $script:SwsdHome 'client'
    $client = Join-Path $root $script:SwsdClientVersion
    Assert-SwsdSafePath $client
    $active = Join-Path $root 'active.txt'
    Assert-SwsdSafePath $active
    if ([IO.Directory]::Exists($active)) { throw 'SWSD setup could not update the active client. Ask IT to review the installation.' }
    [void][IO.Directory]::CreateDirectory($root)
    $stage = Join-Path $root ('stage-' + [guid]::NewGuid().ToString('N'))
    $previous = Join-Path $root ('previous-' + [guid]::NewGuid().ToString('N'))
    try {
        $needsCopy = $false
        foreach ($name in $Layout.Files.Keys) {
            $destination = Join-Path $client $name
            Assert-SwsdSafePath $destination
            if (-not [IO.File]::Exists($destination) -or (Get-FileHash -LiteralPath $destination).Hash -ne (Get-FileHash -LiteralPath $Layout.Files[$name]).Hash) {
                $needsCopy = $true
            }
        }
        $marker = Join-Path $client 'client-version.txt'
        Assert-SwsdSafePath $marker
        if ($needsCopy -or -not [IO.File]::Exists($marker) -or [IO.File]::ReadAllText($marker).Trim() -ne $script:SwsdClientVersion) {
            foreach ($name in $Layout.Files.Keys) {
                $copy = Join-Path $stage $name
                [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($copy))
                Copy-Item -LiteralPath $Layout.Files[$name] -Destination $copy
                if ((Get-FileHash -LiteralPath $copy).Hash -ne (Get-FileHash -LiteralPath $Layout.Files[$name]).Hash) { throw 'The SWSD setup copy did not pass validation.' }
                if ($name.EndsWith('.ps1')) {
                    $tokens = $errors = $null
                    $null = [Management.Automation.Language.Parser]::ParseFile($copy, [ref]$tokens, [ref]$errors)
                    if ($errors.Count) { throw 'A SWSD setup script could not be read. Sync the installed plugin and try again.' }
                }
            }
            Write-SwsdAtomicText (Join-Path $stage 'client-version.txt') $script:SwsdClientVersion
            if ([IO.Directory]::Exists($client)) { [IO.Directory]::Move($client, $previous) }
            try { [IO.Directory]::Move($stage, $client) }
            catch {
                if ([IO.Directory]::Exists($previous)) { [IO.Directory]::Move($previous, $client) }
                throw
            }
            Remove-SwsdOwnedTree $root $previous
        }
        $activeVersion = $null
        if ([IO.File]::Exists($active)) {
            $saved = [IO.File]::ReadAllText($active).TrimEnd("`r", "`n")
            if ($saved -match '^\d+\.\d+\.\d+$') { [void][version]::TryParse($saved, [ref]$activeVersion) }
        }
        if (-not $activeVersion -or $activeVersion -le [version]$script:SwsdClientVersion -or
            -not (Test-SwsdStartupClient (Join-Path $root $saved) $saved)) {
            Write-SwsdAtomicText $active $script:SwsdClientVersion
            return $client
        }
        return (Join-Path $root $saved)
    } finally { Remove-SwsdOwnedTree $root $stage }
}

function Install-SwsdTools {
    param(
        [Parameter(Mandatory)][string]$SourceRoot,
        [string]$ShortcutDirectory = ([Environment]::GetFolderPath('Programs')),
        [string]$LauncherDirectory,
        [switch]$Force
    )
    Invoke-SwsdDeployment {
        Assert-SwsdSafePath $script:SwsdHome
        if (-not $LauncherDirectory) { $LauncherDirectory = Get-SwsdLauncherInstallDirectory }
        $sourceRecords, $homeRecord, $launcherRecord = Get-SwsdPackageRecords $LauncherDirectory
        foreach ($record in @($sourceRecords, $homeRecord, $launcherRecord)) { Assert-SwsdPackageRecord $record }
        $clientRoot = (Join-Path $script:SwsdHome 'client') + '\'
        Assert-SwsdSafePath $SourceRoot
        $layout = if ($SourceRoot.StartsWith($clientRoot, [StringComparison]::OrdinalIgnoreCase)) {
            Get-SwsdRepairLayout $LauncherDirectory
        } else { Get-SwsdInstallLayout $SourceRoot }
        if (-not $layout.Package) { throw 'Open setup from the installed SWSD plugin to install or repair SWSD.' }
        Assert-SwsdRuntimePointer
        $packageScript = $layout.Files['Manage-Swsd.ps1']
        $previousPackageScripts = @(foreach ($record in @($sourceRecords, $homeRecord, $launcherRecord)) {
            try { Get-SwsdRecordedSetupScripts $record } catch {}
        })
        $activeClient = Publish-SwsdClient $layout
        # Record both sides of the shortcut transition before changing either legacy record or the link.
        $packageScripts = @((@($packageScript) + $previousPackageScripts) | Select-Object -Unique)
        Write-SwsdAtomicText $sourceRecords (($packageScripts | Split-Path) -join [Environment]::NewLine)
        $activeVersion = Split-Path $activeClient -Leaf
        $activePackageScript = $null
        $retainedPackageScripts = @($packageScript; foreach ($setup in $packageScripts) {
            if ($setup -eq $packageScript) { continue }
            try {
                $root = Get-SwsdRecordedPackageRoot $setup
                if (-not $root) { continue }
                $manifest = Join-Path $root '.codex-plugin\plugin.json'
                Assert-SwsdSafePath $manifest
                if (-not [IO.File]::Exists($manifest)) { continue }
                $metadata = [IO.File]::ReadAllText($manifest) | ConvertFrom-Json
                if ($metadata.name -cne 'swsd' -or $metadata.version -notmatch '^\d+\.\d+\.\d+$' -or
                    $metadata.version -eq $script:SwsdClientVersion) { continue }
                $setup
                if (-not $activePackageScript -and $metadata.version -eq $activeVersion -and [IO.File]::Exists($setup)) {
                    $activePackageScript = $setup
                }
            } catch {}
        })
        # The native launcher and earlier clients still read a single path from plugin-source.txt.
        $startPackageScript = if ($activePackageScript) { $activePackageScript } else { $packageScript }
        $launcher = $null
        try { $launcher = Install-SwsdLauncher $LauncherDirectory $activeClient }
        catch {
            $reason = $_.Exception.GetBaseException()
            $detail = switch -Regex ($reason.Message) {
                '^Compiler timed out\.$' { 'compiler-timeout'; break }
                '^Compiler did not produce a Windows application \(exit (-?\d+)\)\.$' { "compiler-exit=$($Matches[1])"; break }
                default {
                    if ($reason -is [ComponentModel.Win32Exception]) { "win32=$($reason.NativeErrorCode)" }
                    else { $reason.GetType().Name }
                }
            }
            $null = Write-SwsdSetupLog 'install' "launcher-deployment-failed $detail"
            $launcher = Get-SwsdVerifiedLauncher $LauncherDirectory
            if ($launcher) {
                Write-Warning 'SWSD Setup could not update its Start launcher. The existing launcher is still available. Ask IT to check the setup log.'
            } else {
                Write-Warning 'SWSD Setup could not install its Start launcher. The Start shortcut opens setup from the installed SWSD plugin. Ask IT to check the setup log.'
            }
        }
        $useHomeRecord = [IO.File]::Exists($homeRecord)
        try { Write-SwsdAtomicText $launcherRecord (Split-Path $startPackageScript) }
        catch {
            $useHomeRecord = $true
            $null = Write-SwsdSetupLog 'install' 'launcher-package-record-write-failed'
        }
        if ($useHomeRecord) { Write-SwsdAtomicText $homeRecord (Split-Path $startPackageScript) }
        Set-SwsdShortcut -Directory $ShortcutDirectory -Launcher $launcher -LauncherDirectory $LauncherDirectory -PackageScript $startPackageScript -PreviousPackageScripts $packageScripts
        # The verified link can now only refer to the selected package or launcher.
        if ($packageScripts.Count -ne $retainedPackageScripts.Count) {
            Write-SwsdAtomicText $sourceRecords (($retainedPackageScripts | Split-Path) -join [Environment]::NewLine)
        }

        $installed = Get-SwsdInstalledVersion
        if ($installed -and [version]$installed -gt [version]$script:SwsdPackageVersion -and [IO.File]::Exists((Get-SwsdEntryPoint))) { return }
        $runtimeRoot = Join-Path $script:SwsdHome 'runtime'
        $runtime = Join-Path $runtimeRoot $script:SwsdPackageVersion
        Assert-SwsdSafePath $runtime
        $installedLock = Join-Path $runtime 'package-lock.json'
        Assert-SwsdSafePath $installedLock
        $installedVersion = Get-SwsdRuntimeVersion (Get-SwsdRuntimePaths $runtime) -RequireEntry
        $bundledLock = $layout.Files['runtime\package-lock.json']
        if (-not $Force -and $installedVersion -eq $script:SwsdPackageVersion -and
            [IO.File]::Exists($installedLock) -and
            (Get-FileHash -LiteralPath $installedLock).Hash -eq (Get-FileHash -LiteralPath $bundledLock).Hash) {
            Set-SwsdActiveVersion $script:SwsdPackageVersion
            return
        }
        [void][IO.Directory]::CreateDirectory($runtimeRoot)
        $stage = Join-Path $runtimeRoot ('stage-' + [guid]::NewGuid().ToString('N'))
        $previous = Join-Path $runtimeRoot ('previous-' + [guid]::NewGuid().ToString('N'))
        try {
            [void][IO.Directory]::CreateDirectory($stage)
            Copy-Item -LiteralPath $layout.Files['runtime\package.json'], $bundledLock -Destination $stage
            $null = Invoke-SwsdNpm -Arguments 'ci --ignore-scripts --strict-peer-deps --no-audit --no-fund' -WorkingDirectory $stage
            if ((Get-SwsdRuntimeVersion (Get-SwsdRuntimePaths $stage) -RequireEntry) -ne $script:SwsdPackageVersion) {
                throw 'The SWSD server installation is incomplete.'
            }
            if ([IO.Directory]::Exists($runtime)) { [IO.Directory]::Move($runtime, $previous) }
            try {
                [IO.Directory]::Move($stage, $runtime)
                Set-SwsdActiveVersion $script:SwsdPackageVersion
            } catch {
                if ([IO.Directory]::Exists($runtime)) { [IO.Directory]::Move($runtime, $stage) }
                if ([IO.Directory]::Exists($previous)) { [IO.Directory]::Move($previous, $runtime) }
                throw
            }
            Remove-SwsdOwnedTree $runtimeRoot $previous
        } finally { Remove-SwsdOwnedTree $runtimeRoot $stage }
    }
}

function Uninstall-SwsdSetup {
    param(
        [string]$ShortcutDirectory = ([Environment]::GetFolderPath('Programs')),
        [string]$LauncherDirectory,
        [Parameter(Mandatory)][scriptblock]$ConfirmUninstall,
        [Parameter(Mandatory)][scriptblock]$ConfirmSettings,
        [Parameter(Mandatory)][scriptblock]$ConfirmCredential
    )
    if ((& $ConfirmUninstall) -ne 'Yes') { return $false }
    $removeSettings = (& $ConfirmSettings) -eq 'Yes'
    $removeCredential = (& $ConfirmCredential) -eq 'Yes'
    Invoke-SwsdDeployment {
        if (-not $LauncherDirectory) { $LauncherDirectory = Get-SwsdLauncherInstallDirectory }
        if ([IO.Path]::GetFileName($script:SwsdHome) -ne 'swsd-mcp' -or [IO.Path]::GetFileName($LauncherDirectory) -ne 'SWSD Setup') {
            throw 'SWSD setup could not verify its installation folders.'
        }
        foreach ($directory in @($script:SwsdHome, $LauncherDirectory, $ShortcutDirectory)) { Assert-SwsdSafePath $directory }
        $launcher = Join-Path $LauncherDirectory 'SwsdSetup.exe'
        $records = @(Get-SwsdPackageRecords $LauncherDirectory)
        $packageScripts = @(foreach ($record in $records) { Get-SwsdRecordedSetupScripts $record })
        $trees = @('runtime', 'client')
        $files = $records
        if ($removeSettings) {
            $trees += 'profiles'
            $files += Join-Path $script:SwsdHome 'settings.json'
        }
        $trees = @(foreach ($name in $trees) {
            $path = Join-Path $script:SwsdHome $name
            Assert-SwsdOwnedTree $script:SwsdHome $path
            if ([IO.Directory]::Exists($path)) { $path }
        })
        $files += foreach ($name in @('SwsdSetup.exe', 'setup-home.txt', 'launcher.sha256')) {
            Join-Path $LauncherDirectory $name
        }
        foreach ($path in $files) { Assert-SwsdSafePath $path }
        $shell = New-Object -ComObject WScript.Shell
        $shortcuts = @(foreach ($name in @('SWSD Setup.lnk', 'SolarWinds Service Desk Setup.lnk')) {
            $path = Join-Path $ShortcutDirectory $name
            Assert-SwsdSafePath $path
            if (-not [IO.File]::Exists($path)) { continue }
            $link = $shell.CreateShortcut($path)
            $packageOwned = $name -eq 'SWSD Setup.lnk' -and $link.TargetPath -eq (Get-SwsdPowerShellPath) -and $packageScripts.Where({
                $link.Arguments -ceq ('-NoProfile -STA -WindowStyle Hidden -File "' + $_ + '"')
            }).Count
            if ((Test-SwsdOwnedShortcut $link $launcher -LegacyName:($name -eq 'SolarWinds Service Desk Setup.lnk')) -or
                $packageOwned) { $path }
        })

        Move-SwsdWorkingDirectory
        # Keep the shortcut until the data removal succeeds so a failed uninstall can be retried.
        foreach ($path in $trees) { Remove-Item -LiteralPath $path -Recurse -Force }
        if ($removeCredential) { [SwsdDesktop.Credentials]::Remove($script:SwsdCredentialTarget) }
        foreach ($path in $shortcuts + $files) {
            if ([IO.File]::Exists($path)) { [IO.File]::Delete($path) }
        }
        # Only the files above are required. Leave the folder if it is in use, nonempty, or protected.
        try { [IO.Directory]::Delete($LauncherDirectory) }
        catch [IO.IOException], [UnauthorizedAccessException] {}
        return $true
    }
}
