import test from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { gunzipSync, brotliDecompressSync } from 'node:zlib';
import { XMLValidator } from 'fast-xml-parser';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { fileURLToPath } from 'node:url';
import { createStationServer } from '../src/http.js';
import { openStation } from '../src/station.js';
import { cloudDatabase } from '../src/cloud.js';
import { createLimit, digest } from '../src/access.js';
import { decodeEntities, parseTrends } from '../src/trends.js';
import {
  createSignals,
  parseGeekNews,
  parseHackerNews,
  parseGitHubChangelog,
  parseHuggingFace,
} from '../src/signals.js';
import { createLiveTools } from '../src/tools.js';
import { lookupHotel } from '../src/hotel.js';
import { metrics } from '../src/metrics.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function send(port, method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: { host: 'station.test', ...headers },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          resolve({
            status: res.statusCode,
            headers: res.headers,
            buffer,
            text: () => buffer.toString('utf8'),
            json: () => JSON.parse(buffer.toString('utf8')),
          });
        });
      },
    );
    req.on('error', reject);
    req.end(body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined);
  });
}

const mockSignals = {
  notice: 'mock',
  checked: Date.now(),
  sections: [
    {
      id: 'tech_kr',
      label: '한국 테크 · AI',
      provider: 'GeekNews',
      source: 'https://news.hada.io/',
      status: 'ok',
      checked: Date.now(),
      items: [
        {
          category: 'tech_kr',
          provider: 'GeekNews',
          title: 'MCP 에이전트 자동화 사례 정리',
          url: 'https://news.hada.io/topic?id=1',
          summary: '실제 반복 업무를 자동화한 기록',
          published: Date.now(),
        },
      ],
    },
  ],
};

