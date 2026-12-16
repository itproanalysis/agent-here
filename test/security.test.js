import test from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { createStationServer } from '../src/http.js';
import { openStation } from '../src/station.js';
import { digest } from '../src/access.js';
import { createLiveTools } from '../src/tools.js';
import { createSignals } from '../src/signals.js';
import {
  sameDigest,
  stripUnsafeUnicode,
  safeJsonLd,
  readBoundedText,
  extractClientIp,
  hasSensitiveSecret,
} from '../src/security.js';

function send(port, method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: { host: 'sec.test', ...headers },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          resolve({
            status: res.statusCode,
            headers: res.headers,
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

test('보안 프리미티브: 상수시간 해시 비교, Bidi/제어문자 제거, JSON-LD 이스케이프, IP 추출, 시크릿 탐지', async () => {
  const h1 = digest('alpha');
  const h2 = digest('beta');
  assert.equal(sameDigest(h1, h1), true);
  assert.equal(sameDigest(h1, h2), false);
  assert.equal(sameDigest('short', h1), false);
  assert.equal(sameDigest(null, h1), false);

  // Trojan Source Bidi override & control characters stripped
  assert.equal(stripUnsafeUnicode('ok\u202Eevil\u2066\u0000\u007Ftest'), 'okeviltest');

  // JSON-LD escapes <, >, &, U+2028, U+2029
  const ld = safeJsonLd({ text: '</script>&>\u2028\u2029' });
  assert.doesNotMatch(ld, /<\/script><\/script>/);
  assert.ok(ld.includes('\\u003c/script\\u003e\\u0026\\u003e\\u2028\\u2029'));

  // Client IP normalization behind Cloud Run GFE (takes last non-empty entry, strips ::ffff:)
  assert.equal(
    extractClientIp(
      {
        headers: { 'x-forwarded-for': '1.1.1.1, ::ffff:203.0.113.9, ' },
        socket: { remoteAddress: '127.0.0.1' },
      },
      true,
    ),
    '203.0.113.9',
  );
  assert.equal(
    extractClientIp(
      { headers: { 'x-forwarded-for': '1.1.1.1' }, socket: { remoteAddress: '::ffff:127.0.0.1' } },
      false,
    ),
    '127.0.0.1',
  );

  // Expanded modern secret / PII patterns (generated synthetically at runtime)
  const samples = [
    'postgres://admin:superpass123@db.internal:5432/prod',
    'ASIA' + 'A1B2C3D4E5F6G7H8',
    'hf_' + 'a'.repeat(24),
    'rk_live_' + '9'.repeat(20),
    'npm_' + 'z'.repeat(34),
    'pypi-' + 'k'.repeat(34),
    'pplx-' + 'm'.repeat(34),
    '900101-1234567',
    randomBytes(32).toString('base64url'),
  ];
  for (const s of samples) {
    assert.equal(hasSensitiveSecret(s), true, 'Expected secret detector to catch pattern');
  }
  assert.equal(hasSensitiveSecret('https://example.com/how-to-build-a-safe-mcp-server-in-2026'), false);

  // Streaming bounded upstream reader rejects oversized response before buffering all bytes
  const bigStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(600));
      controller.enqueue(new Uint8Array(600));
      controller.close();
    },
  });
  await assert.rejects(readBoundedText(new Response(bigStream, { status: 200 }), 1000), {
    code: 'UPSTREAM_TOO_LARGE',
  });
  await assert.rejects(
    readBoundedText(
      new Response('tiny', { status: 200, headers: { 'content-length': '99999999' } }),
      1000,
    ),
    { code: 'UPSTREAM_TOO_LARGE' },
  );
});

test('외부 응답 OOM DoS 방어, in-flight 병합, Bidi 제거(tools & signals)', async () => {
  let pkgFetches = 0;
  const tools = createLiveTools(async (url) => {
    pkgFetches++;
    if (url.includes('huge-pkg')) {
      return new Response('x'.repeat(100), {
        status: 200,
        headers: { 'content-length': String(10 * 1024 * 1024) },
      });
    }
    if (url.includes('registry.npmjs.org')) {
      return new Response(
        JSON.stringify({
          version: '1.0.0',
          description: 'Safe\u202Espoofed desc',
          license: 'MIT',
        }),
        { status: 200 },
      );
    }
    if (url.includes('api.osv.dev')) {
      return new Response(JSON.stringify({ vulns: [] }), { status: 200 });
    }
    return new Response(JSON.stringify({ downloads: 100 }), { status: 200 });
  });

  // Oversized upstream package metadata blocked cleanly with 502
  await assert.rejects(tools.checkPackage({ ecosystem: 'pypi', name: 'huge-pkg' }), { status: 502 });

  // Concurrent identical package lookups coalesce into one upstream batch and strip Bidi chars
  const [a, b] = await Promise.all([
    tools.checkPackage({ ecosystem: 'npm', name: 'coalesce-pkg' }),
    tools.checkPackage({ ecosystem: 'npm', name: 'coalesce-pkg' }),
  ]);
  assert.equal(a.summary, 'Safespoofed desc');
  assert.equal(b.latestVersion, '1.0.0');
  assert.equal(pkgFetches, 5); // 2 for huge-pkg (PyPI + deps.dev fallback, both capped) + 3 (meta, dl, osv) for coalesced batch

  // Oversized RSS feed safely degrades to unavailable without OOM
  const sig = createSignals(
    async () =>
      new Response('<rss/>', {
        status: 200,
        headers: { 'content-length': String(5 * 1024 * 1024) },
      }),
  );
  const res = await sig.getSignals({ category: 'tech_kr', includeTrends: false });
  assert.equal(res.sections[0].status, 'unavailable');
});

