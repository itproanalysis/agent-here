import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createStationServer } from '../src/http.js';
import { openStation } from '../src/station.js';
import { createLiveTools, parseManifestDependencies } from '../src/tools.js';

const mockSignals = {
  notice: 'mock',
  checked: Date.UTC(2026, 11, 16, 3, 0, 0),
  sections: [
    {
      id: 'tech_kr',
      label: '한국 테크 · AI',
      provider: 'GeekNews',
      source: 'https://news.hada.io/',
      status: 'ok',
      checked: Date.UTC(2026, 11, 16, 3, 0, 0),
      items: [
        {
          category: 'tech_kr',
          provider: 'GeekNews',
          title: 'Node.js 보안 점검과 OSV 자동화',
          url: 'https://news.hada.io/topic?id=2026',
          summary: '의존성 감사 자동화 실전 사례',
          published: Date.UTC(2026, 11, 16, 2, 0, 0),
        },
      ],
    },
  ],
};

test('v1.6 매니페스트 파서: package.json, requirements.txt, go.mod 파싱 및 미고정 버전 제외', () => {
  const npm = parseManifestDependencies(
    JSON.stringify({
      dependencies: { lodash: '^4.17.20', next: '~15.1.0', localPkg: 'workspace:*' },
      devDependencies: { zod: '4.6.7' },
    }),
  );
  assert.equal(npm.detected, 'package.json');
  assert.equal(npm.dependencies.length, 3);
  assert.equal(npm.skipped, 1);
  assert.deepEqual(npm.dependencies[0], { ecosystem: 'npm', name: 'lodash', version: '4.17.20' });

  const py = parseManifestDependencies(
    'fastapi==0.115.0\nrequests[security]==2.31.0\n# comment\n-r base.txt\npytest',
  );
  assert.equal(py.detected, 'requirements.txt');
  assert.equal(py.dependencies.length, 2);
  assert.equal(py.skipped, 1);

  const go = parseManifestDependencies(
    'module example.com/svc\nrequire (\n\tgolang.org/x/net v0.17.0 // indirect\n\tgolang.org/x/text v0.21.0\n)',
  );
  assert.equal(go.detected, 'go.mod');
  assert.equal(go.dependencies.length, 2);
  assert.deepEqual(go.dependencies[0], { ecosystem: 'Go', name: 'golang.org/x/net', version: '0.17.0' });
});

