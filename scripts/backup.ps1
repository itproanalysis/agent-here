$ErrorActionPreference = 'Stop'
$project = 'agent-here-kxrfk6o'
$bucket = "gs://$project-state"
$stamp = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')
foreach ($dbName in @('station','plaza')) {
$object = "$bucket/backups/$dbName-$stamp.sqlite"
$file = Join-Path $env:TEMP ("here-" + [Guid]::NewGuid().ToString("N") + ".sqlite")
gcloud storage cp "$bucket/$dbName.sqlite" $object --project=$project --no-clobber --quiet
if ($LASTEXITCODE -ne 0) { throw 'Backup failed' }
try {
  gcloud storage cp $object $file --project=$project --no-clobber --quiet
  if ($LASTEXITCODE -ne 0) { throw 'Download failed' }
  node --input-type=module -e "import {DatabaseSync} from 'node:sqlite';const db=new DatabaseSync(process.argv[1],{readOnly:true}); const ok=db.prepare('PRAGMA integrity_check').get().integrity_check==='ok' && !db.prepare('PRAGMA foreign_key_check').get() && db.prepare('SELECT count(*) n FROM lounge_state').get().n===1; db.close(); if(!ok)throw Error('Invalid backup');" $file
  if ($LASTEXITCODE -ne 0) { throw 'Verification failed' }
  Write-Output "Verified $object"
} finally {
  if(Test-Path -LiteralPath $file){Remove-Item -LiteralPath $file}
}
}