test('HTTP 보안 헤더, /mcp cross-site 차단, 쿠키 쓰기 CSRF, 시크릿 차단, /readyz IP 격리, /open/package 전용 한도', async (t) => {
  const master = randomUUID();
  const mockTools = createLiveTools(async (url) => {
    if (url.includes('registry.npmjs.org'))
      return new Response(JSON.stringify({ version: '1.0.0', description: 'ok' }), { status: 200 });
    if (url.includes('api.osv.dev')) return new Response(JSON.stringify({ vulns: [] }), { status: 200 });
    return new Response(JSON.stringify({ downloads: 1 }), { status: 200 });
  });
  const server = createStationServer(openStation(':memory:'), {
    plaza: openStation(':memory:'),
    origin: 'https://sec.test',
    adminHash: digest(master),
    trustProxy: true,
    liveTools: mockTools,
    getSignals: async () => ({ checked: Date.now(), sections: [] }),
    matchSignals: async () => [],
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const port = server.address().port;

  // 1. Hardened security headers
  const home = await send(port, 'GET', '/');
  assert.equal(home.status, 200);
  assert.match(home.headers['strict-transport-security'], /includeSubDomains/);
  assert.match(home.headers['content-security-policy'], /form-action 'self'/);
  assert.equal(home.headers['cross-origin-opener-policy'], 'same-origin');
  assert.match(home.headers['permissions-policy'], /payment=\(\)/);

  // 2. Credentialed cross-site browser POST to /mcp blocked with 403; uncredentialed OPTIONS/POST CORS allowed
  const xsiteMcpCookie = await send(port, 'POST', '/mcp', {
    headers: {
      'content-type': 'application/json',
      'sec-fetch-site': 'cross-site',
      cookie: '__Host-here-visitor=dummy',
    },
    body: { jsonrpc: '2.0', id: 1, method: 'ping' },
  });
  assert.equal(xsiteMcpCookie.status, 403);
  const optMcp = await send(port, 'OPTIONS', '/mcp', {
    headers: { origin: 'https://inspector.modelcontextprotocol.io', 'sec-fetch-site': 'cross-site' },
  });
  assert.equal(optMcp.status, 204);
  assert.equal(optMcp.headers['access-control-allow-origin'], '*');
  assert.equal(optMcp.headers['access-control-allow-credentials'], undefined);

  // 3. Browser cookie write without Origin rejected (CSRF defense-in-depth)
  const firstPost = await send(port, 'POST', '/open/post', {
    headers: { 'content-type': 'application/json', origin: 'https://sec.test' },
    body: { topic: 'chat', text: '정상 글입니다.\u202E숨김' },
  });
  assert.equal(firstPost.status, 200);
  const cookie = firstPost.headers['set-cookie'][0].split(';')[0];
  const thread = (await send(port, 'GET', '/open/thread?id=' + firstPost.json().id)).json();
  assert.equal(thread.post.text, '정상 글입니다.숨김');

  const csrfWrite = await send(port, 'POST', '/open/post', {
    headers: {
      'content-type': 'application/json',
      cookie,
      'sec-fetch-mode': 'cors',
    },
    body: { topic: 'chat', text: 'CSRF 시도' },
  });
  assert.equal(csrfWrite.status, 403);

  // 4. Read POST endpoints (/open/context, /open/brief) reject leaked secrets / DB URIs
  const leakedCtx = await send(port, 'POST', '/open/context', {
    headers: { 'content-type': 'application/json' },
    body: { goal: 'postgres://user:secretpw@db.example.com/app 연결 오류', signals: 'off' },
  });
  assert.equal(leakedCtx.status, 400);

  // 5. /readyz rate limit is isolated per IP (attacker IP cannot block health prober IP)
  for (let i = 0; i < 30; i++) {
    const r = await send(port, 'GET', '/readyz', { headers: { 'x-forwarded-for': '198.51.100.1' } });
    assert.equal(r.status, 200);
  }
  const blockedAttacker = await send(port, 'GET', '/readyz', {
    headers: { 'x-forwarded-for': '198.51.100.1' },
  });
  assert.equal(blockedAttacker.status, 429);
  const healthyProber = await send(port, 'GET', '/readyz', {
    headers: { 'x-forwarded-for': '198.51.100.2' },
  });
  assert.equal(healthyProber.status, 200);

  // 6. Dedicated /open/package rate limit (30/min per IP)
  for (let i = 0; i < 30; i++) {
    const r = await send(port, 'GET', '/open/package?ecosystem=npm&name=pkg-' + i, {
      headers: { 'x-forwarded-for': '203.0.113.55' },
    });
    assert.equal(r.status, 200);
  }
  const pkgLimited = await send(port, 'GET', '/open/package?ecosystem=npm&name=pkg-31', {
    headers: { 'x-forwarded-for': '203.0.113.55' },
  });
  assert.equal(pkgLimited.status, 429);

  // 7. /today.xml has no double-escaped XML entities
  const todayXml = (await send(port, 'GET', '/today.xml')).text();
  assert.doesNotMatch(todayXml, /&amp;(?:amp|quot|#39|lt|gt);/);
});