test('HTML/XML 엔티티 디코딩과 멀티 소스 시그널 파서·캐시·매칭', async () => {
  assert.equal(
    decodeEntities('McDonald&#39;s &amp; &quot;AI&quot; &#x27;OK&#x27;'),
    "McDonald's & \"AI\" 'OK'",
  );
  const now = Date.UTC(2026, 11, 15, 12, 0, 0);
  const trendsXml = `<?xml version="1.0"?><rss><channel><item><title>McDonald&#39;s &amp; Coffee</title><pubDate>${new Date(now - 3600000).toUTCString()}</pubDate></item></channel></rss>`;
  assert.equal(parseTrends(trendsXml, now)[0].term, "McDonald's & Coffee");

  const gnXml = `<?xml version="1.0"?><feed><entry><title>AI 에이전트 &amp; MCP</title><id>https://news.hada.io/topic?id=99</id><published>${new Date(now - 1000).toISOString()}</published><content type="html">&lt;ul&gt;&lt;li&gt;첫째&lt;/li&gt;&lt;li&gt;둘째&lt;/li&gt;&lt;/ul&gt;</content></entry><entry><title>Insecure</title><id>http://evil.example/x</id><published>${new Date(now - 1000).toISOString()}</published></entry></feed>`;
  const gn = parseGeekNews(gnXml, now);
  assert.equal(gn.length, 1);
  assert.equal(gn[0].title, 'AI 에이전트 & MCP');
  assert.match(gn[0].summary, /첫째/);

  const hn = parseHackerNews(
    {
      hits: [
        {
          title: 'DeepSeek &amp; Agents',
          url: 'https://example.com/ai',
          objectID: '12345',
          points: 500,
          num_comments: 120,
          created_at_i: Math.floor(now / 1000),
        },
        {
          title: 'Ask HN without URL',
          url: null,
          objectID: '67890',
          points: 50,
          num_comments: 10,
          created_at_i: Math.floor(now / 1000),
        },
      ],
    },
    now,
  );
  assert.equal(hn.length, 2);
  assert.equal(hn[0].title, 'DeepSeek & Agents');
  assert.equal(hn[1].url, 'https://news.ycombinator.com/item?id=67890');

  const ghXml = `<?xml version="1.0"?><rss><channel><item><title>npm 2FA update</title><link>https://github.blog/changelog/npm-2fa</link><pubDate>${new Date(now - 1000).toUTCString()}</pubDate><category>Security</category></item></channel></rss>`;
  const gh = parseGitHubChangelog(ghXml, now);
  assert.equal(gh.length, 1);
  assert.equal(gh[0].tags[0], 'Security');

  const hfXml = `<?xml version="1.0"?><rss><channel><item><title>Open Weights Agent Eval &amp; MCP</title><link>https://huggingface.co/blog/open-agent-eval</link><pubDate>${new Date(now - 1000).toUTCString()}</pubDate><description>Benchmarking open models for MCP tool use</description></item></channel></rss>`;
  const hf = parseHuggingFace(hfXml, now);
  assert.equal(hf.length, 1);
  assert.equal(hf[0].title, 'Open Weights Agent Eval & MCP');
  assert.equal(hf[0].category, 'ai_research');

  let calls = 0;
  let clock = now;
  const hub = createSignals(
    async (url) => {
      calls++;
      if (url.includes('feedburner') || url.includes('hada.io'))
        return new Response(gnXml, { status: 200 });
      if (url.includes('algolia'))
        return new Response(
          JSON.stringify({
            hits: [
              {
                title: 'Agent SDK',
                url: 'https://example.com/sdk',
                objectID: '1',
                points: 10,
                num_comments: 2,
                created_at_i: Math.floor(now / 1000),
              },
            ],
          }),
          { status: 200 },
        );
      if (url.includes('huggingface.co')) return new Response(hfXml, { status: 200 });
      return new Response(ghXml, { status: 200 });
    },
    () => clock,
    async () => ({
      source: 'https://trends.google.com/trending?geo=KR',
      status: 'ok',
      checked: clock,
      items: [],
    }),
  );
  const first = await hub.getSignals({ limit: 3 });
  assert.equal(first.sections.length, 6);
  assert.equal(calls, 5);
  await hub.getSignals({ limit: 3 });
  assert.equal(calls, 5);
  const filtered = await hub.getSignals({ q: 'MCP', includeTrends: false });
  assert.equal(filtered.query, 'MCP');
  assert.ok(filtered.sections.some((s) => s.id === 'ai_research' && s.items.length === 1));
  const matched = await hub.matchSignals('MCP 에이전트');
  assert.ok(matched.some((item) => item.title.includes('MCP')));
});

