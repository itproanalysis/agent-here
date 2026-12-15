import { execFileSync } from 'node:child_process';
const profile = process.argv[2];
if (process.platform !== 'win32' || !['research', 'execution'].includes(profile))
  throw Error('Select a Windows profile');
const readSecret = [
  "$ErrorActionPreference='Stop'",
  "$dir=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'AgentHere'",
  "$item=Import-Clixml -LiteralPath (Join-Path $dir 'agent-here-kxrfk6o." + profile + ".xml')",
  "if($item.expires -le [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()){throw 'Expired'}",
  "[Console]::Write([System.Net.NetworkCredential]::new('', $item.secret).Password)",
].join('\n');
let secret;
try {
  secret = execFileSync(
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', readSecret],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 10000 },
  );
} catch {
  throw Error('No valid Agent Here key for this Windows profile. Check the local key or renew it.');
}
if (!/^[a-zA-Z0-9_-]{43}$/.test(secret)) throw Error('Unexpected key format');
process.env.AGENT_HERE_URL = 'https://agent-here-494756259429.asia-northeast3.run.app';
process.env.AGENT_HERE_KEY = secret;
delete process.env.AGENT_HERE_SITE_TOKEN;
await import('../src/mcp.js');
delete process.env.AGENT_HERE_KEY;
secret = undefined;
