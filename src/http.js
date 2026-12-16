import { releaseVersion } from './version.js';
import { isPublicDocument, publicDocument } from './discovery.js';
import { publicRoom, buildHubPayload } from './plaza.js';
import { cloudDatabase, cloudStorage } from './cloud.js';
import { createLimit, digest } from './access.js';
import { lookupHotel } from './hotel.js';
import { cities } from './intent.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib';
import { openStation, StationError } from './station.js';
import { topics, failures } from './catalog.js';
import { getTrends } from './trends.js';
import { getSignals, matchSignals } from './signals.js';
import { openApiSpec, buildContextPack } from './openapi.js';
import { buildPreflightPack } from './preflight.js';
import { handlePublicMcp } from './public-mcp.js';
import {
  agentManifest,
  mcpManifest,
  mcpServerCard,
  a2aAgentCard,
  agentsJson,
  glamaManifest,
} from './wellknown.js';
import { createTelemetry } from './telemetry.js';
import {
  getInfraStatus,
  checkPackage,
  auditDependencies,
  checkEol,
  getModelPricing,
  getKoreaMarketNow,
} from './tools.js';
import { extractClientIp, siteVerificationFile } from './security.js';

const assets = new Map([
  ['/today.css', 'public/today.css'],
  ['/today.js', 'public/today.js'],
  ['/5e6578872a78e08bdfebc7d4b489f35d.txt', 'public/5e6578872a78e08bdfebc7d4b489f35d.txt'],
  ['/skill.md', 'public/skill.md'],
  ['/llms.txt', 'public/llms.txt'],
  ['/partners.js', 'public/partners.js'],
  ['/exchange.js', 'public/exchange.js'],
  ['/account.js', 'public/account.js'],
  ['/app.js', 'public/app.js'],
  ['/lounge.js', 'public/lounge.js'],
  ['/lounge.css', 'public/lounge.css'],
  ['/style.css', 'public/style.css'],
  ['/logo.svg', 'public/logo.svg'],
  ['/icons.svg', 'public/icons.svg'],
  ['/fonts/index.css', 'node_modules/@fontsource-variable/noto-sans-kr/index.css'],
]);
const types = {
  html: 'text/html; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml; charset=utf-8',
  json: 'application/json; charset=utf-8',
  woff2: 'font/woff2',
};
const compressible = /^(?:text\/|application\/(?:json|xml|rss\+xml)|image\/svg\+xml)/;
const guide = { command: process.execPath, args: [fileURLToPath(new URL('./mcp.js', import.meta.url))] };

function normalizeEtag(headerValue) {
  return String(headerValue ?? '')
    .trim()
    .replace(/^W\//i, '');
}

function prefersMarkdown(acceptHeader) {
  const accept = String(acceptHeader ?? '').toLowerCase();
  if (!accept.includes('text/markdown')) return false;
  if (!accept.includes('text/html')) return true;
  const qOf = (mime) => {
    const match = accept.match(new RegExp(mime.replace('/', '\\/') + '(?:;[^,]*?q=([0-9.]+))?'));
    return match ? Number(match[1] ?? 1) : 0;
  };
  return qOf('text/markdown') >= qOf('text/html');
}

function compressPayload(req, buffer, contentType) {
  if (!compressible.test(contentType) || buffer.length < 512) return { body: buffer, encoding: null };
  const accept = String(req.headers['accept-encoding'] ?? '');
  if (/\bbr\b/i.test(accept)) {
    return {
      body: brotliCompressSync(buffer, {
        params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 },
      }),
      encoding: 'br',
    };
  }
  if (/\bgzip\b/i.test(accept)) {
    return { body: gzipSync(buffer, { level: 6 }), encoding: 'gzip' };
  }
  return { body: buffer, encoding: null };
}

const wellKnownRoutes = new Map([
  ['/.well-known/agent-here.json', (base) => agentManifest(base)],
  ['/.well-known/mcp.json', (base) => mcpManifest(base)],
  ['/.well-known/mcp/server-card.json', (base) => mcpServerCard(base)],
  ['/.well-known/mcp', (base) => mcpServerCard(base)],
  ['/mcp/server-card', (base) => mcpServerCard(base)],
  ['/.well-known/agent-card.json', (base) => a2aAgentCard(base)],
  ['/.well-known/agent.json', (base) => a2aAgentCard(base)],
  ['/.well-known/agents.json', (base) => agentsJson(base)],
  ['/.well-known/glama.json', () => glamaManifest()],
]);
const publicCacheableOpen = new Set([
  'status',
  'eol',
  'models',
  'signals',
  'services',
  'stats',
  'guides',
]);

