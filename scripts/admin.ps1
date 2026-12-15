param([switch]$Init,[switch]$Hash,[switch]$Copy)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Windows DPAPI required.' }
$dir = Join-Path $env:LOCALAPPDATA 'AgentHere'
$file = Join-Path $dir 'agent-here-kxrfk6o.admin.xml'
if ($Init -and !(Test-Path -LiteralPath $file)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $value = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
    ConvertTo-SecureString -AsPlainText -Force -String $value | Export-Clixml -LiteralPath $file -NoClobber
    $value = $null
    [Array]::Clear($bytes,0,$bytes.Length)
}
if (!(Test-Path -LiteralPath $file)) { throw 'Missing Agent Here administrator key on this account.' }
$key = [System.Net.NetworkCredential]::new('', (Import-Clixml -LiteralPath $file)).Password
if ($key -cnotmatch '^[A-Za-z0-9_-]{43}$') { throw 'Invalid admin key.' }
if ($Hash) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($key))).Replace('-','').ToLowerInvariant() }
    finally { $sha.Dispose() }
}
if ($Copy) {
    Set-Clipboard -Value $key
    Write-Output 'Agent Here admin key copied. Paste it in the login dialog, then clear your clipboard.'
}
$key = $null
