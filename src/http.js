import { isPublicDocument, publicDocument } from './discovery.js';
import { publicRoom } from './plaza.js';
import { cloudDatabase, cloudStorage } from './cloud.js';
import { createLimit, digest } from './access.js';
import { lookupHotel } from './hotel.js';
import { cities } from './intent.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openStation, StationError } from './station.js';
import { topics, failures } from './catalog.js';
import { getTrends } from './trends.js';

const assets = new Map([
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
  ['/fonts/index.css', 'node_modules/@fontsource-variable/noto-sans-kr/index.css'],
  ['/icons.svg', 'node_modules/lucide-static/sprite.svg'],
]);
const types = {
  html: 'text/html',
  txt: 'text/plain',
  md: 'text/markdown',
  js: 'text/javascript',
  css: 'text/css',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
};
const guide = { command: process.execPath, args: [fileURLToPath(new URL('./mcp.js', import.meta.url))] };
async function body(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    throw new StationError(415, 'JSON required');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    if ((bytes += chunk.length) > 16384) throw new StationError(413, 'Request too large');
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
  const server = createServer(
    { requestTimeout: 20000, headersTimeout: 12000, maxHeaderSize: 16384 },
    async (req, res) => {
      if (origin) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
      res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      );
      res.setHeader('Cache-Control', 'no-store');
      let station = local,
        publicWrite = false,
        user = null,
        lease,
        input;
      function json(code, value) {
        return { code, value };
      }
      async function dispatch() {
        const path = req.url.split('?')[0];
        if (req.method === 'GET' && ['/healthz', '/health'].includes(path))
          return json(200, { ok: true });
        if (req.method === 'GET' && path === '/readyz') {
          if (origin) limit('ready', 60);
          if (options.acquire) {
            lease = await options.acquire('ready', false);
            station = lease.station;
          }
          return station.ready() ? json(200, { ready: true }) : json(503, { ready: false });
        }
        const host = req.headers.host;
        const post = req.method === 'POST';
        const documentRequest =
          (req.method === 'GET' || req.method === 'HEAD') && isPublicDocument(path);
        if (
          (origin
            ? host !== new URL(origin).host
            : !['127.0.0.1', 'localhost'].some((h) => host === h + ':' + server.address().port)) ||
          (req.headers.origin && req.headers.origin !== (origin || 'http://' + host)) ||
          (req.headers['sec-fetch-site'] === 'cross-site' &&
            !documentRequest &&
            !(
              req.method === 'GET' &&
              (path === '/llms.txt' || path === '/skill.md' || path.startsWith('/open/'))
            ))
        )
          throw new StationError(403, 'Origin rejected');
        const ip = options.trustProxy
          ? req.headers['x-forwarded-for']?.split(',').at(-1).trim() || req.socket.remoteAddress
          : req.socket.remoteAddress;
        if (documentRequest) {
          res.setHeader(
            'Link',
            '</llms.txt>; rel="help"; type="text/plain", </open/visit>; rel="alternate"; type="application/json", </activity.xml>; rel="alternate"; type="application/rss+xml"',
          );
          limit('doc:' + ip, 120);
          const [type, content] = await publicDocument(origin ?? 'http://' + host, path, async () => {
            if (!options.acquirePlaza) return plaza;
            lease = await options.acquirePlaza('document', false);
            return lease.station;
          });
          res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
          res.end(req.method === 'HEAD' ? undefined : content);
          return;
        }
        if (origin && path.startsWith('/v1/')) {
          limit('http:' + ip, 360);
          if (post && path === '/v1/login') limit('login:' + ip, 12);
        }
        if (post) input = await body(req);
        if (path.startsWith('/open/')) {
          const value = await publicRoom({
            req,
            res,
            path,
            input,
            ip,
            origin,
            adminHash,
            limit,
            async acquire(op, write) {
              publicWrite = write;
              if (!options.acquirePlaza) return plaza;
              lease = await options.acquirePlaza('lounge_' + op, write);
              return lease.station;
            },
          });
          return json(200, value);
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
        if (req.method === 'GET') {
          if (path === '/v1/services')
            return json(200, {
              cities,
              services: station.catalog().map(({ prefer, ...s }) => s),
              failures,
              topics: Object.fromEntries(Object.entries(topics).map(([id, t]) => [id, t.label])),
            });
          if (path === '/v1/history') return json(200, station.history(user));
          if (path === '/v1/config') return json(200, { mcpServers: { 'agent-here': guide } });
          const asset = /^\/fonts\/files\/noto-sans-kr-[a-z0-9-]+\.woff2$/.test(path)
            ? 'node_modules/@fontsource-variable/noto-sans-kr' + path.slice(6)
            : assets.get(path);
          if (asset) {
            const bytes = await readFile(new URL('../' + asset, import.meta.url));
            res.writeHead(200, {
              'Content-Type': types[asset.split('.').pop()],
              'Cache-Control': 'no-cache',
            });
            res.end(bytes);
            return;
          }
        }
        const op = path.match(
          /^\/v1\/(resolve|rescue|report|preview|compare_offers|execution|conversion|partner_stats)$/,
        )?.[1];
        if (req.method === 'POST' && path === '/v1/providers') return json(200, station.register(input));
        const lounge = path.match(/^\/v1\/(lounge_[a-z]+)$/)?.[1];
        if (req.method === 'POST' && lounge) {
          const payload = input;
          if (lounge === 'lounge_trends') return json(200, await getTrends());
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
      function send({ code, value }) {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(value));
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
    acquirePlaza: bucket ? cloudDatabase(cloudStorage(bucket, 'plaza.sqlite')) : undefined,
    plaza: bucket
      ? undefined
      : openStation(
          file === ':memory:'
            ? file
            : file
              ? file + '.plaza'
              : fileURLToPath(new URL('../data/plaza.sqlite', import.meta.url)),
        ),
    acquire: bucket ? cloudDatabase(cloudStorage(bucket)) : undefined,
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
