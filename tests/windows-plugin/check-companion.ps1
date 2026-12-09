$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '../../plugins/swsd/scripts/Common.ps1')
$script:SwsdHome=Join-Path ([IO.Path]::GetTempPath()) ('swsd-companion-test-'+[guid]::NewGuid().ToString('N'))
# Use the same persisted IDs as the Appearance picker, including named light/dark palettes.
try {
    foreach ($id in $script:SwsdThemes.Keys) {
        Save-SwsdSettings -BaseUrl 'https://api.samanage.com' -Profile agent -Theme $id
        if ((Get-SwsdSettings).theme -cne $id) {throw "Theme did not round-trip: $id"}
        Save-SwsdProfile knowledge
        Save-SwsdSettings -BaseUrl 'https://apieu.samanage.com' -Profile knowledge
        if ((Get-SwsdSettings).theme -cne $id) {throw "Profile/account save discarded theme: $id"}
    }
    Save-SwsdSettings -BaseUrl 'https://api.samanage.com' -Profile agent -Theme unknown-theme
    if ((Get-SwsdSettings).theme -ne 'system') {throw 'Unknown theme saves must fall back to Match Windows.'}
    $path=Join-Path $script:SwsdHome 'settings.json'
    $value=Get-Content $path -Raw -Encoding UTF8 | ConvertFrom-Json
    $value.theme='future-theme'; $value | ConvertTo-Json | Set-Content $path -Encoding UTF8
    if ((Get-SwsdSettings).theme -ne 'system') {throw 'Unknown stored themes must fall back to Match Windows.'}
    $value.PSObject.Properties.Remove('theme'); $value | ConvertTo-Json | Set-Content $path -Encoding UTF8
    if ((Get-SwsdSettings).theme -ne 'system') {throw 'Older settings must default to Match Windows.'}

    $notesPath=Join-Path $script:SwsdHome 'CHANGELOG.md'
    @'
## [Unreleased]
### Added

## [3.6.0] - 2026-12-07
### Added
### Fixed
- Keep a published entry <!-- swsd-setup -->
  and its continuation.

**Other improvements**

- Keep this heading with its own entry. <!-- swsd-setup -->

**Internal**

- Keep internal test details in the full changelog.
### Security

## [3.5.1] - 2026-12-06
'@ | Set-Content -LiteralPath $notesPath -Encoding UTF8
    $notes=(Get-SwsdReleaseNotes -AssetRoot $script:SwsdHome | ForEach-Object {"$($_.kind)=$($_.text)"}) -join '|'
    $display = (Get-SwsdReleaseNotes -AssetRoot $script:SwsdHome -ForDisplay | ForEach-Object {"$($_.kind)=$($_.text)"}) -join '|'
    $expected = 'version=3.6.0 - 2026-12-07|section=Fixed|item=Keep a published entry and its continuation.|subheading=Other improvements|item=Keep this heading with its own entry.'
    if ($display -cne $expected -or $notes -cne ($expected + '|subheading=Internal|item=Keep internal test details in the full changelog.')) {
        throw 'Only populated release headings and their correctly grouped items should be returned.'
    }
} finally {
    if (Test-Path -LiteralPath $script:SwsdHome) {
        foreach ($name in @('settings.json','CHANGELOG.md')) {
            $path=Join-Path $script:SwsdHome $name
            if (Test-Path -LiteralPath $path) {Remove-Item -LiteralPath $path -Force}
        }
        Remove-Item -LiteralPath $script:SwsdHome
    }
}
Write-Output 'PASS: all 25 Appearance IDs persist across profile/account saves; older and unknown themes use Match Windows.'
# Explicit parameters make URL generation a pure operation; no credential access.
$badValues=@('synthetic-secret','person@example.test','tenant-name','https://user:password@host.test','C:\Users\person\profiles\daily.json','SWSD_TOKEN=sentinel','1.2.3&token=sentinel')
foreach ($value in $badValues) {
    foreach ($kind in @('bug','feature')) {
        $url=New-SwsdIssueUrl -Kind $kind -AppVersion $value -ServerVersion $value -WindowsVersion $value -Profile $value
        $decoded=[Uri]::UnescapeDataString($url)
        foreach ($forbidden in @($badValues)+@('token=','tenant','@','C:\','SWSD_TOKEN','password','profileFile')) {
            if ($decoded.Contains($forbidden)) {throw 'Issue prefill contains sensitive input.'}
        }
        if ($url -notlike '*profile=custom') {throw 'Custom profile must use the literal custom.'}
        $uri=[Uri]$url
        if ($uri.Scheme -ne 'https' -or $uri.Host -ne 'github.com' -or $uri.AbsolutePath -ne '/mikimatsub/swsd-mcp/issues/new') {throw 'Unexpected issue destination.'}
    }
}
foreach ($profile in @('triage','agent','knowledge','operations','full','custom')) {
    $url=New-SwsdIssueUrl -Kind bug -AppVersion '3.1.0' -ServerVersion '3.2.0' -WindowsVersion '10.0.26100.0' -Profile $profile
    $expected=if ($profile -eq 'full') {'operations'} else {$profile}
    if ($url -notlike "*template=bug_report.yml&app_version=3.1.0&server_version=3.2.0&windows_version=10.0.26100.0&profile=$expected&version=3.2.0") {throw 'Issue prefill fields changed.'}
}
if ((New-SwsdIssueUrl -Kind feature -AppVersion '3.1.0' -ServerVersion '3.2.0' -WindowsVersion '10.0.26100' -Profile custom) -notlike '*template=feature_request.yml*') {throw 'Wrong feature template.'}
foreach ($name in @('Manage-Swsd.ps1','Common.ps1')) {
    $source=Get-Content (Join-Path $PSScriptRoot "../../plugins/swsd/scripts/$name") -Raw -Encoding UTF8
    if ($source -match ('secu'+'rely')) {throw 'Remove prohibited credential copy.'}
}
$notes=@(Get-SwsdReleaseNotes)
if (-not @($notes | Where-Object {$_.kind -eq 'version' -and $_.text -match '^\d+\.'}).Count -or -not @($notes | Where-Object {$_.kind -eq 'section' -and $_.text -eq 'Added'}).Count) {throw 'Bundled Keep a Changelog rendering failed.'}
if (-not @($notes | Where-Object {$_.text -like 'Windows candidate checks*'}).Count -or
    @(Get-SwsdReleaseNotes -ForDisplay | Where-Object {$_.text -like 'Windows candidate checks*'}).Count) {
    throw 'The full changelog must retain the Windows candidate note, outside the in-app release notes.'
}
$upcoming = (Get-SwsdReleaseNotes -ForDisplay | ForEach-Object { $_.text }) -join "`n"
if ($upcoming -notmatch '(?m)^Removed\r?\nInstall, repair, and uninstall remove the obsolete Start shortcut with the spelled-out SWSD name' -or
    $upcoming -notmatch 'With supported Node\.js and tools already installed, \*\*Repair\*\* is available before you save a JSON Web Token if setup detects' -or
    $upcoming -notmatch 'close \*\*SWSD Setup\*\*, reopen it from the matching installed SWSD plugin, and select \*\*Repair\*\* again') {
    throw 'The release notes must identify the obsolete shortcut, qualify Repair availability, and say to close setup first.'
}
if ((Get-FileHash -LiteralPath (Join-Path $PSScriptRoot '../../CHANGELOG.md')).Hash -ne (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot '../../plugins/swsd/assets/CHANGELOG.md')).Hash) {throw 'Bundled release notes must match CHANGELOG.md byte-for-byte.'}
Write-Output 'PASS: allowlisted issue prefills exclude secrets and paths; credential copy; bundled offline changelog.'
