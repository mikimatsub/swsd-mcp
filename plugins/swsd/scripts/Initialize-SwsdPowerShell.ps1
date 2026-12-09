# PowerShell 7 module paths can shadow the Windows PowerShell modules in a fresh runspace.
# https://learn.microsoft.com/powershell/module/microsoft.powershell.core/about/about_psmodulepath?view=powershell-5.1
if ($PSVersionTable.PSEdition -eq 'Desktop' -and $PSVersionTable.PSVersion.Major -eq 5 -and
    $PSVersionTable.PSVersion.Minor -eq 1 -and $env:PSModulePath -match '[/\\]PowerShell[/\\](?:7(?:-preview)?|Modules)(?:[/\\;]|$)') {
    $env:PSModulePath = @(
        foreach ($folder in @('MyDocuments', 'ProgramFiles')) {
            $path = [Environment]::GetFolderPath($folder, 'DoNotVerify')
            if ($path) { [IO.Path]::Combine($path, 'WindowsPowerShell\Modules') }
        }
        [IO.Path]::Combine($PSHOME, 'Modules')
    ) -join [IO.Path]::PathSeparator
}
