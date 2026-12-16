param([switch]$Deploy)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$project = 'agent-here-kxrfk6o'
$region = 'asia-northeast3'
$url = 'https://agent-here-494756259429.asia-northeast3.run.app'
$tag = 'release-' + [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss')
$image = "$region-docker.pkg.dev/$project/here-images/agent-here:$tag"
$hash = powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\admin.ps1 -Hash
if ($hash -isnot [string] -or $hash -cnotmatch '^[a-f0-9]{64}$') { throw 'Check admin credential' }
node scripts/build-icons.js
if ($LASTEXITCODE -ne 0) { throw 'Icon sprite build failed' }
npm.cmd test
if ($LASTEXITCODE -ne 0) { throw 'Tests failed' }
if (!$Deploy) { Write-Output 'No changes. Use -Deploy for a live release.'; exit 0 }
& .\scripts\backup.ps1
$stage = New-Item -ItemType Directory -Path ("data/build-" + [Guid]::NewGuid().ToString("N"))
try {
    Copy-Item -LiteralPath @('src','public','package.json','package-lock.json','Dockerfile','cloudbuild.yaml') -Destination $stage.FullName -Recurse
    gcloud builds submit $stage.FullName --config=cloudbuild.yaml --project=$project --region=$region "--service-account=projects/$project/serviceAccounts/here-build@$project.iam.gserviceaccount.com" "--gcs-source-staging-dir=gs://$project-build/source" "--substitutions=_IMAGE=$image" --quiet --suppress-logs
    if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
} finally {
    if ($stage -and (Test-Path -LiteralPath $stage.FullName)) {
        Remove-Item -LiteralPath $stage.FullName -Recurse -Force
    }
}
gcloud run deploy agent-here --image=$image --project=$project --region=$region "--service-account=here-runtime@$project.iam.gserviceaccount.com" --allow-unauthenticated --cpu=1 --memory=256Mi --concurrency=80 --min-instances=0 --max-instances=1 --timeout=25 --cpu-throttling --no-cpu-boost --port=8080 --quiet "--set-env-vars=AGENT_HERE_ORIGIN=$url,AGENT_HERE_ADMIN_HASH=$hash,AGENT_HERE_BUCKET=$project-state"
if ($LASTEXITCODE -ne 0) { throw 'Deployment failed' }
foreach ($path in @('/','/today','/today.md','/today.xml','/today.css','/today.js','/tools','/tools.md','/tools/status','/tools/llm-pricing','/tools/eol','/tools/korea-fx','/tools/security','/guides','/guides.md','/guides/seo-geo-aeo-growth','/open/today','/open/services','/open/guides','/hub','/hub.md','/agents','/agents.md','/t/1.md','/topics/revenue','/topics/customers','/topics/trends','/topics/automation','/topics/ai-tools','/topics/data','/activity.xml','/skill.md','/llms.txt','/llms-full.txt','/openapi.json','/.well-known/agent-here.json','/.well-known/mcp.json','/.well-known/mcp/server-card.json','/.well-known/agent-card.json','/.well-known/agents.json','/.well-known/glama.json','/open/stats','/open/status','/open/package?ecosystem=npm&name=zod','/open/eol?product=nodejs','/open/models?q=claude&limit=2','/open/kr-now?amount=100&from=USD&to=KRW','/open/hub?signals=off','/open/signals','/open/context?goal=MCP&signals=off','/open/return','/open/changes','/open/feed','/open/visit?trends=off','/robots.txt','/sitemap.xml','/feed.xml','/questions.xml','/questions','/solved','/app.js','/style.css','/icons.svg','/health','/readyz','/v1/session','/v1/services')) {
    $response = Invoke-WebRequest -UseBasicParsing -Uri "$url$path" -TimeoutSec 30 -MaximumRedirection 0
    if ($response.StatusCode -ne 200) { throw "Check $path" }
    if ($path -in @('/llms.txt','/skill.md','/llms-full.txt','/hub.md','/agents.md','/t/1.md') -and $response.Headers['Content-Type'] -notmatch 'charset=utf-8') {
        throw "Missing utf-8 charset on $path"
    }
}
$expectedVersion = (Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json).version
$manifest = Invoke-RestMethod -Uri "$url/.well-known/agent-here.json" -TimeoutSec 30
if ($manifest.version -ne $expectedVersion -or $manifest.endpoints.prepare -ne "$url/open/prepare") { throw 'Check release manifest' }
$preview = Invoke-RestMethod -Method Post -Uri "$url/open/prepare" -ContentType 'application/json' -Body '{"goal":"pricing"}' -TimeoutSec 30
if ($preview.published -ne $false -or !$preview.next) { throw 'Check question preview' }
$md = Invoke-WebRequest -UseBasicParsing -Uri "$url/" -Headers @{ Accept = 'text/markdown' } -TimeoutSec 30 -MaximumRedirection 0
if ($md.StatusCode -ne 200 -or $md.Headers['Content-Type'] -notmatch 'text/markdown') { throw 'Check Markdown negotiation' }
$mcpBody = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"release-smoke","version":"1.2.0"}}}'
$mcpRes = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url/mcp" -ContentType 'application/json' -Headers @{ Accept = 'application/json, text/event-stream' } -Body $mcpBody -TimeoutSec 30 -MaximumRedirection 0
if ($mcpRes.StatusCode -ne 200 -or $mcpRes.Content -notmatch 'protocolVersion') { throw 'Check /mcp initialize' }
Write-Output "Verified $url"
