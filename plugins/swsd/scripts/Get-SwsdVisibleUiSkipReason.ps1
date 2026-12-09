# Used by the standalone checks, the candidate runner, and direct fixture launches.
$ErrorActionPreference = 'Stop'
if ($env:CI -cne 'true' -and -not $env:GITHUB_ACTIONS -and $env:SWSD_ALLOW_VISIBLE_UI_TESTS -ne '1') {
    Write-Output 'SKIPPED: this check opens real windows on the desktop. Set SWSD_ALLOW_VISIBLE_UI_TESTS=1 to run it deliberately.'
}