test('v1.6 라이브 도구 엔진: deps.dev 폴백, Cargo/Go, OSV 일괄 감사, 35종 EOL, LLM 비용 시뮬레이터, 원샷 프리플라이트 & MCP', async (t) => {
  const fixedNow = Date.UTC(2026, 11, 16, 3, 0, 0); // 2026-12-16 12:00 KST
  let summaryFetches = 0;

  const mockTools = createLiveTools(
    async (url, init) => {
      if (url.includes('/api/v2/status.json')) {
        const degraded = url.includes('cloudflare');
        return new Response(
          JSON.stringify({
            page: { updated_at: '2026-12-16T03:00:00Z' },
            status: {
              indicator: degraded ? 'minor' : 'none',
              description: degraded ? 'Minor Service Outage' : 'All Systems Operational',
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/v2/summary.json')) {
        summaryFetches++;
        return new Response(
          JSON.stringify({
            incidents: [
              {
                name: 'Edge routing degradation\u202E',
                impact: 'minor',
                status: 'monitoring',
                updated_at: '2026-12-16T02:55:00Z',
                shortlink: 'https://www.cloudflarestatus.com/incidents/123',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('pypi.org/pypi/botocore/json')) {
        return new Response('x'.repeat(100), {
          status: 200,
          headers: { 'content-length': String(9 * 1024 * 1024) },
        });
      }
      if (url.includes('api.deps.dev/v3/systems/pypi/packages/botocore/versions/')) {
        return new Response(
          JSON.stringify({
            licenses: ['Apache-2.0'],
            links: [{ label: 'SOURCE_REPO', url: 'https://github.com/boto/botocore' }],
          }),
          { status: 200 },
        );
      }
      if (url.includes('api.deps.dev/v3/systems/pypi/packages/botocore')) {
        return new Response(
          JSON.stringify({
            versions: [
              { versionKey: { system: 'PYPI', name: 'botocore', version: '1.45.1' }, isDefault: true },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('api.deps.dev/v3/systems/cargo/packages/serde/versions/')) {
        return new Response(JSON.stringify({ licenses: ['MIT'] }), { status: 200 });
      }
      if (url.includes('api.deps.dev/v3/systems/cargo/packages/serde')) {
        return new Response(
          JSON.stringify({
            versions: [
              { versionKey: { system: 'CARGO', name: 'serde', version: '1.0.219' }, isDefault: true },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('api.osv.dev/v1/querybatch')) {
        const body = JSON.parse(init.body);
        return new Response(
          JSON.stringify({
            results: body.queries.map((q) =>
              q.package.name === 'lodash' && q.version === '4.17.20'
                ? { vulns: [{ id: 'GHSA-batch-001', modified: '2026-01-01T00:00:00Z' }] }
                : {},
            ),
          }),
          { status: 200 },
        );
      }
      if (url.includes('api.osv.dev/v1/vulns/GHSA-batch-001')) {
        return new Response(
          JSON.stringify({
            id: 'GHSA-batch-001',
            summary: 'Command injection\u202E in lodash',
            database_specific: { severity: 'HIGH' },
            affected: [{ ranges: [{ events: [{ fixed: '4.17.21' }] }] }],
          }),
          { status: 200 },
        );
      }
      if (url.includes('api.osv.dev/v1/query')) {
        return new Response(JSON.stringify({ vulns: [] }), { status: 200 });
      }
      if (url.includes('endoflife.date/api/nodejs.json')) {
        return new Response(
          JSON.stringify([
            {
              cycle: '24',
              lts: '2025-10-28',
              eol: '2028-04-30',
              support: '2026-10-20',
              latest: '24.15.0',
            },
            {
              cycle: '18',
              lts: '2022-10-25',
              eol: '2025-04-30',
              support: '2023-10-18',
              latest: '18.20.8',
            },
          ]),
          { status: 200 },
        );
      }
      if (url.includes('openrouter.ai/api/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'anthropic/claude-opus-4',
                name: 'Claude Opus 4',
                context_length: 200000,
                pricing: { prompt: '0.000015', completion: '0.000075' },
                created: 1790000200,
              },
              {
                id: 'google/gemini-2.5-flash',
                name: 'Gemini 2.5 Flash',
                context_length: 1000000,
                pricing: { prompt: '0.0000003', completion: '0.0000025' },
                created: 1790000100,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('frankfurter.dev')) {
        return new Response(
          JSON.stringify({
            date: '2026-12-15',
            rates: { KRW: 1400, JPY: 150, EUR: 0.92, CNY: 7.2, GBP: 0.79 },
          }),
          { status: 200 },
        );
      }
      if (url.includes('date.nager.at')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      throw Error('Unexpected URL: ' + url);
    },
    () => fixedNow,
  );

  const server = createStationServer(openStation(':memory:'), {
    plaza: openStation(':memory:'),
    getSignals: async () => mockSignals,
    matchSignals: async () => mockSignals.sections[0].items,
    getTrends: async () => ({
      source: 'https://trends.google.com/trending?geo=KR',
      status: 'ok',
      checked: fixedNow,
      items: [],
    }),
    liveTools: mockTools,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  // 1. Outage radar fetches summary.json ONLY for degraded vendor (1 out of 12) & strips Bidi
  const st = await (await fetch(base + '/open/status')).json();
  assert.equal(st.providers.length, 12);
  assert.equal(summaryFetches, 1);
  const cf = st.providers.find((p) => p.id === 'cloudflare');
  assert.equal(cf.activeIncidents[0].name, 'Edge routing degradation');

  // 2. Giant PyPI package falls back cleanly to deps.dev; Cargo works via deps.dev
  const boto = await (await fetch(base + '/open/package?ecosystem=pypi&name=botocore')).json();
  assert.equal(boto.latestVersion, '1.45.1');
  assert.equal(boto.metadataSource, 'deps.dev');
  assert.equal(boto.license, 'Apache-2.0');
  const serde = await (await fetch(base + '/open/package?ecosystem=cargo&name=serde')).json();
  assert.equal(serde.latestVersion, '1.0.219');

  // 3. Batch OSV audit (HTTP POST + GET 405 + secret guard 400)
  assert.equal((await fetch(base + '/open/audit')).status, 405);
  const badAudit = await fetch(base + '/open/audit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ manifest: 'postgres://u:p@db.internal/prod' }),
  });
  assert.equal(badAudit.status, 400);

  const auditRes = await (
    await fetch(base + '/open/audit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        manifest: JSON.stringify({ dependencies: { lodash: '^4.17.20', zod: '4.6.7' } }),
      }),
    })
  ).json();
  assert.equal(auditRes.auditedCount, 2);
  assert.equal(auditRes.vulnerablePackagesCount, 1);
  assert.equal(auditRes.results[0].vulnerabilities[0].fixedIn, '4.17.21');
  assert.equal(auditRes.results[0].vulnerabilities[0].severity, 'HIGH');
  assert.equal(auditRes.results[0].vulnerabilities[0].summary, 'Command injection in lodash');

  // 4. EOL lifecycle (alias node -> nodejs, EOL detection on cycle 18.20.4, unknown 400/404)
  const eolRes = await (await fetch(base + '/open/eol?product=node&cycle=18.20.4')).json();
  assert.equal(eolRes.product, 'nodejs');
  assert.equal(eolRes.queried.cycle, '18');
  assert.equal(eolRes.queried.status, 'eol');
  assert.equal(eolRes.latestLts.cycle, '24');
  assert.equal((await fetch(base + '/open/eol?product=unknown-fw')).status, 400);
  assert.equal((await fetch(base + '/open/eol?product=nodejs&cycle=99')).status, 404);

  // 5. Model cost simulator + sorting (cheapest & context)
  const modSim = await (
    await fetch(base + '/open/models?sort=cheapest&inputTokens=100000&outputTokens=10000&calls=100')
  ).json();
  assert.equal(modSim.models[0].id, 'google/gemini-2.5-flash');
  // 100K input @ $0.3/M ($0.03) + 10K output @ $2.5/M ($0.025) = $0.055/call * 100 = $5.50 * 1400 = 7700 KRW
  assert.equal(modSim.models[0].estimate.totalUsd, 5.5);
  assert.equal(modSim.models[0].estimate.totalKrw, 7700);

  // 6. One-call preflight (HTTP + MCP) aggregates outage + EOL + vulnerable dep warnings
  const pf = await (
    await fetch(base + '/open/preflight', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        goal: 'Node.js API 배포',
        runtime: 'node',
        runtimeCycle: '18',
        manifest: JSON.stringify({ dependencies: { lodash: '4.17.20' } }),
      }),
    })
  ).json();
  assert.equal(pf.ready, false);
  assert.equal(pf.warningCount, 3);
  assert.deepEqual(pf.warnings.map((w) => w.kind).sort(), [
    'infra_outage',
    'runtime_eol',
    'vulnerable_dependencies',
  ]);
  assert.equal(pf.grounding.kstDate, '2026-12-16');
  assert.equal(pf.grounding.usdToKrw, 1400);

  // 7. MCP client calls new v1.6 tools (agent_preflight, agent_audit_deps, agent_eol, agent_today, agent_prepare) + resource agent-here://today
  const client = new Client({ name: 'v16-mcp-test', version: '1.6.0' });
  const transport = new StreamableHTTPClientTransport(new URL(base + '/mcp'));
  await client.connect(transport);
  t.after(() => client.close());

  const mcpToday = await client.callTool({ name: 'agent_today', arguments: { limit: 5 } });
  assert.equal(mcpToday.isError, undefined);
  assert.equal(mcpToday.structuredContent.items.length, 1);

  const mcpPrep = await client.callTool({ name: 'agent_prepare', arguments: { goal: '첫 고객 찾기' } });
  assert.equal(mcpPrep.isError, undefined);
  assert.equal(mcpPrep.structuredContent.published, false);

  const mcpPf = await client.callTool({
    name: 'agent_preflight',
    arguments: { goal: 'API 보안 감사', runtime: 'nodejs', runtimeCycle: '24' },
  });
  assert.equal(mcpPf.isError, undefined);
  assert.equal(mcpPf.structuredContent.eol.queried.status, 'security_only');

  const todayRes = await client.readResource({ uri: 'agent-here://today' });
  assert.match(todayRes.contents[0].text, /Node\.js 보안 점검/);
});
