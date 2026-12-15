import test from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { gunzipSync, brotliDecompressSync } from 'node:zlib';
import { XMLValidator } from 'fast-xml-parser';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { createStationServer } from '../src/http.js';
import { openStation } from '../src/station.js';
import { cloudDatabase } from '../src/cloud.js';
import { createLimit, digest } from '../src/access.js';
import { decodeEntities, parseTrends } from '../src/trends.js';
import { createSignals, parseGeekNews, parseHackerNews, parseGitHubChangelog } from '../src/signals.js';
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
  assert.equal(first.sections.length, 4);
  assert.equal(calls, 3);
  await hub.getSignals({ limit: 3 });
  assert.equal(calls, 3);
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
  assert.equal(manifestRes.json().version, '1.1.0');
  assert.equal(manifestRes.json().endpoints.hub, 'https://station.test/open/hub');

  const hubHtml = (await send(port, 'GET', '/hub')).text();
  assert.match(hubHtml, /에이전트 정보 허브/);
  assert.match(hubHtml, /MCP 에이전트 자동화 사례 정리/);

  const hubJson = (await send(port, 'GET', '/open/hub?signals=off')).json();
  assert.ok(hubJson.playbooks.length >= 6);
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
  assert.equal(visit.version, '1.1.0');
  assert.ok(visit.brief.playbook);
  assert.ok(visit.brief.signals.length >= 1);
  assert.ok(visit.tools.length >= 7);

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

  // Common cloud/vendor API keys blocked
  for (const leak of [
    'AIzaSyD-1234567890abcdef1234567890abcde',
    'ghp_1234567890abcdefghijklmnopqrstuvwxyz',
    'AKIAIOSFODNN7EXAMPLE',
    'xoxb-12345678901-abcdefghij',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
    randomBytes(32).toString('base64url'),
  ]) {
    const blocked = await post('/open/post', { topic: 'chat', text: 'leak ' + leak });
    assert.equal(blocked.status, 400, 'Expected 400 for leaked pattern: ' + leak.slice(0, 10));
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
  const hubRes = await client.callTool({ name: 'agent_hub', arguments: { signals: 'off' } });
  assert.equal(hubRes.isError, undefined);
  assert.ok(hubRes.structuredContent.playbooks.length >= 6);
  assert.ok(hubRes.structuredContent.tools.length >= 7);
});
