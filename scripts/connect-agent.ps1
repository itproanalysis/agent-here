param([Parameter(Mandatory=$true)][ValidateSet('research','execution')][string]$Profile,[switch]$Issue)
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne 'Win32NT') { throw 'Windows DPAPI required' }
$dir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'AgentHere'
$file = Join-Path $dir ("agent-here-kxrfk6o." + $Profile + ".xml")
$url = 'https://agent-here-494756259429.asia-northeast3.run.app'
if ($Issue) {
    $prior = Test-Path -LiteralPath $file
    $admin = [System.Net.NetworkCredential]::new('', (Import-Clixml -LiteralPath (Join-Path $dir 'agent-here-kxrfk6o.admin.xml'))).Password
    $headers = @{ Authorization = "Bearer $admin" }
    if ($prior) {
        $old = Import-Clixml -LiteralPath $file
        $keys = Invoke-RestMethod "$url/v1/keys" -Headers $headers -MaximumRedirection 0
        if ($keys | Where-Object { $_.id -eq $old.id -and !$_.revoked -and $_.expires -gt [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }) {
            throw 'This profile is active. Revoke its key in Agent Here before issuing another.'
        }
    }
    $body = @{label="MCP $Profile";days=30} | ConvertTo-Json -Compress
    $issued = Invoke-RestMethod "$url/v1/keys" -Headers $headers -Method Post -Body $body -ContentType 'application/json' -MaximumRedirection 0
    try {
        $record = [PSCustomObject]@{id=$issued.id;expires=$issued.expires;secret=(ConvertTo-SecureString -AsPlainText -Force -String $issued.key)}
        $record | Export-Clixml -LiteralPath $file -NoClobber:(!$prior)
    } catch {
        Invoke-RestMethod "$url/v1/revoke" -Headers $headers -Method Post -Body (@{id=$issued.id}|ConvertTo-Json -Compress) -ContentType 'application/json' -MaximumRedirection 0 | Out-Null
        throw 'Failed to store key. Issued key revoked.'
    }
    Write-Output ("Agent Here " + $Profile + " valid until " + [DateTimeOffset]::FromUnixTimeMilliseconds($issued.expires).ToString('u'))
    exit 0
}
throw 'Run with -Issue to provision a key. Use mcp-windows.js to start MCP.'