async function body(req, limitBytes = 16384) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new StationError(415, 'JSON required');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    if ((bytes += chunk.length) > limitBytes) throw new StationError(413, 'Request too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new StationError(400, 'Invalid JSON');
  }
}

export function createStationServer(local = openStation(), options = {}) {
  const { origin, adminHash } = options;
  if (origin || adminHash) {
    if (
      !/^[a-f0-9]{64}$/.test(adminHash ?? '') ||
      !origin ||
      !origin.startsWith('https://') ||
      new URL(origin).origin !== origin
    )
      throw Error('Set an exact HTTPS origin and SHA-256 admin key digest.');
  }
  const limit = createLimit();
  const plaza = options.acquirePlaza ? null : (options.plaza ?? openStation(':memory:'));
  const signalsProvider = options.getSignals ?? getSignals;
  const signalsMatcher = options.matchSignals ?? matchSignals;
  const trendsProvider = options.getTrends ?? getTrends;
  const liveTools = options.liveTools ?? {
    getInfraStatus,
    checkPackage,
    auditDependencies,
    checkEol,
    getModelPricing,
    getKoreaMarketNow,
  };
  const telemetry = options.telemetry ?? createTelemetry();
  const assetCache = new Map();
  const cacheAssets = process.env.NODE_ENV === 'production';

  async function loadAsset(assetPath) {
    if (cacheAssets && assetCache.has(assetPath)) return assetCache.get(assetPath);
    const bytes = await readFile(new URL('../' + assetPath, import.meta.url));
    const entry = {
      bytes,
      etag: '"' + digest(bytes).slice(0, 16) + '"',
      type: types[assetPath.split('.').pop()] ?? 'application/octet-stream',
    };
    if (cacheAssets) assetCache.set(assetPath, entry);
    return entry;
  }

  const server = createServer(
    { requestTimeout: 20000, headersTimeout: 12000, maxHeaderSize: 16384 },
    async (req, res) => {
      if (origin) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      res.setHeader(
        'Permissions-Policy',
        'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      );
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      );
      res.setHeader('Cache-Control', 'no-store');
      let station = local,
        publicWrite = false,
        user = null,
        lease,
        input;
      const head = req.method === 'HEAD';
      const readMethod = req.method === 'GET' || head;
      function json(code, value, extraHeaders = {}) {
        return { code, value, extraHeaders };
      }
      function sendBytes(code, buffer, contentType, extraHeaders = {}) {
        const { body: payload, encoding } = compressPayload(req, buffer, contentType);
        const vary = new Set(
          String(extraHeaders.Vary ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        );
        if (encoding) vary.add('Accept-Encoding');
        const headers = {
          'Content-Type': contentType,
          'Content-Length': String(payload.length),
          ...extraHeaders,
        };
        if (encoding) headers['Content-Encoding'] = encoding;
        if (vary.size) headers['Vary'] = [...vary].join(', ');
        res.writeHead(code, headers);
        res.end(head ? undefined : payload);
      }
      async function dispatch() {
        const path = req.url.split('?')[0];
        const ip = extractClientIp(req, options.trustProxy);
        if (readMethod && path === '/health') return json(200, { ok: true });
        if (readMethod && path === '/readyz') {
          if (origin) limit('ready:' + ip, 30);
          if (options.acquire) {
            lease = await options.acquire('ready', false);
            station = lease.station;
          }
          return station.ready() ? json(200, { ready: true }) : json(503, { ready: false });
        }
        const host = req.headers.host;
        const post = req.method === 'POST';
        const isOptions = req.method === 'OPTIONS';
        const documentRequest = readMethod && isPublicDocument(path);
        const wellKnownHandler = readMethod ? wellKnownRoutes.get(path) : null;
        const verifyFile = readMethod ? siteVerificationFile(path) : null;
        const openReadAsset =
          readMethod &&
          (path === '/llms.txt' ||
            path === '/skill.md' ||
            path === '/openapi.json' ||
            Boolean(wellKnownHandler) ||
            Boolean(verifyFile) ||
            path === '/5e6578872a78e08bdfebc7d4b489f35d.txt' ||
            path.startsWith('/open/'));
        // Allow uncredentialed CORS on stateless read-only /mcp (never with cookies or Authorization)
        const uncredentialedMcp =
          path === '/mcp' &&
          (isOptions || ((post || readMethod) && !req.headers.cookie && !req.headers.authorization));
        if (
          (origin
            ? host !== new URL(origin).host
            : !['127.0.0.1', 'localhost'].some((h) => host === h + ':' + server.address().port)) ||
          (req.headers.origin &&
            req.headers.origin !== (origin || 'http://' + host) &&
            !uncredentialedMcp &&
            !openReadAsset) ||
          (req.headers['sec-fetch-site'] === 'cross-site' &&
            !documentRequest &&
            !openReadAsset &&
            !uncredentialedMcp)
        )
          throw new StationError(403, 'Origin rejected');
        const base = origin ?? 'http://' + host;

        // Public stateless Streamable HTTP MCP endpoint (/mcp)
        if (path === '/mcp') {
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
          res.setHeader(
            'Access-Control-Allow-Headers',
            'Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id',
          );
          res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
          if (isOptions) {
            res.writeHead(204, { 'Access-Control-Max-Age': '86400', Allow: 'POST, OPTIONS' });
            res.end();
            return;
          }
          if (!post) {
            res.setHeader('Allow', 'POST, OPTIONS');
            return json(405, {
              error: 'Use POST with MCP JSON-RPC 2.0 to connect to Agent Here public MCP.',
              mcp: mcpManifest(base),
            });
          }
          if (req.headers.authorization)
            throw new StationError(400, '공개 MCP(/mcp)에는 인증 키를 보내지 마세요.');
          limit('mcp:' + ip, 60);
          const parsedBody = await body(req, 32768);
          const calls = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
          const upstreamTools = new Set([
            'agent_package_check',
            'agent_audit_deps',
            'agent_eol',
            'agent_preflight',
          ]);
          if (calls.some((c) => c?.method === 'tools/call' && upstreamTools.has(c?.params?.name))) {
            limit('pkg:' + ip, 30);
            limit('pkg:global', 90);
          }
          await handlePublicMcp(req, res, parsedBody, {
            base,
            signalsProvider,
            signalsMatcher,
            trendsProvider,
            liveTools,
            telemetry,
            async acquirePlaza() {
              if (!options.acquirePlaza) return { station: plaza, close: async () => {} };
              return options.acquirePlaza('mcp', false);
            },
          });
          return;
        }

        if (verifyFile) {
          limit('doc:' + ip, 90);
          return sendBytes(200, Buffer.from(verifyFile[1], 'utf8'), verifyFile[0], {
            'Cache-Control': 'public, max-age=300',
          });
        }
        if (wellKnownHandler) {
          limit('doc:' + ip, 90);
          telemetry.recordDiscovery(path);
          return json(200, wellKnownHandler(base), {
            'Cache-Control': 'public, max-age=300, stale-while-revalidate=600',
            'Access-Control-Allow-Origin': '*',
          });
        }
        if (readMethod && path === '/openapi.json') {
          limit('doc:' + ip, 90);
          telemetry.recordDiscovery(path);
          return json(200, openApiSpec(base), {
            'Cache-Control': 'public, max-age=300, stale-while-revalidate=600',
            'Access-Control-Allow-Origin': '*',
          });
        }
        if (documentRequest) {
          res.setHeader(
            'Link',
            '</llms.txt>; rel="help"; type="text/plain", </llms-full.txt>; rel="alternate"; type="text/markdown", </mcp>; rel="service", </.well-known/mcp/server-card.json>; rel="service-meta"; type="application/json", </.well-known/agent-card.json>; rel="describedby"; type="application/json", </openapi.json>; rel="service-desc"; type="application/json", </open/visit>; rel="alternate"; type="application/json", </.well-known/agent-here.json>; rel="describedby"; type="application/json", </activity.xml>; rel="alternate"; type="application/rss+xml"',
          );
          limit('doc:' + ip, 90);
          const [type, content, negotiable] = await publicDocument(
            base,
            path,
            async () => {
              if (!options.acquirePlaza) return plaza;
              lease = await options.acquirePlaza('document', false);
              return lease.station;
            },
            {
              getSignals: signalsProvider,
              preferMarkdown: prefersMarkdown(req.headers.accept),
              liveTools,
            },
          );
          const isStaticResource =
            path === '/tools' ||
            path.startsWith('/tools/') ||
            path === '/guides' ||
            path.startsWith('/guides/') ||
            path === '/tools.md' ||
            path === '/guides.md';
          sendBytes(200, Buffer.from(content, 'utf8'), type + '; charset=utf-8', {
            'Cache-Control': isStaticResource
              ? 'public, max-age=120, stale-while-revalidate=300'
              : ['/agents', '/agents.md', '/robots.txt', '/hub', '/hub.md'].includes(path)
                ? 'public, max-age=30, stale-while-revalidate=60'
                : 'no-store',
            ...(negotiable ? { Vary: 'Accept' } : {}),
          });
          return;
        }
        if (origin && path.startsWith('/v1/')) {
          limit('http:' + ip, 360);
          if (post && path === '/v1/login') limit('login:' + ip, 12);
        }
        if (post) {
          const maxBody = [
            '/open/audit',
            '/open/preflight',
            '/v1/agent_audit_deps',
            '/v1/agent_preflight',
          ].includes(path)
            ? 32768
            : 16384;
          input = await body(req, maxBody);
        }
        if (path.startsWith('/open/')) {
          const opName = path.slice('/open/'.length);
          const openStart = Date.now();
          try {
            const value = await publicRoom({
              req,
              res,
              path,
              input,
              ip,
              origin,
              adminHash,
              limit,
              signalsProvider,
              signalsMatcher,
              trendsProvider,
              liveTools,
              telemetry,
              async acquire(op, write) {
                publicWrite = write;
                if (!options.acquirePlaza) return plaza;
                lease = await options.acquirePlaza('lounge_' + op, write);
                return lease.station;
              },
            });
            telemetry.recordOpen({ op: opName, status: 200, durationMs: Date.now() - openStart });
            const extraHeaders =
              readMethod && publicCacheableOpen.has(opName)
                ? {
                    'Cache-Control': 'public, max-age=30, stale-while-revalidate=120',
                    'Access-Control-Allow-Origin': '*',
                  }
                : {};
            return json(200, value, extraHeaders);
          } catch (err) {
            telemetry.recordOpen({
              op: opName,
              status: err instanceof StationError ? err.status : 500,
              durationMs: Date.now() - openStart,
            });
            throw err;
          }
        }
        if (options.acquire && path.startsWith('/v1/')) {
          const anon = !req.headers.authorization && !req.headers.cookie?.includes('__Host-here=');
          if (anon && path === '/v1/session' && !post) return json(200, { hosted: true, role: 'guest' });
          if (anon && !['/v1/preview', '/v1/services', '/v1/login', '/v1/logout'].includes(path))
            throw new StationError(401, '발급받은 키로 연결해 주세요.');
          if (!anon || !['/v1/preview', '/v1/services'].includes(path)) {
            lease = await options.acquire(path.slice(4), post);
            station = lease.station;
          }
        }
        if (origin && path.startsWith('/v1/')) {
          const cookie = req.headers.cookie?.match(/(?:^|;\s*)__Host-here=([\w-]+)/)?.[1];
          const access = station.access;
          const bearer = req.headers.authorization?.match(/^Bearer ([\w-]+)$/)?.[1];
          if (req.headers.authorization) {
            user = access.identify(bearer, adminHash);
            if (!user) {
              limit('bad:' + ip, 30);
              throw new StationError(401, '유효한 에이전트 키가 필요합니다.');
            }
          } else {
            user = access.session(cookie, adminHash);
            if (
              post &&
              (cookie || ['/v1/login', '/v1/logout'].includes(path)) &&
              req.headers.origin !== origin
            )
              throw new StationError(403, 'Origin required');
          }
          if (path === '/v1/session' && !post)
            return json(200, {
              hosted: true,
              role: user?.role ?? 'guest',
              service: user?.service ?? null,
            });
          if (post && path === '/v1/login') {
            const { key } = input ?? {};
            const identity = access.identify(typeof key === 'string' ? key : null, adminHash);
            const sid = access.login(identity, adminHash);
            access.logout(cookie);
            res.setHeader(
              'Set-Cookie',
              '__Host-here=' + sid + '; Max-Age=28800; Path=/; Secure; HttpOnly; SameSite=Strict',
            );
            return json(200, { role: identity.role });
          }
          if (post && path === '/v1/logout') {
            if (!cookie) throw new StationError(401, '연결된 세션이 없습니다.');
            access.logout(cookie);
            res.setHeader(
              'Set-Cookie',
              '__Host-here=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict',
            );
            return json(200, { ok: true });
          }
          if (path === '/v1/config') throw new StationError(404, 'Not found');
          if (!user && !['/v1/services', '/v1/preview'].includes(path))
            throw new StationError(401, '발급받은 키로 연결해 주세요.');
          if (
            user?.role === 'partner' &&
            !['/v1/partner_stats', '/v1/services', '/v1/preview'].includes(path)
          )
            throw new StationError(403, '파트너 키는 통계 조회 전용입니다.');
          limit(user ? 'api:' + user.id : 'guest:' + ip, user ? 180 : 40);
          if (path === '/v1/hotel_quotes') limit('hotel:' + user.id, 10);
          if (['/v1/keys', '/v1/revoke', '/v1/providers'].includes(path) && user?.role !== 'admin')
            throw new StationError(403, '관리자 권한이 필요합니다.');
          if (path === '/v1/keys')
            return post ? json(201, access.issue(input, station.catalog())) : json(200, access.list());
          if (post && path === '/v1/revoke') return json(200, access.revoke(input));
        }
        if (path === '/v1/session' && !post) return json(200, { hosted: false, role: 'local' });
        if (readMethod) {
          if (path === '/v1/services')
            return json(200, {
              cities,
              services: station.catalog().map(({ prefer, ...s }) => s),
              failures,
              topics: Object.fromEntries(Object.entries(topics).map(([id, t]) => [id, t.label])),
            });
          if (path === '/v1/history') return json(200, station.history(user));
          if (path === '/v1/config') return json(200, { mcpServers: { 'agent-here': guide } });
          const isFont = /^\/fonts\/files\/noto-sans-kr-[a-z0-9-]+\.woff2$/.test(path);
          const asset = isFont
            ? 'node_modules/@fontsource-variable/noto-sans-kr' + path.slice(6)
            : assets.get(path);
          if (asset) {
            const loaded = await loadAsset(asset);
            const cacheControl = isFont
              ? 'public, max-age=31536000, immutable'
              : 'public, no-cache, must-revalidate';
            if (normalizeEtag(req.headers['if-none-match']) === loaded.etag) {
              res.writeHead(304, { ETag: loaded.etag, 'Cache-Control': cacheControl });
              res.end();
              return;
            }
            sendBytes(200, loaded.bytes, loaded.type, {
              ETag: loaded.etag,
              'Cache-Control': cacheControl,
            });
            return;
          }
        }
        const op = path.match(
          /^\/v1\/(resolve|rescue|report|preview|compare_offers|execution|conversion|partner_stats)$/,
        )?.[1];
        if (req.method === 'POST' && path === '/v1/providers') return json(200, station.register(input));
        if (req.method === 'POST' && path === '/v1/agent_hub') {
          const include = input?.signals !== 'off';
          const signalsData = include ? await signalsProvider({ limit: 5, includeTrends: true }) : null;
          return json(200, buildHubPayload(base, signalsData));
        }
        if (req.method === 'POST' && path === '/v1/agent_status')
          return json(200, await liveTools.getInfraStatus(input));
        if (req.method === 'POST' && path === '/v1/agent_package_check') {
          limit('pkg:' + (user?.id ?? ip), 30);
          return json(200, await liveTools.checkPackage(input));
        }
        if (req.method === 'POST' && path === '/v1/agent_audit_deps') {
          limit('pkg:' + (user?.id ?? ip), 30);
          return json(200, await liveTools.auditDependencies(input));
        }
        if (req.method === 'POST' && path === '/v1/agent_eol') {
          limit('pkg:' + (user?.id ?? ip), 30);
          return json(200, await liveTools.checkEol(input));
        }
        if (req.method === 'POST' && path === '/v1/agent_preflight') {
          limit('pkg:' + (user?.id ?? ip), 30);
          return json(
            200,
            await buildPreflightPack({
              base,
              db: station,
              input,
              existing: user ? digest('profile:' + user.id) : null,
              signalsMatcher,
              signalsProvider,
              liveTools,
            }),
          );
        }
        if (req.method === 'POST' && path === '/v1/agent_models')
          return json(200, await liveTools.getModelPricing(input));
        if (req.method === 'POST' && path === '/v1/agent_kr_now')
          return json(200, await liveTools.getKoreaMarketNow(input));
        if (req.method === 'POST' && path === '/v1/agent_context') {
          return json(
            200,
            await buildContextPack({
              base,
              db: station,
              input,
              existing: user ? digest('profile:' + user.id) : null,
              signalsMatcher,
              signalsProvider,
            }),
          );
        }
        const lounge = path.match(/^\/v1\/(lounge_[a-z]+)$/)?.[1];
        if (req.method === 'POST' && lounge) {
          const payload = input;
          if (lounge === 'lounge_trends') return json(200, await trendsProvider());
          if (lounge === 'lounge_signals') {
            return json(
              200,
              await signalsProvider({
                category: payload?.category,
                q: payload?.q,
                limit: payload?.limit ?? 5,
                includeTrends: payload?.trends !== 'off',
              }),
            );
          }
          const key = user
            ? digest('profile:' + user.id)
            : req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
          return json(200, station.lounge(lounge, payload, key, req.headers.origin ? 'web' : 'api'));
        }
        if (req.method === 'POST' && path === '/v1/hotel_quotes')
          return json(200, await lookupHotel(input));
        if (req.method === 'POST' && op) return json(200, station.run(op, input, user));
        return json(404, { error: 'Not found' });
      }
      function send({ code, value, extraHeaders = {} }) {
        sendBytes(code, Buffer.from(JSON.stringify(value), 'utf8'), types.json, extraHeaders);
      }
      try {
        const reply = await dispatch();
        if (res.writableEnded || !reply) return;
        if (
          reply.code < 400 &&
          (publicWrite || req.url.split('?')[0] === '/v1/login' || !origin || user)
        )
          await lease?.commit();
        send(reply);
      } catch (error) {
        if (res.headersSent) return res.destroy();
        res.removeHeader('Set-Cookie');
        if (error.status === 429) res.setHeader('Retry-After', '60');
        if (error instanceof StationError) return send(json(error.status, { error: error.message }));
        if (error.code === 'ENOENT') return send(json(404, { error: 'Not found' }));
        console.error('Station operation failed', error.name, error.code ?? 'internal');
        send(json(503, { error: '서비스를 일시적으로 사용할 수 없습니다.' }));
      } finally {
        await lease?.close();
      }
    },
  );
  server.on('close', () => {
    plaza?.close();
    local.close();
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {
    AGENT_HERE_ORIGIN: origin,
    AGENT_HERE_ADMIN_HASH: adminHash,
    AGENT_HERE_DB: file,
    AGENT_HERE_BUCKET: bucket,
  } = process.env;
  const production = process.env.NODE_ENV === 'production' || !!origin || !!adminHash || !!bucket;
  if (production && (!origin || !adminHash || (!bucket && (!file || file === ':memory:'))))
    throw Error(
      'Production requires AGENT_HERE_ORIGIN, AGENT_HERE_ADMIN_HASH and AGENT_HERE_BUCKET or a persistent AGENT_HERE_DB',
    );
  const server = createStationServer(openStation(bucket ? ':memory:' : file), {
    acquirePlaza: bucket
      ? cloudDatabase(cloudStorage(bucket, 'plaza.sqlite'), { readCacheMs: 15000 })
      : undefined,
    plaza: bucket
      ? undefined
      : openStation(
          file === ':memory:'
            ? file
            : file
              ? file + '.plaza'
              : fileURLToPath(new URL('../data/plaza.sqlite', import.meta.url)),
        ),
    acquire: bucket ? cloudDatabase(cloudStorage(bucket), { readCacheMs: 5000 }) : undefined,
    origin,
    adminHash,
    trustProxy: process.env.AGENT_HERE_TRUST_PROXY === '1',
  });
  const host = production && process.env.AGENT_HERE_BIND === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1';
  server.listen(Number(process.env.PORT ?? 4317), host, () =>
    console.log('Agent Here  ' + (origin || 'http://127.0.0.1:' + server.address().port)),
  );
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.once(signal, () => {
      server.close();
      setTimeout(() => server.closeAllConnections(), 9000).unref();
    });
}
