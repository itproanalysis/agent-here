import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createStationServer } from '../src/http.js';
import { openStation } from '../src/station.js';
import { createLiveTools } from '../src/tools.js';
import { createSignals } from '../src/signals.js';
import { createTelemetry } from '../src/telemetry.js';

test('v1.7 글로벌 디스커버리(.well-known/*), /mcp CORS·Accept 호환성, SWR 캐싱, auditCache 및 무-PII 텔레메트리', async (t) => {
  let clock = Date.UTC(2026, 11, 16, 9, 0, 0);
  let auditFetches = 0;
  let statusFetches = 0;

  const mockTools = createLiveTools(
    async (url) => {
      if (url.includes('/api/v2/status.json')) {
        statusFetches++;
        return new Response(
          JSON.stringify({
            page: { updated_at: new Date(clock).toISOString() },
            status: { indicator: 'none', description: 'All Systems Operational' },
          }),
          { status: 200 },
        );
      }
      if (url.includes('api.osv.dev/v1/querybatch')) {
        auditFetches++;
        return new Response(JSON.stringify({ results: [{}] }), { status: 200 });
      }
      if (url.includes('endoflife.date/api/nodejs.json')) {
        return new Response(
          JSON.stringify([{ cycle: '24', lts: '2025-10-28', eol: '2028-04-30', latest: '24.15.0' }]),
          { status: 200 },
        );
      }
      throw Error('Unexpected fetch: ' + url);
    },
    () => clock,
  );

  // Test signals SWR: expired cache (<2h) serves cached immediately while refreshing in background
  let sigCalls = 0;
  const sig = createSignals(
    async () => {
      sigCalls++;
      return new Response(
        JSON.stringify({
          hits: [
            {
              title: 'SWR story #' + sigCalls,
              url: 'https://example.org/swr-' + sigCalls,
              objectID: String(sigCalls),
              points: 100,
              num_comments: 10,
              created_at_i: Math.floor(clock / 1000),
            },
          ],
        }),
        { status: 200 },
      );
    },
    () => clock,
    async () => ({
      source: 'https://trends.google.com/trending?geo=KR',
      status: 'ok',
      checked: clock,
      items: [],
    }),
  );
  const firstSig = await sig.getSignals({ category: 'global_ai', includeTrends: false });
  assert.equal(firstSig.sections[0].items[0].title, 'SWR story #1');
  assert.equal(sigCalls, 1);
  // Advance past 15-min retryAt (within 2h SWR window) -> immediate cached return + background refresh
  clock += 20 * 60 * 1000;
  const swrSig = await sig.getSignals({ category: 'global_ai', includeTrends: false });
  assert.equal(swrSig.sections[0].status, 'cached');
  assert.equal(swrSig.sections[0].items[0].title, 'SWR story #1');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sigCalls, 2);
  const refreshedSig = await sig.getSignals({ category: 'global_ai', includeTrends: false });
  assert.equal(refreshedSig.sections[0].status, 'ok');
  assert.equal(refreshedSig.sections[0].items[0].title, 'SWR story #2');

  const telemetry = createTelemetry({ emitLogs: false, clock: () => clock });
  const server = createStationServer(openStation(':memory:'), {
    plaza: openStation(':memory:'),
    liveTools: mockTools,
    telemetry,
    getSignals: sig.getSignals,
    matchSignals: sig.matchSignals,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  // 1. All 9 global discovery routes return 200 with CORS & public Cache-Control
  for (const path of [
    '/.well-known/agent-card.json',
    '/.well-known/agent.json',
    '/.well-known/mcp/server-card.json',
    '/.well-known/mcp',
    '/mcp/server-card',
    '/.well-known/agents.json',
    '/.well-known/glama.json',
    '/.well-known/mcp.json',
    '/.well-known/agent-here.json',
  ]) {
    const r = await fetch(base + path, { headers: { origin: 'https://glama.ai' } });
    assert.equal(r.status, 200, 'Expected 200 on ' + path);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.match(r.headers.get('cache-control') || '', /max-age=300/);
    const body = await r.json();
    assert.ok(body && typeof body === 'object');
  }
  const glama = await (await fetch(base + '/.well-known/glama.json')).json();
  assert.deepEqual(glama.maintainers, ['itproanalysis']);
  const a2a = await (await fetch(base + '/.well-known/agent-card.json')).json();
  assert.ok(a2a.skills.length >= 6);
  const sc = await (await fetch(base + '/.well-known/mcp/server-card.json')).json();
  assert.equal(sc.tools.length, 19);
  assert.equal(sc.transport.cors, true);

  // 2. /mcp Accept normalization (no 406 on Accept: application/json, */*, or omitted) + CORS preflight
  const opt = await fetch(base + '/mcp', {
    method: 'OPTIONS',
    headers: { origin: 'https://inspector.modelcontextprotocol.io' },
  });
  assert.equal(opt.status, 204);
  assert.equal(opt.headers.get('access-control-allow-origin'), '*');

  for (const accept of [undefined, '*/*', 'application/json']) {
    const r = await fetch(base + '/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://inspector.modelcontextprotocol.io',
        ...(accept ? { accept } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'agent_eol', arguments: { product: 'nodejs' } },
      }),
    });
    assert.equal(r.status, 200, 'Expected 200 for Accept=' + accept);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    const data = await r.json();
    assert.ok(data.result?.structuredContent?.product === 'nodejs');
  }
  // Explicitly incompatible Accept (text/html only) still returns 406
  const htmlAccept = await fetch(base + '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/html' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(htmlAccept.status, 406);

  // 3. auditCache hits on repeated identical manifest & status SWR works + Cache-Control header
  const auditBody = JSON.stringify({ manifest: JSON.stringify({ dependencies: { zod: '4.6.7' } }) });
  await fetch(base + '/open/audit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: auditBody,
  });
  await fetch(base + '/open/audit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: auditBody,
  });
  assert.equal(auditFetches, 1);

  const st1 = await fetch(base + '/open/status');
  assert.equal(st1.status, 200);
  assert.match(st1.headers.get('cache-control') || '', /public, max-age=30/);
  assert.equal(statusFetches, 12);
  clock += 3 * 60 * 1000; // past 2-min fresh window, inside 20-min SWR window
  const st2 = await fetch(base + '/open/status');
  assert.equal(st2.status, 200);

  // 4. GET /open/stats exposes zero-PII aggregate MCP & OpenAPI telemetry
  const statsRes = await fetch(base + '/open/stats');
  assert.equal(statsRes.status, 200);
  assert.match(statsRes.headers.get('cache-control') || '', /public, max-age=30/);
  const stats = await statsRes.json();
  assert.equal(stats.version, '1.7.0');
  assert.equal(stats.mcp.tools.agent_eol.calls, 3);
  assert.ok(stats.openApi.audit.calls >= 2);
  assert.ok(stats.discovery['/.well-known/glama.json'].calls >= 2);
});
