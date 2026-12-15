# Clippy reage aos seus commits (PowerShell). Adicione ao seu $PROFILE:
#   . "C:\caminho\para\clippy-git.ps1"
# Ajuste $ClippyNotify para onde está o clippy-notify.ps1.
$ClippyNotify = Join-Path $PSScriptRoot 'clippy-notify.ps1'
function git {
    & git.exe @args
    $r = $LASTEXITCODE
    if ($r -eq 0 -and $args.Count -gt 0 -and $args[0] -eq 'commit' -and (Test-Path $ClippyNotify)) {
        Start-Job -ScriptBlock { param($p) & $p git-commit } -ArgumentList $ClippyNotify | Out-Null
    }
    $global:LASTEXITCODE = $r
}
