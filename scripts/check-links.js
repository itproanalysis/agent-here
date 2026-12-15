import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { services } from '../src/catalog.js';

async function checkMcp(service) {
  const client = new Client({ name: 'agent-here-check', version: '0.1.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(service.mcp)), { timeout: 10000 });
    const names = (await client.listTools(undefined, { timeout: 10000 })).tools.map((t) => t.name);
    const missing = service.tools.filter((name) => !names.includes(name));
    if (missing.length) throw Error('Missing tools: ' + missing.join(', '));
    console.log(service.id, 'MCP', service.tools.length, 'tools verified');
  } finally {
    await client.close();
  }
}
async function checkWeb(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  await res.body?.cancel();
  console.log(url, res.status);
  if (!res.ok) throw Error('HTTP ' + res.status);
}
const checks = [
  ...services.map((s) => [s.id, checkWeb(s.url)]),
  ['abis-planner', checkWeb('https://abis.now/planner')],
  ...services.filter((s) => s.mcp).map((s) => [s.id, checkMcp(s)]),
];
await Promise.all(
  checks.map(async ([id, promise]) => {
    try {
      await promise;
    } catch (err) {
      process.exitCode = 1;
      console.error(id, err.message, err.cause?.message ?? '');
    }
  }),
);
