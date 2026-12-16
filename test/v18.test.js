import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { XMLValidator } from 'fast-xml-parser';
import { createStationServer } from '../src/http.js';
import { openStation } from '../src/station.js';
import { createLiveTools } from '../src/tools.js';
import { parseAwsWhatsNew } from '../src/signals.js';
import { playbooks, trustedSources } from '../src/knowledge.js';
import { services as builtInServices } from '../src/catalog.js';

test('v1.8 정보 풀 확장(12 플레이북·24 검증 서비스·AWS 시그널) 및 SEO/GEO/AEO SSR+Markdown 랜딩 페이지 검증', async (t) => {
  const fixedNow = Date.UTC(2026, 11, 16, 9, 0, 0);

  // 1. Expanded information pool invariants
  assert.equal(playbooks.length, 12);
  assert.equal(builtInServices.length, 24);
  assert.ok(trustedSources.reduce((n, g) => n + g.items.length, 0) >= 24);
  for (const pb of playbooks) {
    assert.ok(pb.tldr && pb.tldr.length > 20, 'Missing AEO TL;DR on ' + pb.id);
    assert.ok(pb.faqs?.length >= 1, 'Missing FAQ on ' + pb.id);
  }

  // 2. AWS What's New RSS parser
  const awsXml = `<?xml version="1.0"?><rss><channel><item><title>AWS Lambda supports Node.js 24 &amp; MCP</title><link>https://aws.amazon.com/about-aws/whats-new/2026/12/lambda-node24/</link><pubDate>${new Date(fixedNow - 3600000).toUTCString()}</pubDate><description>&lt;p&gt;Run Node 24 serverless functions.&lt;/p&gt;</description></item></channel></rss>`;
  const awsItems = parseAwsWhatsNew(awsXml, fixedNow);
  assert.equal(awsItems.length, 1);
  assert.equal(awsItems[0].category, 'cloud_releases');
  assert.equal(awsItems[0].title, 'AWS Lambda supports Node.js 24 & MCP');

  const mockTools = createLiveTools(
    async (url) => {
      if (url.includes('/api/v2/status.json')) {
        return new Response(
          JSON.stringify({
            page: { updated_at: '2026-12-16T09:00:00Z' },
            status: { indicator: 'none', description: 'All Systems Operational' },
          }),
          { status: 200 },
        );
      }
      if (url.includes('openrouter.ai/api/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'anthropic/claude-sonnet-4.5',
                name: 'Claude Sonnet 4.5',
                context_length: 200000,
                pricing: { prompt: '0.000003', completion: '0.000015' },
                created: 1790000200,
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
        return new Response(
          JSON.stringify([{ date: '2026-12-25', localName: '기독탄신일', name: 'Christmas Day' }]),
          { status: 200 },
        );
      }
      if (url.includes('endoflife.date/api/')) {
        return new Response(
          JSON.stringify([{ cycle: '24', lts: '2025-10-28', eol: '2028-04-30', latest: '24.15.0' }]),
          { status: 200 },
        );
      }
      throw Error('Unexpected fetch: ' + url);
    },
    () => fixedNow,
  );

  const server = createStationServer(openStation(':memory:'), {
    plaza: openStation(':memory:'),
    liveTools: mockTools,
    getSignals: async () => ({ checked: fixedNow, sections: [] }),
    matchSignals: async () => [],
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  // 3. All dedicated SSR SEO/GEO/AEO /tools/* and /guides/* pages return 200 + JSON-LD + Cache-Control + Markdown
  for (const path of [
    '/tools',
    '/tools/status',
    '/tools/llm-pricing',
    '/tools/eol',
    '/tools/korea-fx',
    '/tools/security',
    '/guides',
    '/guides/seo-geo-aeo-growth',
    '/guides/dependency-supply-chain-security',
    '/guides/llm-cost-routing',
    '/guides/cloud-cost-finops',
  ]) {
    const htmlRes = await fetch(base + path);
    assert.equal(htmlRes.status, 200, path);
    assert.match(htmlRes.headers.get('cache-control') || '', /public, max-age=120/);
    const html = await htmlRes.text();
    assert.match(html, /application\/ld\+json/);
    assert.match(html, /name="robots" content="index, follow/);
    assert.match(html, /rel="canonical"/);

    // Content negotiation (Accept: text/markdown) and explicit .md URL
    const mdNeg = await fetch(base + path, { headers: { accept: 'text/markdown' } });
    assert.equal(mdNeg.status, 200, path + ' (Accept md)');
    assert.match(mdNeg.headers.get('content-type') || '', /text\/markdown/);
    const mdUrl = await fetch(base + path + '.md');
    assert.equal(mdUrl.status, 200, path + '.md');
    assert.match(await mdUrl.text(), /^# /);
  }

  // 4. Homepage @graph JSON-LD contains WebSite, Organization, SoftwareApplication, FAQPage
  const homeHtml = await (await fetch(base + '/')).text();
  assert.match(homeHtml, /"SoftwareApplication"/);
  assert.match(homeHtml, /"FAQPage"/);

  // 5. /sitemap.xml is valid XML and includes all /tools/* and /guides/* URLs
  const sitemapXml = await (await fetch(base + '/sitemap.xml')).text();
  assert.equal(XMLValidator.validate(sitemapXml), true);
  assert.match(sitemapXml, /\/tools\/llm-pricing<\/loc>/);
  assert.match(sitemapXml, /\/guides\/seo-geo-aeo-growth<\/loc>/);
  assert.match(sitemapXml, /\/guides\/cloud-cost-finops<\/loc>/);

  // 6. GET /open/guides & MCP agent_guides search work instantaneously without external calls
  const guidesRes = await fetch(base + '/open/guides?q=GEO');
  assert.equal(guidesRes.status, 200);
  assert.match(guidesRes.headers.get('cache-control') || '', /public, max-age=30/);
  const guides = await guidesRes.json();
  assert.equal(guides.guides[0].id, 'seo-geo-aeo-growth');

  const mcpGuide = await (
    await fetch(base + '/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'agent_guides', arguments: { id: 'cloud-cost-finops' } },
      }),
    })
  ).json();
  assert.equal(mcpGuide.result.structuredContent.guides[0].id, 'cloud-cost-finops');
});
