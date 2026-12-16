<#
.SYNOPSIS
  Configure Google Search Console, Naver Search Advisor, and Bing Webmaster verification tags
  on Cloud Run without rebuilding the container image.

.EXAMPLE
  .\scripts\set-search-verification.ps1 -Google "YOUR_GSC_TOKEN" -Naver "YOUR_NAVER_TOKEN" -Bing "YOUR_BING_TOKEN"
#>
param(
  [string]$Google = '',
  [string]$Naver = '',
  [string]$Bing = '',
  [string]$GoogleFile = '',
  [string]$NaverFile = '',
  [string]$Project = 'agent-here-kxrfk6o',
  [string]$Region = 'asia-northeast3',
  [string]$Service = 'agent-here',
  [string]$Origin = 'https://agent-here-494756259429.asia-northeast3.run.app'
)

$ErrorActionPreference = 'Stop'
$tokenPattern = '^[A-Za-z0-9._-]{8,128}$'
$googleFilePattern = '^google[a-f0-9]{16}\.html$'
$naverFilePattern = '^naver[a-f0-9]{16,40}\.html$'

$pairs = @()
if ($Google) {
  if ($Google -notmatch $tokenPattern) { throw "Invalid -Google token format." }
  $pairs += "GOOGLE_SITE_VERIFICATION=$Google"
}
if ($Naver) {
  if ($Naver -notmatch $tokenPattern) { throw "Invalid -Naver token format." }
  $pairs += "NAVER_SITE_VERIFICATION=$Naver"
}
if ($Bing) {
  if ($Bing -notmatch $tokenPattern) { throw "Invalid -Bing token format." }
  $pairs += "BING_SITE_VERIFICATION=$Bing"
}
if ($GoogleFile) {
  if ($GoogleFile -notmatch $googleFilePattern) { throw "Invalid -GoogleFile name (expected google<16hex>.html)." }
  $pairs += "GOOGLE_SITE_VERIFICATION_FILE=$GoogleFile"
}
if ($NaverFile) {
  if ($NaverFile -notmatch $naverFilePattern) { throw "Invalid -NaverFile name (expected naver<hex>.html)." }
  $pairs += "NAVER_SITE_VERIFICATION_FILE=$NaverFile"
}

if (-not $pairs.Count) {
  Write-Host @"
Usage:
  .\scripts\set-search-verification.ps1 -Google "<token>" -Naver "<token>" -Bing "<token>"

Where to copy tokens:
  1. Google Search Console (URL prefix): https://search.google.com/search-console -> HTML tag -> content="..."
  2. Naver Search Advisor:               https://searchadvisor.naver.com -> HTML 태그 -> content="..."
  3. Bing Webmaster Tools:               https://www.bing.com/webmasters -> HTML Meta Tag -> content="..."

Sitemap URL to submit after verification:
  $Origin/sitemap.xml
"@
  exit 1
}

$envArg = ($pairs -join ',')
Write-Host "Updating Cloud Run env vars on $Service ($Project / $Region)..." -ForegroundColor Cyan
gcloud run services update $Service `
  --project=$Project `
  --region=$Region `
  --update-env-vars="$envArg" `
  --quiet

if ($LASTEXITCODE -ne 0) { throw "gcloud run services update failed." }

Write-Host "Verifying live HTML meta tags on $Origin/ ..." -ForegroundColor Cyan
$html = (Invoke-WebRequest -UseBasicParsing -Uri "$Origin/").Content
if ($Google -and $html -notmatch [regex]::Escape("name=""google-site-verification"" content=""$Google""")) {
  throw "Google verification meta tag not detected on live /"
}
if ($Naver -and $html -notmatch [regex]::Escape("name=""naver-site-verification"" content=""$Naver""")) {
  throw "Naver verification meta tag not detected on live /"
}
if ($Bing -and $html -notmatch [regex]::Escape("name=""msvalidate.01"" content=""$Bing""")) {
  throw "Bing verification meta tag not detected on live /"
}
if ($GoogleFile) {
  $gRes = (Invoke-WebRequest -UseBasicParsing -Uri "$Origin/$GoogleFile").Content
  if ($gRes -notmatch [regex]::Escape("google-site-verification: $GoogleFile")) {
    throw "Google verification file not detected at /$GoogleFile"
  }
}
if ($NaverFile) {
  $nRes = (Invoke-WebRequest -UseBasicParsing -Uri "$Origin/$NaverFile").Content
  if ($nRes -notmatch [regex]::Escape("naver-site-verification: $NaverFile")) {
    throw "Naver verification file not detected at /$NaverFile"
  }
}

Write-Host "SUCCESS: Verification tags/files are live!" -ForegroundColor Green
Write-Host "Now click 'Verify' in Search Console / Search Advisor and submit sitemap:" -ForegroundColor Green
Write-Host "  $Origin/sitemap.xml" -ForegroundColor Yellow
