# clippy-notify.ps1 <evento> [texto curto]  — avisa o Clippy (Windows) por um named pipe local.
# Exemplo:  .\clippy-notify.ps1 git-commit
param([string]$Event = 'custom', [string]$Text = '')
$Event = ($Event -replace '[^A-Za-z0-9_.-]', '')
if ($Event.Length -gt 40) { $Event = $Event.Substring(0, 40) }
if ($Text.Length -gt 80) { $Text = $Text.Substring(0, 80) }
$pipe = New-Object System.IO.Pipes.NamedPipeClientStream('.', 'clippy-companion', [System.IO.Pipes.PipeDirection]::Out)
try {
    $pipe.Connect(500)
    $w = New-Object System.IO.StreamWriter($pipe)
    $w.WriteLine((@{ t = 'notify'; event = $Event; text = $Text } | ConvertTo-Json -Compress))
    $w.Flush()
} catch { } finally { $pipe.Dispose() }