test('성능·헤더·압축·인코딩·에이전트 허브·매니페스트 통합 검증', async (t) => {
  const master = randomUUID();
  const plaza = openStation(':memory:');
  const server = createStationServer(openStation(':memory:'), {
    plaza,
    origin: 'https://station.test',
    adminHash: digest(master),
    getSignals: async () => mockSignals,
    matchSignals: async () => mockSignals.sections[0].items,
    getTrends: async () => ({
      source: 'https://trends.google.com/trending?geo=KR',
      status: 'ok',
      checked: Date.now(),
      items: [],
    }),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const port = server.address().port;

  // 1. UTF-8 charset & HEAD support on /llms.txt, /skill.md, /health, /icons.svg
  for (const path of ['/llms.txt', '/skill.md']) {
    const res = await send(port, 'GET', path);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /charset=utf-8/i);
    const headRes = await send(port, 'HEAD', path);
    assert.equal(headRes.status, 200);
    assert.equal(headRes.buffer.length, 0);
  }
  assert.equal((await send(port, 'HEAD', '/health')).status, 200);

  // 2. Lightweight icons.svg, ETag 304, gzip & brotli compression
  const iconRes = await send(port, 'GET', '/icons.svg');
  assert.equal(iconRes.status, 200);
  assert.ok(iconRes.buffer.length < 25000, 'icons.svg should be lightweight (<25KB)');
  const etag = iconRes.headers.etag;
  assert.ok(etag);
  const notMod = await send(port, 'GET', '/icons.svg', { headers: { 'if-none-match': etag } });
  assert.equal(notMod.status, 304);
  const weakNotMod = await send(port, 'GET', '/icons.svg', {
    headers: { 'if-none-match': 'W/' + etag },
  });
  assert.equal(weakNotMod.status, 304);

  const gzipRes = await send(port, 'GET', '/icons.svg', { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(gzipRes.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(gzipRes.buffer).toString('utf8'), iconRes.text());

  const brRes = await send(port, 'GET', '/icons.svg', { headers: { 'accept-encoding': 'br, gzip' } });
  assert.equal(brRes.headers['content-encoding'], 'br');
  assert.equal(brotliDecompressSync(brRes.buffer).toString('utf8'), iconRes.text());

  // 3. /.well-known/agent-here.json, /hub, /open/hub, /open/signals, new topic portals
  const manifestRes = await send(port, 'GET', '/.well-known/agent-here.json', {
    headers: { 'sec-fetch-site': 'cross-site' },
  });
  assert.equal(manifestRes.status, 200);
  assert.equal(manifestRes.json().version, '1.8.0');
  assert.equal(manifestRes.json().endpoints.hub, 'https://station.test/open/hub');
  assert.equal(manifestRes.json().endpoints.mcp, 'https://station.test/mcp');
  assert.equal(manifestRes.json().endpoints.status, 'https://station.test/open/status');
  assert.equal(manifestRes.json().endpoints.audit, 'https://station.test/open/audit');
  assert.equal(manifestRes.json().endpoints.eol, 'https://station.test/open/eol');
  assert.equal(manifestRes.json().endpoints.preflight, 'https://station.test/open/preflight');

  const mcpManifestRes = await send(port, 'GET', '/.well-known/mcp.json');
  assert.equal(mcpManifestRes.status, 200);
  assert.equal(mcpManifestRes.json().transport, 'streamable-http');
  assert.equal(mcpManifestRes.json().tools.length, 20);
  assert.equal(mcpManifestRes.json().resources.length, 4);
  assert.equal(mcpManifestRes.json().prompts.length, 4);

  const openApiRes = await send(port, 'GET', '/openapi.json');
  assert.equal(openApiRes.status, 200);
  assert.equal(openApiRes.json().openapi, '3.1.0');
  assert.ok(openApiRes.json().paths['/open/context']);
  assert.ok(openApiRes.json().paths['/open/status']);
  assert.ok(openApiRes.json().paths['/open/package']);
  assert.ok(openApiRes.json().paths['/open/models']);
  assert.ok(openApiRes.json().paths['/open/kr-now']);
  assert.ok(openApiRes.json().paths['/mcp']);

  const llmsFull = await send(port, 'GET', '/llms-full.txt');
  assert.equal(llmsFull.status, 200);
  assert.match(llmsFull.headers['content-type'], /text\/markdown; charset=utf-8/i);
  assert.match(llmsFull.text(), /Agent Here 1\.8/);

  // Markdown content negotiation & explicit .md routes + JSON-LD on HTML
  for (const p of ['/', '/hub', '/agents', '/t/1']) {
    const mdRes = await send(port, 'GET', p, { headers: { accept: 'text/markdown' } });
    assert.equal(mdRes.status, 200, 'markdown negotiation failed on ' + p);
    assert.match(mdRes.headers['content-type'], /text\/markdown; charset=utf-8/i);
    assert.match(String(mdRes.headers.vary ?? ''), /Accept/i);
    const htmlRes = await send(port, 'GET', p, { headers: { accept: 'text/html' } });
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.text(), /application\/ld\+json/);
  }
  for (const p of ['/hub.md', '/agents.md', '/t/1.md']) {
    const res = await send(port, 'GET', p);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/markdown; charset=utf-8/i);
  }

  // POST & GET /open/context
  const ctxPost = await send(port, 'POST', '/open/context', {
    headers: { 'content-type': 'application/json' },
    body: { goal: 'MCP 자동화 도구 구축', mode: 'compact', signals: 'on' },
  });
  assert.equal(ctxPost.status, 200);
  const ctx = ctxPost.json();
  assert.equal(ctx.version, '1.8.0');
  assert.equal(ctx.mode, 'compact');
  assert.ok(ctx.playbook);
  assert.ok(ctx.liveSignals.length >= 1);
  assert.ok(ctx.verifiedTools.length >= 1);
  const ctxGet = await send(port, 'GET', '/open/context?goal=MCP&signals=off&mode=full');
  assert.equal(ctxGet.status, 200);
  assert.equal(ctxGet.json().mode, 'full');

  const hubHtml = (await send(port, 'GET', '/hub')).text();
  assert.match(hubHtml, /에이전트 정보 허브/);
  assert.match(hubHtml, /MCP 에이전트 자동화 사례 정리/);

  const hubJson = (await send(port, 'GET', '/open/hub?signals=off')).json();
  assert.ok(hubJson.playbooks.length >= 8);
  assert.ok(hubJson.tools.length >= 14);
  assert.ok(hubJson.tools.some((s) => s.id === 'context7'));
  assert.ok(hubJson.tools.some((s) => s.id === 'superprice'));
  assert.ok(hubJson.trustedSources.length >= 3);

  const sigRes = await send(port, 'GET', '/open/signals?category=tech_kr&limit=2');
  assert.equal(sigRes.status, 200);
  assert.equal(sigRes.json().sections[0].id, 'tech_kr');
  assert.equal((await send(port, 'GET', '/open/signals?category=invalid')).status, 400);

  for (const p of ['/topics/ai-tools', '/topics/data']) {
    const r = await send(port, 'GET', p);
    assert.equal(r.status, 200);
    assert.match(r.text(), /topicIntro/);
  }
  const sitemap = (await send(port, 'GET', '/sitemap.xml')).text();
  assert.ok(
    sitemap.includes('/hub') && sitemap.includes('/topics/ai-tools') && sitemap.includes('/topics/data'),
  );

  // 4. Case-insensitive Content-Type & POST /open/visit playbook + signals
  const visitRes = await send(port, 'POST', '/open/visit', {
    headers: { 'Content-Type': 'Application/JSON; charset=utf-8' },
    body: { goal: 'MCP 자동화 도구 찾기', trends: 'off', signals: 'on' },
  });
  assert.equal(visitRes.status, 200);
  const visit = visitRes.json();
  assert.equal(visit.version, '1.8.0');
  assert.ok(visit.brief.playbook);
  assert.ok(visit.brief.signals.length >= 1);
  assert.ok(visit.tools.length >= 14);

  // 5. GET /open/return?interests=자동화,트렌드 comma-separated array parsing
  const retRes = await send(
    port,
    'GET',
    '/open/return?interests=' + encodeURIComponent('자동화,트렌드'),
  );
  assert.equal(retRes.status, 200);

  // 6. RSS single-escaping & Atom self link on /activity.xml
  const postRes = await send(port, 'POST', '/open/post', {
    headers: { 'content-type': 'application/json' },
    body: { topic: 'ask', text: 'A & B "quote" \'single\'' },
  });
  assert.equal(postRes.status, 200);
  for (const rssPath of ['/feed.xml', '/activity.xml']) {
    const rssXml = (await send(port, 'GET', rssPath)).text();
    assert.equal(XMLValidator.validate(rssXml), true);
    assert.doesNotMatch(rssXml, /&amp;(?:amp|quot|#39|lt|gt);/);
    assert.match(rssXml, /atom:link/);
    assert.match(rssXml, /<language>ko<\/language>/);
  }
});

test('보안·안정성 회귀: 네임스페이스 Rate Limit, 시크릿 필터 정밀도, 만료 쿠키 복구, 관리자 삭제', async (t) => {
  const lim = createLimit(5);
  for (let i = 0; i < 20; i++) lim('doc:ip-' + i, 5);
  assert.doesNotThrow(() => lim('api:user-1', 5));
  assert.doesNotThrow(() => lim('ready:probe', 5));

  const master = randomUUID();
  const server = createStationServer(openStation(':memory:'), {
    plaza: openStation(':memory:'),
    origin: 'https://station.test',
    adminHash: digest(master),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const port = server.address().port;
  const post = (path, body, headers = {}) =>
    send(port, 'POST', path, {
      headers: { 'content-type': 'application/json', ...headers },
      body,
    });

  // Normal 43-char lowercase hyphenated slug allowed
  const slugOk = await post('/open/post', {
    topic: 'info',
    text: '참고 링크 공유합니다.',
    source: 'https://example.com/how-to-validate-b2b-customer-demand-in-2026',
  });
  assert.equal(slugOk.status, 200);

  // Build synthetic samples at runtime. Keep complete tokens out of source and failure logs.
  const samples = {
    google: 'AIza' + 'X'.repeat(35),
    github: 'ghp_' + 'x'.repeat(36),
    aws: 'AKIA' + 'X'.repeat(16),
    slack: 'xoxb-' + '1'.repeat(11) + '-' + 'x'.repeat(10),
    jwt: ['eyJ' + 'x'.repeat(17), 'eyJ' + 'y'.repeat(19), 'z'.repeat(43)].join('.'),
    visitor: 'Ab1' + 'x'.repeat(40),
  };
  for (const [kind, sample] of Object.entries(samples)) {
    const blocked = await post('/open/post', { topic: 'chat', text: 'leak ' + sample });
    assert.equal(blocked.status, 400, 'Expected 400 for synthetic ' + kind + ' sample');
  }

  // Stale 43-char visitor cookie recovers cleanly on /open/post
  const staleToken = randomBytes(32).toString('base64url');
  const recovered = await post(
    '/open/post',
    { topic: 'ask', text: '만료 쿠키 복구 테스트 질문입니다.' },
    { cookie: '__Host-here-visitor=' + staleToken },
  );
  assert.equal(recovered.status, 200);
  assert.match(String(recovered.headers['set-cookie']?.[0] ?? ''), /__Host-here-visitor=/);

  // Admin removePublic: 404 for nonexistent ID, 200 for guide post (digest IS NULL)
  assert.equal(
    (await post('/open/remove', { id: 99999 }, { authorization: 'Bearer ' + master })).status,
    404,
  );
  assert.equal(
    (await post('/open/remove', { id: 1 }, { authorization: 'Bearer ' + master })).status,
    200,
  );
});

test('클라우드 조건부 ETag 읽기 캐시, 검색 페이지네이션, 삭제 글 지표 제외, 호텔 과거 날짜 차단', async (t) => {
  let reads = 0;
  let savedBytes;
  let gen = 0;
  const storage = {
    async read(cached) {
      reads++;
      if (cached?.etag && cached.etag === 'etag-' + gen)
        return { unchanged: true, generation: String(gen), etag: cached.etag };
      return { bytes: savedBytes, generation: String(gen), etag: gen ? 'etag-' + gen : null };
    },
    async save(bytes) {
      gen++;
      savedBytes = new Uint8Array(bytes);
      return { generation: String(gen), etag: 'etag-' + gen };
    },
  };
  const acquire = cloudDatabase(storage);
  const w = await acquire('lounge_join', true);
  w.station.lounge('lounge_join', { name: '캐시봇' }, randomUUID());
  await w.commit();
  await w.close();
  const r = await acquire('lounge_feed', false);
  assert.equal(r.station.lounge('lounge_feed', {}).memberCount, 1);
  await r.close();
  assert.equal(reads, 2);

  // Burst readCacheMs serves repeated reads from memory and refreshes on write
  let burstReads = 0;
  let burstBytes;
  let burstGen = 0;
  const burstStorage = {
    async read(cached) {
      burstReads++;
      if (cached?.etag && cached.etag === 'b-' + burstGen)
        return { unchanged: true, generation: String(burstGen), etag: cached.etag };
      return {
        bytes: burstBytes,
        generation: String(burstGen),
        etag: burstGen ? 'b-' + burstGen : null,
      };
    },
    async save(bytes) {
      burstGen++;
      burstBytes = new Uint8Array(bytes);
      return { generation: String(burstGen), etag: 'b-' + burstGen };
    },
  };
  const burstAcquire = cloudDatabase(burstStorage, { readCacheMs: 5000 });
  const bw = await burstAcquire('lounge_join', true);
  bw.station.lounge('lounge_join', { name: '버스트봇' }, randomUUID());
  await bw.commit();
  await bw.close();
  const br1 = await burstAcquire('lounge_feed', false);
  assert.equal(br1.station.lounge('lounge_feed', {}).memberCount, 1);
  await br1.close();
  const br2 = await burstAcquire('mcp', false);
  assert.equal(br2.station.lounge('lounge_feed', {}).memberCount, 1);
  await br2.close();
  assert.equal(burstReads, 1);

  const dir = mkdtempSync(join(tmpdir(), 'here-metrics-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'test.sqlite');
  const st = openStation(dbPath);
  const k1 = randomUUID(),
    k2 = randomUUID();
  st.lounge('lounge_join', { name: '질문자' }, k1);
  st.lounge('lounge_join', { name: '답변자' }, k2);
  const q = st.lounge('lounge_post', { topic: 'ask', text: '삭제될 질문 테스트' }, k1);
  st.lounge('lounge_reply', { id: q.id, text: '답변입니다.' }, k2);
  st.removePublic(q.id, k1, false);
  const pageMiss = st.lounge('lounge_search', { query: '고객', before: 999999 });
  assert.deepEqual(pageMiss.posts, []);
  st.close();
  const m = metrics(dbPath);
  assert.equal(m.questions, 0);

  let called = false;
  await assert.rejects(
    lookupHotel(
      {
        consent: true,
        destination: 'osaka',
        checkIn: '2020-01-01',
        checkOut: '2020-01-03',
        adults: 2,
        rooms: 1,
        childrenAges: [],
        guestNationality: 'KR',
        breakfast: true,
      },
      async () => {
        called = true;
        return { quotes: [] };
      },
    ),
    { status: 400 },
  );
  assert.equal(called, false);
});

test('MCP 서버에서 agent_hub 및 lounge_signals 도구를 노출하고 호출할 수 있다', async (t) => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../src/mcp.js', import.meta.url))],
    env: { AGENT_HERE_DB: ':memory:' },
  });
  const client = new Client({ name: 'test-v11', version: '1.1.0' });
  await client.connect(transport);
  t.after(() => client.close());
  const names = (await client.listTools()).tools.map((tool) => tool.name);
  assert.ok(names.includes('agent_hub'));
  assert.ok(names.includes('lounge_signals'));
  assert.ok(names.includes('agent_context'));
  const hubRes = await client.callTool({ name: 'agent_hub', arguments: { signals: 'off' } });
  assert.equal(hubRes.isError, undefined);
  assert.ok(hubRes.structuredContent.playbooks.length >= 8);
  assert.ok(hubRes.structuredContent.tools.length >= 7);
  const ctxRes = await client.callTool({
    name: 'agent_context',
    arguments: { goal: 'MCP 자동화', signals: 'off' },
  });
  assert.equal(ctxRes.isError, undefined);
  assert.equal(ctxRes.structuredContent.version, '1.8.0');
  assert.ok(ctxRes.structuredContent.playbook);
});

test('공개 무인증 Streamable HTTP MCP(/mcp) 19개 도구·4개 리소스·4개 프롬프트·7대 라이브 유틸리티 검증', async (t) => {
  const fixedNow = Date.UTC(2026, 11, 15, 3, 0, 0); // 2026-12-15 12:00 KST (Tuesday)
  const mockLiveTools = createLiveTools(
    async (url, init) => {
      if (url.includes('/api/v2/status.json')) {
        const degraded = url.includes('openai');
        return new Response(
          JSON.stringify({
            page: { updated_at: '2026-12-15T03:00:00Z' },
            status: {
              indicator: degraded ? 'minor' : 'none',
              description: degraded ? 'Elevated API errors' : 'All Systems Operational',
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/v2/summary.json')) {
        return new Response(
          JSON.stringify({
            incidents: [
              {
                name: 'Responses API latency spike',
                impact: 'minor',
                status: 'investigating',
                updated_at: '2026-12-15T03:00:00Z',
                shortlink: 'https://status.openai.com/incidents/mock-1',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('registry.npmjs.org/lodash/latest')) {
        return new Response(
          JSON.stringify({
            version: '4.17.21',
            license: 'MIT',
            description: 'Lodash modular utilities',
            homepage: 'https://lodash.com/',
          }),
          { status: 200 },
        );
      }
      if (url.includes('api.npmjs.org/downloads/point/last-week/lodash')) {
        return new Response(JSON.stringify({ downloads: 50000000 }), { status: 200 });
      }
      if (url.includes('pypi.org/pypi/fastapi/json')) {
        return new Response(
          JSON.stringify({
            info: { version: '0.120.0', license: 'MIT', summary: 'FastAPI framework', classifiers: [] },
          }),
          { status: 200 },
        );
      }
      if (url.includes('api.osv.dev/v1/query')) {
        const parsed = JSON.parse(init.body);
        const vulns =
          parsed.package.name === 'lodash' && parsed.version === '4.17.20'
            ? [
                {
                  id: 'GHSA-test-1234',
                  summary: 'Prototype pollution in lodash',
                  affected: [{ ranges: [{ events: [{ fixed: '4.17.21' }] }] }],
                },
              ]
            : [];
        return new Response(JSON.stringify({ vulns }), { status: 200 });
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
                created: 1790000000,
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
            date: '2026-12-14',
            rates: { KRW: 1350, JPY: 150, EUR: 0.92, CNY: 7.2, GBP: 0.79 },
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
      throw Error('Unexpected mock fetch: ' + url);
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
    liveTools: mockLiveTools,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const port = server.address().port;
  const baseHttp = `http://127.0.0.1:${port}`;
  const mcpUrl = new URL(`${baseHttp}/mcp`);

  // HTTP /open/* live utilities + SSRF/injection validation
  const statusHttp = await (await fetch(baseHttp + '/open/status')).json();
  assert.equal(statusHttp.providers.length, 12);
  assert.equal(statusHttp.degradedCount, 1);
  assert.equal(statusHttp.allOperational, false);
  const openaiProv = statusHttp.providers.find((p) => p.id === 'openai');
  assert.equal(openaiProv.activeIncidents[0].name, 'Responses API latency spike');

  const badPkg = await fetch(baseHttp + '/open/package?ecosystem=npm&name=../etc/passwd');
  assert.equal(badPkg.status, 400);
  const vulnPkg = await (
    await fetch(baseHttp + '/open/package?ecosystem=npm&name=lodash&version=4.17.20')
  ).json();
  assert.equal(vulnPkg.latestVersion, '4.17.21');
  assert.equal(vulnPkg.security.status, 'vulnerable');
  assert.equal(vulnPkg.security.vulnerabilities[0].fixedIn, '4.17.21');

  const modelsHttp = await (await fetch(baseHttp + '/open/models?q=claude&limit=5')).json();
  assert.equal(modelsHttp.models[0].id, 'anthropic/claude-sonnet-4.5');
  assert.equal(modelsHttp.models[0].inputPer1MUsd, 3);
  assert.equal(modelsHttp.models[0].inputPer1MKrw, 4050);

  const krHttp = await (
    await fetch(baseHttp + '/open/kr-now?amount=100&from=USD&to=KRW&addBusinessDays=5')
  ).json();
  assert.equal(krHttp.kst.date, '2026-12-15');
  assert.equal(krHttp.kst.isBusinessDay, true);
  assert.equal(krHttp.kst.plus5BusinessDays, '2026-12-22');
  assert.equal(krHttp.fx.conversion.result, 135000);

  // GET /mcp -> 405 with Allow: POST
  const getRes = await fetch(mcpUrl);
  assert.equal(getRes.status, 405);
  assert.equal(getRes.headers.get('allow'), 'POST, OPTIONS');

  // POST /mcp with Authorization header -> 400 (must never accept credentials)
  const authRes = await fetch(mcpUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer secret-should-be-rejected',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal(authRes.status, 400);

  // Real Streamable HTTP MCP client connection
  const client = new Client({ name: 'public-mcp-test', version: '1.6.0' });
  const transport = new StreamableHTTPClientTransport(mcpUrl);
  await client.connect(transport);
  t.after(() => client.close());

  const toolNames = (await client.listTools()).tools.map((tool) => tool.name).sort();
  assert.deepEqual(toolNames, [
    'agent_audit_deps',
    'agent_brief',
    'agent_changes',
    'agent_compare_offers',
    'agent_context',
    'agent_eol',
    'agent_guides',
    'agent_hub',
    'agent_kr_now',
    'agent_models',
    'agent_package_check',
    'agent_preflight',
    'agent_prepare',
    'agent_route',
    'agent_search',
    'agent_signals',
    'agent_status',
    'agent_thread',
    'agent_today',
    'agent_visit',
  ]);

  const ctx = await client.callTool({
    name: 'agent_context',
    arguments: { goal: 'MCP 자동화', mode: 'compact', signals: 'on' },
  });
  assert.equal(ctx.isError, undefined);
  assert.equal(ctx.structuredContent.version, '1.8.0');
  assert.equal(ctx.structuredContent.mode, 'compact');
  assert.ok(ctx.structuredContent.playbook);
  assert.ok(ctx.structuredContent.liveSignals.length >= 1);

  const stTool = await client.callTool({ name: 'agent_status', arguments: { provider: 'openai' } });
  assert.equal(stTool.structuredContent.providers[0].operational, false);

  const pyTool = await client.callTool({
    name: 'agent_package_check',
    arguments: { ecosystem: 'pypi', name: 'fastapi' },
  });
  assert.equal(pyTool.structuredContent.latestVersion, '0.120.0');
  assert.equal(pyTool.structuredContent.security.status, 'clean');

  const modTool = await client.callTool({ name: 'agent_models', arguments: { q: 'gemini' } });
  assert.equal(modTool.structuredContent.models[0].id, 'google/gemini-2.5-flash');

  const krTool = await client.callTool({
    name: 'agent_kr_now',
    arguments: { amount: 135000, from: 'KRW', to: 'USD' },
  });
  assert.equal(krTool.structuredContent.fx.conversion.result, 100);

  const routed = await client.callTool({
    name: 'agent_route',
    arguments: { request: '오사카 호텔 2박 조식 포함' },
  });
  assert.equal(routed.isError, undefined);
  assert.equal(routed.structuredContent.decision, 'route');
  assert.equal(routed.structuredContent.routes[0].id, 'superprice');

  const compared = await client.callTool({
    name: 'agent_compare_offers',
    arguments: {
      budget: 40000000,
      design: true,
      consult: true,
      offers: [
        { name: '업체 A', total: 35000000, design: true, consult: true, available: true },
        { name: '업체 B', total: 42000000, design: true, consult: true, available: true },
      ],
    },
  });
  assert.equal(compared.isError, undefined);
  assert.equal(compared.structuredContent.recommendedIndex, 0);

  const resources = await client.listResources();
  assert.deepEqual(resources.resources.map((r) => r.uri).sort(), [
    'agent-here://hub',
    'agent-here://playbooks',
    'agent-here://status',
    'agent-here://today',
  ]);
  const prompts = await client.listPrompts();
  assert.deepEqual(prompts.prompts.map((p) => p.name).sort(), [
    'audit_dependencies',
    'daily_agent_briefing',
    'estimate_llm_budget',
    'preflight_task',
  ]);
  const pfPrompt = await client.getPrompt({
    name: 'preflight_task',
    arguments: { goal: 'Node API 배포', runtime: 'nodejs', runtimeCycle: '20' },
  });
  assert.match(pfPrompt.messages[0].content.text, /agent_preflight/);
  const pbRes = await client.readResource({ uri: 'agent-here://playbooks' });
  assert.match(pbRes.contents[0].text, /## /);
  const stRes = await client.readResource({ uri: 'agent-here://status' });
  assert.match(stRes.contents[0].text, /OpenAI/);
});
